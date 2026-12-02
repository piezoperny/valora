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
export async function mergeRemoteDatabase(
  localClient: ValoraDbClient,
  remoteBytes: Uint8Array,
  lastSyncedAtMs: number,
): Promise<MergeResult> {
  // 1. Integrity gate + ATTACH remote DB (with v1->v2 auto-migration) in SQLite-WASM
  const remoteTables = await localClient.readRemoteTables(remoteBytes, [...SYNCABLE_TABLES]);

  const statements: SqlStatement[] = [];
  const deleteStatementsByTable: SqlStatement[][] = [];
  const conflicts: RowConflict[] = [];
  let insertedCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;

  // 2. Compare each table in FK-safe order
  for (const table of SYNCABLE_TABLES) {
    const pk = getPrimaryKeyColumn(table);
    const localCols = await getLocalTableColumns(localClient, table);
    const localRows = await localClient.query<Record<string, SqlValue>>(
      `SELECT * FROM "${table}"`,
    );
    const remoteRows = remoteTables[table] ?? [];

    const localById = new Map<string, Record<string, unknown>>();
    for (const row of localRows) {
      localById.set(String(row[pk]), row);
    }

    const remoteIds = new Set<string>();
    for (const remoteRow of remoteRows) {
      const sharedCols = intersectColumns(localCols, remoteRow);
      if (sharedCols.length === 0) continue;

      const rowId = String(remoteRow[pk]);
      remoteIds.add(rowId);
      const remoteUpdatedAt = Number(remoteRow.updated_at_ms ?? 0);
      const localRow = localById.get(rowId);

      if (!localRow) {
        // Exists on remote only -> insert if modified since last sync (or initial merge)
        if (lastSyncedAtMs === 0 || remoteUpdatedAt > lastSyncedAtMs) {
          statements.push(buildUpsertStatement(table, sharedCols, remoteRow));
          insertedCount++;
        }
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

  // Delete in reverse FK order before/after upserts
  for (let i = deleteStatementsByTable.length - 1; i >= 0; i--) {
    statements.push(...deleteStatementsByTable[i]);
  }

  // 3. Apply non-conflicting changes atomically
  if (statements.length > 0) {
    await localClient.executeBatch(statements);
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
