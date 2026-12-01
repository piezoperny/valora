import type { SqlValue } from '@sqlite.org/sqlite-wasm';
import type { ValoraDbClient } from '../db/dbClient';
import type { SqlStatement } from '../db/rpcTypes';
import type { RowConflict, SyncableTableName } from '../types/models';

/**
 * Foreign-key-safe merge order for all 7 syncable entity tables + `financial_settings`.
 */
export const SYNCABLE_TABLES: readonly SyncableTableName[] = [
  'categories',
  'accounts',
  'etf_holdings',
  'monthly_snapshots',
  'account_snapshots',
  'etf_snapshots',
  'transactions',
  'financial_settings',
] as const;

const TABLE_COLUMNS: Record<SyncableTableName, readonly string[]> = {
  categories: [
    'id',
    'primary_name',
    'secondary_name',
    'type',
    'icon_key',
    'color_hex',
    'sort_order',
    'is_archived',
    'updated_at_ms',
    'deleted_at_ms',
  ],
  accounts: [
    'id',
    'name',
    'group_type',
    'country_code',
    'currency',
    'sort_order',
    'is_archived',
    'updated_at_ms',
    'deleted_at_ms',
  ],
  etf_holdings: [
    'id',
    'symbol',
    'quote_ticker',
    'exchange_label',
    'name',
    'current_shares',
    'last_unit_price',
    'last_price_updated_at',
    'ytd_start_price',
    'sort_order',
    'is_archived',
    'updated_at_ms',
    'deleted_at_ms',
  ],
  monthly_snapshots: [
    'id',
    'year_month',
    'total_liquidity',
    'total_stocks',
    'total_net_worth',
    'override_income',
    'override_expenses',
    'notes',
    'updated_at_ms',
    'deleted_at_ms',
  ],
  account_snapshots: [
    'id',
    'year_month',
    'account_id',
    'balance',
    'updated_at_ms',
    'deleted_at_ms',
  ],
  etf_snapshots: [
    'id',
    'year_month',
    'holding_id',
    'shares',
    'unit_price',
    'total_value',
    'updated_at_ms',
    'deleted_at_ms',
  ],
  transactions: [
    'id',
    'date',
    'type',
    'amount',
    'category_id',
    'primary_category',
    'secondary_category',
    'notes',
    'created_at_ms',
    'updated_at_ms',
    'deleted_at_ms',
  ],
  financial_settings: ['key', 'value', 'updated_at_ms'],
};

