import type { SqlValue } from '@sqlite.org/sqlite-wasm';
import type { ValoraDbClient } from '../db/dbClient';
import type { SqlStatement } from '../db/rpcTypes';
import type { RowConflict, SyncableTableName } from '../types/models';

/**
 * Foreign-key-safe merge order for all 9 syncable v2 entity tables + `financial_settings`.
 */
export const SYNCABLE_TABLES: readonly SyncableTableName[] = [
  'categories',
  'category_budgets',
  'accounts',
  'holdings',
  'holding_trades',
  'monthly_snapshots',
  'account_snapshots',
  'holding_snapshots',
  'transactions',
  'financial_settings',
] as const;

export interface MergeResult {
  insertedCount: number;
  updatedCount: number;
  deletedCount: number;
  conflicts: RowConflict[];
}

function getPrimaryKeyColumn(table: SyncableTableName): string {
  return table === 'financial_settings' ? 'key' : 'id';
}

function normalizeValue(val: unknown): SqlValue {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number') {
    return Object.is(val, -0) ? 0 : val;
  }
  if (typeof val === 'string' || typeof val === 'bigint') {
    return val;
  }
  if (val instanceof Uint8Array) {
    return val;
  }
  return String(val);
}

function payloadsEqual(
  cols: readonly string[],
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  for (const col of cols) {
    if (col === 'updated_at_ms') continue;
    const va = normalizeValue(a[col]);
    const vb = normalizeValue(b[col]);
    if (va !== vb) {
      return false;
    }
  }
  return true;
}

