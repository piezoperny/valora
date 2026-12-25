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

const upsertSqlCache = new Map<string, string>();

function buildUpsertStatement(
  table: SyncableTableName,
  cols: readonly string[],
  row: Record<string, unknown>,
): SqlStatement {
  const cacheKey = `${table}:${cols.join(',')}`;
  let sql = upsertSqlCache.get(cacheKey);
  if (!sql) {
    const pk = getPrimaryKeyColumn(table);
    const placeholders = cols.map(() => '?').join(', ');
    const updateAssignments = cols
      .filter((c) => c !== pk)
      .map((c) => `"${c}" = excluded."${c}"`)
      .join(', ');
    sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders}) ON CONFLICT("${pk}") DO UPDATE SET ${updateAssignments}`;
    upsertSqlCache.set(cacheKey, sql);
  }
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

function isPartialUniqueNaturalKeyTable(table: SyncableTableName): boolean {
  return table === 'categories' || table === 'accounts' || table === 'holdings';
}

function buildSentinelNaturalKeyStatement(
  table: SyncableTableName,
  rowId: string,
  seq: number,
): SqlStatement | null {
  const token = `__valora_merge_tmp_${rowId}_${seq}`;
  switch (table) {
    case 'categories':
      return {
        sql: `UPDATE "categories" SET "primary_name" = ?, "secondary_name" = ? WHERE "id" = ?`,
        bind: ['__valora_merge_tmp__', token, rowId],
      };
    case 'accounts':
      return {
        sql: `UPDATE "accounts" SET "name" = ? WHERE "id" = ?`,
        bind: [token, rowId],
      };
    case 'holdings':
      return {
        sql: `UPDATE "holdings" SET "symbol" = ? WHERE "id" = ?`,
        bind: [token, rowId],
      };
    default:
      return null;
  }
}

function buildDisambiguatedLocalRow(
  table: SyncableTableName,
  row: Record<string, unknown>,
  occupiedNatKeys: Set<string>,
  now: number,
): { updatedRow: Record<string, unknown>; newNatKey: string } | null {
  for (let suffix = 1; suffix <= 1000; suffix++) {
    const label = suffix === 1 ? ' (local)' : ` (local ${suffix})`;
    let candidate: Record<string, unknown>;
    if (table === 'accounts') {
      candidate = { ...row, name: `${String(row.name ?? '')}${label}`, updated_at_ms: now };
    } else if (table === 'holdings') {
      candidate = { ...row, symbol: `${String(row.symbol ?? '')}${label}`, updated_at_ms: now };
    } else if (table === 'categories') {
      candidate = {
        ...row,
        secondary_name: `${String(row.secondary_name ?? '')}${label}`,
        updated_at_ms: now,
      };
    } else {
      return null;
    }
    const candidateKey = getNaturalKey(table, candidate);
    if (candidateKey !== null && !occupiedNatKeys.has(candidateKey)) {
      return { updatedRow: candidate, newNatKey: candidateKey };
    }
  }
  return null;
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
  let sentinelSeq = 0;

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

    interface AcceptedUpdate {
      rowId: string;
      localRow: Record<string, unknown>;
      remoteRow: Record<string, unknown>;
      sharedCols: string[];
      oldNatKey: string | null;
      newNatKey: string | null;
      localUpdatedAt: number;
      remoteUpdatedAt: number;
    }
    const acceptedUpdates: AcceptedUpdate[] = [];

    // Pass 1: Process same-ID rows first so soft-deletes/renames evict/update
    // localByNaturalKey before any new remote rows are checked for collisions.
    const defaultSharedCols =
      remoteRows.length > 0 ? intersectColumns(localCols, remoteRows[0]) : [];
    const defaultRemoteKeyCount =
      remoteRows.length > 0 ? Object.keys(remoteRows[0]).length : 0;

    for (const rawRemoteRow of remoteRows) {
      const remoteRow = applyForeignKeyRemaps(table, rawRemoteRow);
      const sharedCols =
        Object.keys(remoteRow).length === defaultRemoteKeyCount
          ? defaultSharedCols
          : intersectColumns(localCols, remoteRow);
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
        acceptedUpdates.push({
          rowId,
          localRow,
          remoteRow,
          sharedCols,
          oldNatKey: getNaturalKey(table, localRow),
          newNatKey: getNaturalKey(table, remoteRow),
          localUpdatedAt,
          remoteUpdatedAt,
        });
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
      } else {
        // Neither side appears newer than lastSyncedAtMs (e.g., offline edit on another device
        // timestamped before this device's watermark, or clock skew), yet payloads differ.
        if (remoteUpdatedAt > localUpdatedAt) {
          acceptedUpdates.push({
            rowId,
            localRow,
            remoteRow,
            sharedCols,
            oldNatKey: getNaturalKey(table, localRow),
            newNatKey: getNaturalKey(table, remoteRow),
            localUpdatedAt,
            remoteUpdatedAt,
          });
        } else {
          // Rare clock skew or equal timestamp with diverging payloads: emit conflict so neither edit is lost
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
    }

    // Apply Pass-1 accepted updates safely, preventing SQLITE_CONSTRAINT_UNIQUE on partial-unique tables
    if (acceptedUpdates.length > 0) {
      if (isPartialUniqueNaturalKeyTable(table)) {
        const finalAccepted = new Map<string, AcceptedUpdate>();
        for (const u of acceptedUpdates) {
          finalAccepted.set(u.rowId, u);
        }

        // Identify local rows slated for remote hard-delete (they free their natural key)
        const willBeHardDeleted = new Set<string>();
        if (lastSyncedAtMs > 0) {
          for (const localRow of localRows) {
            const rid = String(localRow[pk]);
            if (remoteIds.has(rid)) continue;
            const lUpd = Number(localRow.updated_at_ms ?? 0);
            const lCre = Number(localRow.created_at_ms ?? lUpd);
            if (lUpd <= lastSyncedAtMs && lCre <= lastSyncedAtMs) {
              willBeHardDeleted.add(rid);
            }
          }
        }

        // Fixed-point collision check: convert any update that collides with a non-moving active
        // local row (or another accepted update claiming the same key) into a conflict.
        let changed = true;
        while (changed) {
          changed = false;
          const claimedNewKeys = new Map<string, string>();
          for (const [rowId, u] of Array.from(finalAccepted.entries())) {
            if (u.newNatKey === null) continue;

            const prevClaimer = claimedNewKeys.get(u.newNatKey);
            if (prevClaimer && prevClaimer !== rowId) {
              finalAccepted.delete(rowId);
              conflicts.push({
                table,
                rowId,
                localRow: u.localRow,
                remoteRow: u.remoteRow,
                localUpdatedAtMs: u.localUpdatedAt,
                remoteUpdatedAtMs: u.remoteUpdatedAt,
              });
              changed = true;
              continue;
            }

            const holder = localByNaturalKey.get(u.newNatKey);
            if (holder) {
              const holderId = String(holder[pk]);
              if (holderId !== rowId) {
                const holderUpdate = finalAccepted.get(holderId);
                const holderMovesAway =
                  (holderUpdate !== undefined && holderUpdate.newNatKey !== u.newNatKey) ||
                  willBeHardDeleted.has(holderId);
                if (!holderMovesAway) {
                  finalAccepted.delete(rowId);
                  conflicts.push({
                    table,
                    rowId,
                    localRow: u.localRow,
                    remoteRow: u.remoteRow,
                    localUpdatedAtMs: u.localUpdatedAt,
                    remoteUpdatedAtMs: u.remoteUpdatedAt,
                  });
                  changed = true;
                  continue;
                }
              }
            }

            claimedNewKeys.set(u.newNatKey, rowId);
          }
        }

        // Stage colliding rows (e.g., A<->B rename swaps or hard-delete + rename) to unique
        // sentinel natural keys before applying final values inside the same transaction.
        const rowsToSentinel = new Set<string>();
        for (const u of finalAccepted.values()) {
          if (u.newNatKey === null) continue;
          const holder = localByNaturalKey.get(u.newNatKey);
          if (holder) {
            const holderId = String(holder[pk]);
            if (holderId !== u.rowId) {
              rowsToSentinel.add(holderId);
            }
          }
        }

        for (const sid of rowsToSentinel) {
          const stmt = buildSentinelNaturalKeyStatement(table, sid, ++sentinelSeq);
          if (stmt) {
            statements.push(stmt);
          }
        }

        // Evict all old natural keys first, then apply final upserts and register new keys
        for (const u of finalAccepted.values()) {
          if (
            u.oldNatKey !== null &&
            String(localByNaturalKey.get(u.oldNatKey)?.[pk] ?? '') === u.rowId
          ) {
            localByNaturalKey.delete(u.oldNatKey);
          }
        }
        for (const u of finalAccepted.values()) {
          statements.push(buildUpsertStatement(table, u.sharedCols, u.remoteRow));
          if (u.newNatKey !== null) {
            localByNaturalKey.set(u.newNatKey, u.remoteRow);
          }
          localById.set(u.rowId, u.remoteRow);
          updatedCount++;
        }
      } else {
        for (const u of acceptedUpdates) {
          statements.push(buildUpsertStatement(table, u.sharedCols, u.remoteRow));
          if (
            u.oldNatKey !== null &&
            String(localByNaturalKey.get(u.oldNatKey)?.[pk] ?? '') === u.rowId
          ) {
            localByNaturalKey.delete(u.oldNatKey);
          }
          if (u.newNatKey !== null) {
            localByNaturalKey.set(u.newNatKey, u.remoteRow);
          }
          localById.set(u.rowId, u.remoteRow);
          updatedCount++;
        }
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
  const activeByNatKeyCache = new Map<SyncableTableName, Map<string, Record<string, unknown>>>();
  let sentinelSeq = 0;

  async function getCols(table: SyncableTableName): Promise<string[]> {
    let cols = colCache.get(table);
    if (!cols) {
      cols = await getLocalTableColumns(localClient, table);
      colCache.set(table, cols);
    }
    return cols;
  }

  async function getActiveByNatKey(
    table: SyncableTableName,
  ): Promise<Map<string, Record<string, unknown>>> {
    let map = activeByNatKeyCache.get(table);
    if (!map) {
      const rows = await localClient.query<Record<string, SqlValue>>(
        `SELECT * FROM "${table}" WHERE deleted_at_ms IS NULL`,
      );
      map = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        const nk = getNaturalKey(table, row);
        if (nk !== null) {
          map.set(nk, row);
        }
      }
      activeByNatKeyCache.set(table, map);
    }
    return map;
  }

  // Collect remote resolutions on partial-unique tables so we can handle swaps & collisions safely
  const remotePartialByTable = new Map<
    SyncableTableName,
    Array<{ conflict: RowConflict; sharedCols: string[]; newNatKey: string | null }>
  >();

  for (const conflict of resolutions) {
    const choice = conflict.resolution ?? 'local';
    if (choice === 'local') {
      continue;
    }

    const localCols = await getCols(conflict.table);
    const sharedCols = intersectColumns(localCols, conflict.remoteRow);
    if (sharedCols.length === 0) continue;

    if (choice === 'remote') {
      if (isPartialUniqueNaturalKeyTable(conflict.table)) {
        let list = remotePartialByTable.get(conflict.table);
        if (!list) {
          list = [];
          remotePartialByTable.set(conflict.table, list);
        }
        list.push({
          conflict,
          sharedCols,
          newNatKey: getNaturalKey(conflict.table, conflict.remoteRow),
        });
      } else {
        statements.push(buildUpsertStatement(conflict.table, sharedCols, conflict.remoteRow));
      }
      continue;
    }

    if (choice === 'both') {
      if (conflict.table === 'transactions') {
        const now = Date.now();
        if (conflict.remoteRow.type === 'split_parent') {
          // Guard against creating a childless orphan split_parent:
          // clone active split children pointing to the new parent UUID if present;
          // otherwise keep local to preserve split integrity.
          const activeChildren = await localClient.query<Record<string, SqlValue>>(
            `SELECT * FROM transactions WHERE parent_tx_id = ? AND deleted_at_ms IS NULL`,
            [conflict.rowId],
          );
          if (activeChildren.length === 0) {
            continue;
          }
          const newParentId = generateUuidV4();
          const duplicateParent: Record<string, unknown> = {
            ...conflict.remoteRow,
            id: newParentId,
            updated_at_ms: now,
          };
          statements.push(buildUpsertStatement('transactions', sharedCols, duplicateParent));
          for (const child of activeChildren) {
            const childCols = intersectColumns(localCols, child);
            const clonedChild: Record<string, unknown> = {
              ...child,
              id: generateUuidV4(),
              parent_tx_id: newParentId,
              updated_at_ms: now,
            };
            statements.push(buildUpsertStatement('transactions', childCols, clonedChild));
          }
        } else {
          const duplicateRemote: Record<string, unknown> = {
            ...conflict.remoteRow,
            id: generateUuidV4(),
            updated_at_ms: now,
          };
          statements.push(buildUpsertStatement('transactions', sharedCols, duplicateRemote));
        }
      } else if (conflict.table === 'holding_trades') {
        const duplicateRemote: Record<string, unknown> = {
          ...conflict.remoteRow,
          id: generateUuidV4(),
          updated_at_ms: Date.now(),
        };
        statements.push(buildUpsertStatement('holding_trades', sharedCols, duplicateRemote));
      } else {
        // For non-transaction tables with unique constraints, keep local to preserve integrity
        continue;
      }
    }
  }

  // Resolve partial-unique 'remote' choices safely (sentinel swaps + disambiguating colliding local rows)
  for (const [table, items] of remotePartialByTable.entries()) {
    const pk = getPrimaryKeyColumn(table);
    const localCols = await getCols(table);
    const activeByNatKey = await getActiveByNatKey(table);
    const incomingById = new Map<string, { newNatKey: string | null }>();
    const occupiedKeys = new Set<string>(activeByNatKey.keys());

    for (const item of items) {
      incomingById.set(item.conflict.rowId, { newNatKey: item.newNatKey });
      if (item.newNatKey !== null) {
        occupiedKeys.add(item.newNatKey);
      }
    }

    const now = Date.now();
    const rowsToSentinel = new Set<string>();
    const disambiguatedUpdates: SqlStatement[] = [];

    for (const item of items) {
      if (item.newNatKey === null) continue;
      const holder = activeByNatKey.get(item.newNatKey);
      if (!holder) continue;
      const holderId = String(holder[pk]);
      if (holderId === item.conflict.rowId) continue;

      const holderIncoming = incomingById.get(holderId);
      if (holderIncoming && holderIncoming.newNatKey !== item.newNatKey) {
        // Swap/cycle: stage holder to a sentinel key before applying final values
        rowsToSentinel.add(holderId);
      } else {
        // Different active local row holds this natural key and isn't moving away:
        // safely disambiguate the local row so the chosen 'remote' value can be applied cleanly.
        const disambiguated = buildDisambiguatedLocalRow(table, holder, occupiedKeys, now);
        if (disambiguated) {
          occupiedKeys.add(disambiguated.newNatKey);
          activeByNatKey.delete(item.newNatKey);
          activeByNatKey.set(disambiguated.newNatKey, disambiguated.updatedRow);
          const holderCols = intersectColumns(localCols, disambiguated.updatedRow);
          disambiguatedUpdates.push(
            buildUpsertStatement(table, holderCols, disambiguated.updatedRow),
          );
        }
      }
    }

    for (const sid of rowsToSentinel) {
      const stmt = buildSentinelNaturalKeyStatement(table, sid, ++sentinelSeq);
      if (stmt) {
        statements.push(stmt);
      }
    }
    statements.push(...disambiguatedUpdates);

    for (const item of items) {
      statements.push(buildUpsertStatement(table, item.sharedCols, item.conflict.remoteRow));
      if (item.newNatKey !== null) {
        activeByNatKey.set(item.newNatKey, item.conflict.remoteRow);
      }
    }
  }

  if (statements.length > 0) {
    await localClient.executeBatch([
      { sql: 'PRAGMA defer_foreign_keys = ON' },
      ...statements,
    ]);
  }

  await localClient.syncMeta.setLocalDirty(true);
}