export interface MergeResult {
  insertedCount: number;
  updatedCount: number;
  conflicts: RowConflict[];
  recomputedMonths: string[];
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
  table: SyncableTableName,
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  const cols = TABLE_COLUMNS[table];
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
  row: Record<string, unknown>,
): SqlStatement {
  const cols = TABLE_COLUMNS[table];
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
 * Merges an incoming remote `valora.db` byte image into the local database
 * using row-level `(id, updated_at_ms, deleted_at_ms)` semantics.
 *
 * - Validates and `ATTACH`es the remote DB via `localClient.readRemoteTables`
 *   before performing any local mutation (corrupt remote bytes abort cleanly).
 * - Applies non-conflicting inserts/updates in a single atomic batch.
 * - Emits `RowConflict` items when both sides modified the same row after
 *   `lastSyncedAtMs` with different payload values.
 * - Recomputes `monthly_snapshots` totals for all affected months.
 */
export async function mergeRemoteDatabase(
  localClient: ValoraDbClient,
  remoteBytes: Uint8Array,
  lastSyncedAtMs: number,
): Promise<MergeResult> {
  // 1. Integrity gate + ATTACH remote DB in SQLite-WASM
  const remoteTables = await localClient.readRemoteTables(remoteBytes, [...SYNCABLE_TABLES]);

  const statements: SqlStatement[] = [];
  const conflicts: RowConflict[] = [];
  const affectedMonths = new Set<string>();
  let insertedCount = 0;
  let updatedCount = 0;

  // 2. Compare each table in FK-safe order
  for (const table of SYNCABLE_TABLES) {
    const pk = getPrimaryKeyColumn(table);
    const localRows = await localClient.query<Record<string, SqlValue>>(
      `SELECT * FROM "${table}"`,
    );
    const remoteRows = remoteTables[table] ?? [];

    const localById = new Map<string, Record<string, unknown>>();
    for (const row of localRows) {
      localById.set(String(row[pk]), row);
    }

    for (const remoteRow of remoteRows) {
      const rowId = String(remoteRow[pk]);
      const remoteUpdatedAt = Number(remoteRow.updated_at_ms ?? 0);
      const localRow = localById.get(rowId);

      if (!localRow) {
        // Exists on remote only -> insert if modified since last sync (or initial merge)
        if (lastSyncedAtMs === 0 || remoteUpdatedAt > lastSyncedAtMs) {
          statements.push(buildUpsertStatement(table, remoteRow));
          insertedCount++;
          if (
            (table === 'account_snapshots' ||
              table === 'etf_snapshots' ||
              table === 'monthly_snapshots') &&
            typeof remoteRow.year_month === 'string'
          ) {
            affectedMonths.add(remoteRow.year_month);
          }
        }
        continue;
      }

      const localUpdatedAt = Number(localRow.updated_at_ms ?? 0);
      const localModified = localUpdatedAt > lastSyncedAtMs;
      const remoteModified = remoteUpdatedAt > lastSyncedAtMs;

      if (payloadsEqual(table, localRow, remoteRow)) {
        // Identical payloads: no conflict even if both timestamps advanced
        continue;
      }

      if (remoteModified && !localModified) {
        statements.push(buildUpsertStatement(table, remoteRow));
        updatedCount++;
        if (
          (table === 'account_snapshots' ||
            table === 'etf_snapshots' ||
            table === 'monthly_snapshots') &&
          typeof remoteRow.year_month === 'string'
        ) {
          affectedMonths.add(remoteRow.year_month);
        }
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
  }

  // 3. Apply non-conflicting changes atomically
  if (statements.length > 0) {
    await localClient.executeBatch(statements);
  }

  // 4. Recompute monthly_snapshots totals from merged account_snapshots & etf_snapshots
  const recomputedMonths: string[] = [];
  for (const ym of affectedMonths) {
    await localClient.snapshots.recomputeMonthlyTotals(ym);
    recomputedMonths.push(ym);
  }

  return {
    insertedCount,
    updatedCount,
    conflicts,
    recomputedMonths,
  };
}

/**
 * Applies user-selected conflict resolutions (`local`, `remote`, or `both` for transactions)
 * and recomputes affected `monthly_snapshots` totals.
 */
export async function applyConflictResolutions(
  localClient: ValoraDbClient,
  resolutions: RowConflict[],
): Promise<void> {
  if (resolutions.length === 0) return;

  const statements: SqlStatement[] = [];
  const affectedMonths = new Set<string>();

  for (const conflict of resolutions) {
    const choice = conflict.resolution ?? 'local';
    if (choice === 'local') {
      continue;
    }

    if (choice === 'remote') {
      statements.push(buildUpsertStatement(conflict.table, conflict.remoteRow));
      if (
        (conflict.table === 'account_snapshots' ||
          conflict.table === 'etf_snapshots' ||
          conflict.table === 'monthly_snapshots') &&
        typeof conflict.remoteRow.year_month === 'string'
      ) {
        affectedMonths.add(conflict.remoteRow.year_month);
      }
      continue;
    }

    if (choice === 'both') {
      if (conflict.table === 'transactions') {
        const duplicateRemote: Record<string, unknown> = {
          ...conflict.remoteRow,
          id: generateUuidV4(),
          updated_at_ms: Date.now(),
        };
        statements.push(buildUpsertStatement('transactions', duplicateRemote));
      } else {
        // For non-transaction tables with unique constraints, keep local to preserve integrity
        continue;
      }
    }
  }

  if (statements.length > 0) {
    await localClient.executeBatch(statements);
  }

  for (const ym of affectedMonths) {
    await localClient.snapshots.recomputeMonthlyTotals(ym);
  }

  await localClient.syncMeta.setLocalDirty(true);
}