function buildUpsertStatement(
  table: SyncableTableName,
  cols: readonly string[],
  row: Record<string, unknown>,
): SqlStatement {
  const pk = getPrimaryKeyColumn(table);
  const placeholders = cols.map(() => '?').join(', ');
  const updateAssignments = cols
    .filter((c) => c !== pk)
    .map((c) => `"${c}" = excluded."${c}"`)
    .join(', ');

  const sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders}) ON CONFLICT("${pk}") DO UPDATE SET ${updateAssignments}`;
  const bind = cols.map((c) => normalizeValue(row[c]));
  return { sql, bind };
}

function intersectColumns(
  localCols: readonly string[],
  remoteRow: Record<string, unknown>,
): string[] {
  return localCols.filter((c) => Object.prototype.hasOwnProperty.call(remoteRow, c));
}

async function getLocalTableColumns(
  localClient: ValoraDbClient,
  table: SyncableTableName,
): Promise<string[]> {
  const info = await localClient.query<{ name: string }>(`PRAGMA table_info("${table}")`);
  return info.map((col) => String(col.name));
}

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Merges an incoming remote `valora.db` byte image (v1 or v2) into the local database
 * using row-level `(id, updated_at_ms, deleted_at_ms)` semantics.
 *
 * - Validates and `ATTACH`es the remote DB via `localClient.readRemoteTables`
 *   (auto-migrating v1 remote DBs to v2 on the temporary attached copy)
 *   before performing any local mutation.
 * - Computes column intersections dynamically via `PRAGMA table_info` so unknown
 *   future columns in a newer schema version never crash row merging.
 * - Applies non-conflicting inserts/updates in a single atomic batch.
 * - Emits `RowConflict` items when both sides modified the same row after
 *   `lastSyncedAtMs` with different payload values.
 */
function topoSortTransactions(
  rows: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  if (rows.length <= 1) return [...rows];
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    byId.set(String(row.id), row);
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const sorted: Record<string, unknown>[] = [];

  function visit(row: Record<string, unknown>): void {
    const id = String(row.id);
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);

    const parentId = row.parent_tx_id ? String(row.parent_tx_id) : null;
    if (parentId && byId.has(parentId)) {
      visit(byId.get(parentId)!);
    }
    const refundId = row.refund_of_tx_id ? String(row.refund_of_tx_id) : null;
    if (refundId && byId.has(refundId)) {
      visit(byId.get(refundId)!);
    }

    visiting.delete(id);
    visited.add(id);
    sorted.push(row);
  }

  for (const row of rows) {
    visit(row);
  }
  return sorted;
}

function getNaturalKey(table: SyncableTableName, row: Record<string, unknown>): string | null {
  const isDeleted = row.deleted_at_ms !== null && row.deleted_at_ms !== undefined;
  switch (table) {
    case 'categories':
      return isDeleted ? null : `${String(row.primary_name ?? '')}\0${String(row.secondary_name ?? '')}`;
    case 'category_budgets':
      return String(row.primary_category ?? '');
    case 'accounts':
      return isDeleted ? null : String(row.name ?? '');
    case 'holdings':
      return isDeleted ? null : String(row.symbol ?? '');
    case 'monthly_snapshots':
      return String(row.year_month ?? '');
    case 'account_snapshots':
      return `${String(row.year_month ?? '')}\0${String(row.account_id ?? '')}`;
    case 'holding_snapshots':
      return `${String(row.year_month ?? '')}\0${String(row.holding_id ?? '')}`;
    default:
      return null;
  }
}

export async function mergeRemoteDatabase(
  localClient: ValoraDbClient,
  remoteBytes: Uint8Array,
  lastSyncedAtMs: number,
): Promise<MergeResult> {
  // 1. Integrity gate + ATTACH remote DB (with v1->v2->v3->v4 auto-migration) in SQLite-WASM
  const remoteTables = await localClient.readRemoteTables(remoteBytes, [...SYNCABLE_TABLES]);

  const statements: SqlStatement[] = [];
  const deleteStatementsByTable: SqlStatement[][] = [];
  const conflicts: RowConflict[] = [];
  const idRemapByTable = new Map<SyncableTableName, Map<string, string>>();
  let insertedCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;

  function recordIdRemap(table: SyncableTableName, fromId: string, toId: string): void {
    if (fromId === toId) return;
    let map = idRemapByTable.get(table);
    if (!map) {
      map = new Map<string, string>();
      idRemapByTable.set(table, map);
    }
    map.set(fromId, toId);
  }

  function applyForeignKeyRemaps(
    table: SyncableTableName,
    row: Record<string, unknown>,
  ): Record<string, unknown> {
    if (table === 'transactions' && typeof row.category_id === 'string') {
      const mapped = idRemapByTable.get('categories')?.get(row.category_id);
      if (mapped) {
        return { ...row, category_id: mapped };
      }
    } else if (table === 'holding_trades' && typeof row.holding_id === 'string') {
      const mapped = idRemapByTable.get('holdings')?.get(row.holding_id);
      if (mapped) {
        return { ...row, holding_id: mapped };
      }
    } else if (table === 'account_snapshots' && typeof row.account_id === 'string') {
      const oldAccountId = row.account_id;
      const mapped = idRemapByTable.get('accounts')?.get(oldAccountId);
      if (mapped) {
        const nextRow: Record<string, unknown> = { ...row, account_id: mapped };
        const ym = typeof row.year_month === 'string' ? row.year_month : '';
        if (ym && row.id === `${ym}:${oldAccountId}`) {
          nextRow.id = `${ym}:${mapped}`;
        }
        return nextRow;
      }
    } else if (table === 'holding_snapshots' && typeof row.holding_id === 'string') {
      const oldHoldingId = row.holding_id;
      const mapped = idRemapByTable.get('holdings')?.get(oldHoldingId);
      if (mapped) {
        const nextRow: Record<string, unknown> = { ...row, holding_id: mapped };
        const ym = typeof row.year_month === 'string' ? row.year_month : '';
        if (ym && row.id === `${ym}:${oldHoldingId}`) {
          nextRow.id = `${ym}:${mapped}`;
        }
        return nextRow;
      }
    }
    return row;
  }

  // 2. Compare each table in FK-safe order
  for (const table of SYNCABLE_TABLES) {
    const pk = getPrimaryKeyColumn(table);
    const localCols = await getLocalTableColumns(localClient, table);
    const localRows = await localClient.query<Record<string, SqlValue>>(
      `SELECT * FROM "${table}"`,
    );
    const rawRemoteRows = remoteTables[table] ?? [];
    const remoteRows =
      table === 'transactions' ? topoSortTransactions(rawRemoteRows) : rawRemoteRows;

    const localById = new Map<string, Record<string, unknown>>();
    const localByNaturalKey = new Map<string, Record<string, unknown>>();
    for (const row of localRows) {
      localById.set(String(row[pk]), row);
      const natKey = getNaturalKey(table, row);
      if (natKey !== null) {
        localByNaturalKey.set(natKey, row);
      }
    }

    const remoteIds = new Set<string>();
    const newRemoteRows: Array<{
      remoteRow: Record<string, unknown>;
      sharedCols: string[];
      rowId: string;
      remoteUpdatedAt: number;
    }> = [];

    // Pass 1: Process same-ID rows first so soft-deletes/renames evict/update
    // localByNaturalKey before any new remote rows are checked for collisions.
    for (const rawRemoteRow of remoteRows) {
      const remoteRow = applyForeignKeyRemaps(table, rawRemoteRow);
      const sharedCols = intersectColumns(localCols, remoteRow);
      if (sharedCols.length === 0) continue;

      const rowId = String(remoteRow[pk]);
      remoteIds.add(rowId);
      const remoteUpdatedAt = Number(remoteRow.updated_at_ms ?? 0);
      const localRow = localById.get(rowId);

      if (!localRow) {
        newRemoteRows.push({ remoteRow, sharedCols, rowId, remoteUpdatedAt });
        continue;
      }

      const localUpdatedAt = Number(localRow.updated_at_ms ?? 0);
      const localModified = localUpdatedAt > lastSyncedAtMs;
      const remoteModified = remoteUpdatedAt > lastSyncedAtMs;

      if (payloadsEqual(sharedCols, localRow, remoteRow)) {
        // Identical payloads: no conflict even if both timestamps advanced
        continue;
      }

      if (remoteModified && !localModified) {
        statements.push(buildUpsertStatement(table, sharedCols, remoteRow));
        const oldNatKey = getNaturalKey(table, localRow);
        if (oldNatKey !== null && String(localByNaturalKey.get(oldNatKey)?.[pk] ?? '') === rowId) {
          localByNaturalKey.delete(oldNatKey);
        }
        const newNatKey = getNaturalKey(table, remoteRow);
        if (newNatKey !== null) {
          localByNaturalKey.set(newNatKey, remoteRow);
        }
        localById.set(rowId, remoteRow);
        updatedCount++;
      } else if (localModified && !remoteModified) {
        // Local is newer; keep local row
        continue;
      } else if (localModified && remoteModified) {
        // True same-row conflict
        conflicts.push({
          table,
          rowId,
          localRow,
          remoteRow,
          localUpdatedAtMs: localUpdatedAt,
          remoteUpdatedAtMs: remoteUpdatedAt,
        });
      }
    }

    // Pass 2: Process new remote IDs and natural-key collisions against updated localByNaturalKey.
    for (const { remoteRow, sharedCols, rowId, remoteUpdatedAt } of newRemoteRows) {
      const natKey = getNaturalKey(table, remoteRow);
      const natCollision = natKey !== null ? localByNaturalKey.get(natKey) : undefined;
      if (natCollision) {
        const natLocalId = String(natCollision[pk]);
        remoteIds.add(natLocalId);
        recordIdRemap(table, rowId, natLocalId);
        const natLocalUpdatedAt = Number(natCollision.updated_at_ms ?? 0);
        if (remoteUpdatedAt > natLocalUpdatedAt) {
          const mergedRow: Record<string, unknown> = {
            ...remoteRow,
            [pk]: natLocalId,
          };
          statements.push(buildUpsertStatement(table, sharedCols, mergedRow));
          localById.set(natLocalId, mergedRow);
          localByNaturalKey.set(natKey!, mergedRow);
          updatedCount++;
        }
        continue;
      }

      // Exists on remote only -> insert unconditionally (safe against clock skew)
      statements.push(buildUpsertStatement(table, sharedCols, remoteRow));
      localById.set(rowId, remoteRow);
      if (natKey !== null) {
        localByNaturalKey.set(natKey, remoteRow);
      }
      insertedCount++;
    }

    // Propagate remote hard-deletes for rows that existed at/before lastSyncedAtMs
    // and were NOT modified locally since lastSyncedAtMs.
    if (lastSyncedAtMs > 0) {
      const tableDeletes: SqlStatement[] = [];
      for (const localRow of localRows) {
        const rowId = String(localRow[pk]);
        if (remoteIds.has(rowId)) continue;
        const localUpdatedAt = Number(localRow.updated_at_ms ?? 0);
        const localCreatedAt = Number(localRow.created_at_ms ?? localUpdatedAt);
        if (localUpdatedAt <= lastSyncedAtMs && localCreatedAt <= lastSyncedAtMs) {
          tableDeletes.push({
            sql: `DELETE FROM "${table}" WHERE "${pk}" = ?`,
            bind: [rowId],
          });
          deletedCount++;
        }
      }
      if (tableDeletes.length > 0) {
        deleteStatementsByTable.push(tableDeletes);
      }
    }
  }

  // Delete in reverse FK order after upserts
  for (let i = deleteStatementsByTable.length - 1; i >= 0; i--) {
    statements.push(...deleteStatementsByTable[i]);
  }

  // 3. Apply non-conflicting changes atomically with deferred FK checks
  if (statements.length > 0) {
    await localClient.executeBatch([
      { sql: 'PRAGMA defer_foreign_keys = ON' },
      ...statements,
    ]);
  }

  return {
    insertedCount,
    updatedCount,
    deletedCount,
    conflicts,
  };
}

/**
 * Applies user-selected conflict resolutions (`local`, `remote`, or `both` for transactions).
 */
export async function applyConflictResolutions(
  localClient: ValoraDbClient,
  resolutions: RowConflict[],
): Promise<void> {
  if (resolutions.length === 0) return;

  const statements: SqlStatement[] = [];
  const colCache = new Map<SyncableTableName, string[]>();

  async function getCols(table: SyncableTableName): Promise<string[]> {
    let cols = colCache.get(table);
    if (!cols) {
      cols = await getLocalTableColumns(localClient, table);
      colCache.set(table, cols);
    }
    return cols;
  }

  for (const conflict of resolutions) {
    const choice = conflict.resolution ?? 'local';
    if (choice === 'local') {
      continue;
    }

    const localCols = await getCols(conflict.table);
    const sharedCols = intersectColumns(localCols, conflict.remoteRow);
    if (sharedCols.length === 0) continue;

    if (choice === 'remote') {
      statements.push(buildUpsertStatement(conflict.table, sharedCols, conflict.remoteRow));
      continue;
    }

    if (choice === 'both') {
      if (conflict.table === 'transactions' || conflict.table === 'holding_trades') {
        const duplicateRemote: Record<string, unknown> = {
          ...conflict.remoteRow,
          id: generateUuidV4(),
          updated_at_ms: Date.now(),
        };
        statements.push(buildUpsertStatement(conflict.table, sharedCols, duplicateRemote));
      } else {
        // For non-transaction tables with unique constraints, keep local to preserve integrity
        continue;
      }
    }
  }

  if (statements.length > 0) {
    await localClient.executeBatch(statements);
  }

  await localClient.syncMeta.setLocalDirty(true);
}
