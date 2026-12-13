// @vitest-environment node
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDirectDbClient } from '../../src/db/dbClient';
import {
  applyConflictResolutions,
  createSyncOrchestrator,
  getAccessToken,
  mergeRemoteDatabase,
  setInMemorySession,
  uploadValoraDbAndCsvMirror,
} from '../../src/sync';
import type { Transaction } from '../../src/types/models';

const V1_REMOTE_DDL = `
PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;
CREATE TABLE _sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE categories (
  id TEXT PRIMARY KEY, primary_name TEXT NOT NULL, secondary_name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
  icon_key TEXT NOT NULL DEFAULT 'category', color_hex TEXT NOT NULL DEFAULT '#9AA5B1',
  sort_order INTEGER NOT NULL DEFAULT 0, is_archived INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL, deleted_at_ms INTEGER DEFAULT NULL,
  UNIQUE(primary_name, secondary_name)
);
CREATE TABLE transactions (
  id TEXT PRIMARY KEY, date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('withdrawal', 'deposit')),
  amount REAL NOT NULL, category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  primary_category TEXT NOT NULL, secondary_category TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL, deleted_at_ms INTEGER DEFAULT NULL
);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  group_type TEXT NOT NULL DEFAULT 'cash_liquidity'
    CHECK (group_type IN ('cash_liquidity', 'savings', 'cash_on_hand')),
  country_code TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT 'EUR',
  sort_order INTEGER NOT NULL DEFAULT 0, is_archived INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL, deleted_at_ms INTEGER DEFAULT NULL
);
CREATE TABLE etf_holdings (
  id TEXT PRIMARY KEY, symbol TEXT NOT NULL UNIQUE, quote_ticker TEXT NOT NULL,
  exchange_label TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
  current_shares REAL NOT NULL DEFAULT 0.0, last_unit_price REAL NOT NULL DEFAULT 0.0,
  last_price_updated_at TEXT NOT NULL DEFAULT '', ytd_start_price REAL NOT NULL DEFAULT 0.0,
  sort_order INTEGER NOT NULL DEFAULT 0, is_archived INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL, deleted_at_ms INTEGER DEFAULT NULL
);
CREATE TABLE monthly_snapshots (
  id TEXT PRIMARY KEY, year_month TEXT NOT NULL UNIQUE,
  total_liquidity REAL NOT NULL DEFAULT 0.0, total_stocks REAL NOT NULL DEFAULT 0.0,
  total_net_worth REAL NOT NULL DEFAULT 0.0, override_income REAL DEFAULT NULL,
  override_expenses REAL DEFAULT NULL, notes TEXT NOT NULL DEFAULT '',
  updated_at_ms INTEGER NOT NULL, deleted_at_ms INTEGER DEFAULT NULL
);
CREATE TABLE account_snapshots (
  id TEXT PRIMARY KEY, year_month TEXT NOT NULL REFERENCES monthly_snapshots(year_month) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  balance REAL NOT NULL DEFAULT 0.0, updated_at_ms INTEGER NOT NULL,
  deleted_at_ms INTEGER DEFAULT NULL, UNIQUE(year_month, account_id)
);
CREATE TABLE etf_snapshots (
  id TEXT PRIMARY KEY, year_month TEXT NOT NULL REFERENCES monthly_snapshots(year_month) ON DELETE CASCADE,
  holding_id TEXT NOT NULL REFERENCES etf_holdings(id) ON DELETE CASCADE,
  shares REAL NOT NULL DEFAULT 0.0, unit_price REAL NOT NULL DEFAULT 0.0,
  total_value REAL NOT NULL DEFAULT 0.0, updated_at_ms INTEGER NOT NULL,
  deleted_at_ms INTEGER DEFAULT NULL, UNIQUE(year_month, holding_id)
);
CREATE TABLE financial_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at_ms INTEGER NOT NULL);
`;

afterEach(() => {
  setInMemorySession(null);
  vi.restoreAllMocks();
});

describe('Smart Row-Level SQLite Merge & Sync Engine (M1 v2)', () => {
  it('merges Android offline edits (2 coffees + 1 delete) with PC offline edits (monthly snapshot + salary) with zero data loss', async () => {
    const base = createDirectDbClient();
    await base.init();

    const account = await base.accounts.create({
      name: 'ES - Trade Republic',
      group_type: 'cash_liquidity',
      country_code: 'ES',
      currency: 'EUR',
    });
    const etf = await base.holdings.create({
      symbol: 'SWRD',
      quote_ticker: 'SWRD.AS',
      exchange_label: 'AMS:SWRD',
      name: 'SPDR MSCI World',
      asset_class: 'etf',
      portfolio_group: 'Core Portfolio',
    });
    await base.snapshots.upsertAccountSnapshot('2026-11', account.id, 10000);
    await base.snapshots.upsertHoldingSnapshot('2026-11', etf.id, 100, 45);

    const toDelete = await base.transactions.create({
      date: '2026-11-29',
      type: 'withdrawal',
      amount: -6.5,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Erroneous entry',
    });

    const baseBytes = await base.exportDatabaseBytes();
    const lastSyncedAtMs = Date.now();

    // Clone baseline to Device A (Android) and Device B (PC)
    const android = createDirectDbClient();
    await android.importDatabaseBytes(baseBytes);
    const pc = createDirectDbClient();
    await pc.importDatabaseBytes(baseBytes);

    // Device A (Android offline): adds 2 coffees + deletes 1 row
    const coffee1 = await android.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -2.2,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'dining out',
      notes: 'Morning espresso',
    });
    const coffee2 = await android.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -3.5,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'dining out',
      notes: 'Afternoon cappuccino',
    });
    await android.transactions.softDelete(toDelete.id);

    // Device B (PC offline): updates monthly snapshot + adds salary
    const salary = await pc.transactions.create({
      date: '2026-12-01',
      type: 'deposit',
      amount: 3100,
      category_id: null,
      primary_category: 'income',
      secondary_category: 'salary',
      notes: 'December salary',
    });
    await pc.snapshots.upsertAccountSnapshot('2026-12', account.id, 13100);
    await pc.snapshots.upsertHoldingSnapshot('2026-12', etf.id, 100, 47);

    // Merge PC into Android
    const pcBytes = await pc.exportDatabaseBytes();
    const result = await mergeRemoteDatabase(android, pcBytes, lastSyncedAtMs);

    expect(result.conflicts).toHaveLength(0);

    const activeTxs = await android.transactions.list();
    const activeIds = activeTxs.map((t: Transaction) => t.id);
    expect(activeIds).toContain(coffee1.id);
    expect(activeIds).toContain(coffee2.id);
    expect(activeIds).toContain(salary.id);
    expect(activeIds).not.toContain(toDelete.id);
    expect(activeTxs).toHaveLength(3);

    const accSnaps = await android.snapshots.listAccountSnapshots('2026-12');
    expect(accSnaps).toHaveLength(1);
    expect(accSnaps[0].balance).toBeCloseTo(13100, 2);

    const holdSnaps = await android.snapshots.listHoldingSnapshots('2026-12');
    expect(holdSnaps).toHaveLength(1);
    expect(holdSnaps[0].shares).toBeCloseTo(100, 2);
    expect(holdSnaps[0].unit_price).toBeCloseTo(47, 2);
  });

  it('auto-migrates a v1 remote DB before merging into a v2 local DB', async () => {
    const local = createDirectDbClient();
    await local.init();
    await local.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -12,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Local v2 tx',
    });

    const sqlite3 = await sqlite3InitModule();
    const v1Remote = new sqlite3.oo1.DB(':memory:', 'ct');
    let remoteV1Bytes: Uint8Array;
    try {
      v1Remote.exec(V1_REMOTE_DDL);
      const ts = Date.now() + 5000;
      v1Remote.exec(`
        INSERT INTO _sync_meta (key, value) VALUES ('db_instance_id', 'remote-v1');
        INSERT INTO transactions (id, date, type, amount, category_id, primary_category, secondary_category, notes, created_at_ms, updated_at_ms)
          VALUES ('rem-tx-1', '2026-12-02', 'deposit', 1200, NULL, 'income', 'salary', 'Remote v1 salary', ${ts}, ${ts});
        INSERT INTO etf_holdings (id, symbol, quote_ticker, exchange_label, name, current_shares, last_unit_price, last_price_updated_at, ytd_start_price, updated_at_ms)
          VALUES ('rem-etf-1', 'VWCE', 'VWCE.DE', 'XETRA:VWCE', 'Vanguard FTSE All-World', 10, 120, '2026-12-02', 100, ${ts});
        INSERT INTO monthly_snapshots (id, year_month, total_liquidity, total_stocks, total_net_worth, notes, updated_at_ms)
          VALUES ('2026-12', '2026-12', 0, 1200, 1200, 'v1 month', ${ts});
        INSERT INTO etf_snapshots (id, year_month, holding_id, shares, unit_price, total_value, updated_at_ms)
          VALUES ('2026-12:rem-etf-1', '2026-12', 'rem-etf-1', 10, 120, 1200, ${ts});
      `);
      remoteV1Bytes = new Uint8Array(sqlite3.capi.sqlite3_js_db_export(v1Remote));
    } finally {
      v1Remote.close();
    }

    const res = await mergeRemoteDatabase(local, remoteV1Bytes, 0);
    expect(res.conflicts).toHaveLength(0);
    expect(res.insertedCount).toBeGreaterThanOrEqual(4);

    const txs = await local.transactions.list();
    expect(txs.map((t) => t.notes).sort()).toEqual(['Local v2 tx', 'Remote v1 salary']);

    const holdings = await local.holdings.list();
    expect(holdings).toHaveLength(1);
    expect(holdings[0].symbol).toBe('VWCE');
    expect(JSON.parse(holdings[0].metadata_json).legacyLastUnitPrice).toBe(120);

    const holdSnaps = await local.snapshots.listHoldingSnapshots('2026-12');
    expect(holdSnaps).toHaveLength(1);
    expect(holdSnaps[0].shares).toBe(10);
    expect(holdSnaps[0].unit_price).toBe(120);

    await local.close();
  });

  it('flags true same-row conflict and resolves cleanly via local, remote, and both', async () => {
    const base = createDirectDbClient();
    await base.init();

    const tx = await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -15,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Lunch',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    await devA.transactions.update(tx.id, { amount: -18, notes: 'Lunch (Android)' });
    await devB.transactions.update(tx.id, { amount: -22, notes: 'Lunch (PC)' });

    const mergeRes = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
    expect(mergeRes.conflicts).toHaveLength(1);
    expect(mergeRes.conflicts[0].table).toBe('transactions');
    expect(mergeRes.conflicts[0].rowId).toBe(tx.id);

    // Resolve with 'both' -> keeps local and inserts remote with a new UUID
    await applyConflictResolutions(devA, [
      { ...mergeRes.conflicts[0], resolution: 'both' },
    ]);

    const txs = await devA.transactions.list();
    expect(txs).toHaveLength(2);
    expect(txs[0].id).not.toBe(txs[1].id);
    expect(txs.map((t) => t.notes).sort()).toEqual(['Lunch (Android)', 'Lunch (PC)']);
  });

  it('does not emit spurious conflict when both devices make identical payload edits', async () => {
    const base = createDirectDbClient();
    await base.init();

    const tx = await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -10,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Original',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    await devA.transactions.update(tx.id, { notes: 'Edited identically' });
    await devB.transactions.update(tx.id, { notes: 'Edited identically' });

    const res = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
    expect(res.conflicts).toHaveLength(0);
  });

  it('aborts cleanly without mutating local DB when remote bytes are corrupt', async () => {
    const local = createDirectDbClient();
    await local.init();
    await local.transactions.create({
      date: '2026-12-01',
      type: 'deposit',
      amount: 100,
      category_id: null,
      primary_category: 'income',
      secondary_category: 'salary',
      notes: 'Intact row',
    });

    await expect(
      mergeRemoteDatabase(local, new Uint8Array([0, 1, 2, 3, 4]), 0),
    ).rejects.toThrow();

    const rows = await local.transactions.list();
    expect(rows).toHaveLength(1);
    expect(rows[0].notes).toBe('Intact row');
  });

  it('transitions SyncOrchestrator to NEEDS_RECONNECT on 401 without clearing local_dirty', async () => {
    const client = createDirectDbClient();
    await client.init();
    await client.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -5,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Unsynced coffee',
    });

    setInMemorySession({
      accessToken: 'expired-token',
      expiresAtMs: Date.now() + 300_000,
      scope: 'https://www.googleapis.com/auth/drive.file',
    });

    const onAuthExpired = vi.fn();
    const orch = createSyncOrchestrator({ dbClient: client, onAuthExpired });
    await orch.init();

    orch.handleHttpError(401);

    expect(orch.getSyncState().status).toBe('NEEDS_RECONNECT');
    expect(getAccessToken()).toBeNull();
    expect(await client.syncMeta.isLocalDirty()).toBe(true);
    expect(onAuthExpired).toHaveBeenCalledTimes(1);

    orch.destroy();
  });

  it('updates valora.db in-place by fileId via PATCH and mirrors transactions.csv', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'drive-db-123',
        name: 'valora.db',
        headRevisionId: 'rev-2',
        parents: ['folder-1'],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await uploadValoraDbAndCsvMirror('tok-123', {
      fileId: 'drive-db-123',
      dbBytes: new Uint8Array([1, 2, 3]),
      transactionsCsv: 'date,type,amount\r\n2026-12-01,withdrawal,-5\r\n',
      csvFileId: 'drive-csv-456',
    });

    expect(res.dbFile.id).toBe('drive-db-123');
    expect(res.dbFile.headRevisionId).toBe('rev-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/files/drive-db-123?uploadType=multipart');
    expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
    expect(String(fetchMock.mock.calls[1][0])).toContain('/files/drive-csv-456?uploadType=multipart');
    expect(fetchMock.mock.calls[1][1]?.method).toBe('PATCH');
  });

  it('propagates remote hard-deletes for unmodified local rows while preserving new local rows', async () => {
    const base = createDirectDbClient();
    await base.init();

    const oldTx = await base.transactions.create({
      date: '2026-11-15',
      type: 'withdrawal',
      amount: -25,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Will be hard-deleted on PC',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();

    const android = createDirectDbClient();
    await android.importDatabaseBytes(baseBytes);
    const pc = createDirectDbClient();
    await pc.importDatabaseBytes(baseBytes);

    // PC hard-deletes oldTx
    await pc.transactions.hardDelete(oldTx.id);

    // Android creates a brand new local transaction after syncTime
    const newLocalTx = await android.transactions.create({
      date: '2026-12-02',
      type: 'withdrawal',
      amount: -4.5,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'coffee',
      notes: 'Keep me',
    });

    const res = await mergeRemoteDatabase(android, await pc.exportDatabaseBytes(), syncTime);
    expect(res.conflicts).toHaveLength(0);
    expect(res.deletedCount).toBe(1);

    const allTxs = await android.transactions.list({ includeDeleted: true });
    expect(allTxs.map((t) => t.id)).toEqual([newLocalTx.id]);
  });

  it('merges holding_trades and supports "both" conflict resolution', async () => {
    const base = createDirectDbClient();
    await base.init();

    const holding = await base.holdings.create({ symbol: 'VWCE', name: 'Vanguard FTSE All-World' });
    const trade = await base.holdingTrades.create({
      holding_id: holding.id,
      date: '2026-10-01',
      type: 'buy',
      shares: 5,
      unit_price: 120,
      fees: 1,
      notes: 'Base trade',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    // Concurrent edit to same trade + new trade on devB
    await devA.holdingTrades.update(trade.id, { shares: 6, notes: 'DevA edit' });
    await devB.holdingTrades.update(trade.id, { shares: 7, notes: 'DevB edit' });
    const extraTrade = await devB.holdingTrades.create({
      holding_id: holding.id,
      date: '2026-10-15',
      type: 'buy',
      shares: 3,
      unit_price: 122,
    });

    const mergeRes = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
    expect(mergeRes.conflicts).toHaveLength(1);
    expect(mergeRes.conflicts[0].table).toBe('holding_trades');
    expect(mergeRes.conflicts[0].rowId).toBe(trade.id);

    // Resolve with 'both'
    await applyConflictResolutions(devA, [
      { ...mergeRes.conflicts[0], resolution: 'both' },
    ]);

    const allTrades = await devA.holdingTrades.list({ holdingId: holding.id });
    expect(allTrades).toHaveLength(3);
    expect(allTrades.some((t) => t.id === extraTrade.id)).toBe(true);
    expect(allTrades.some((t) => t.shares === 6)).toBe(true);
    expect(allTrades.some((t) => t.shares === 7)).toBe(true);
  });

  it('handles split_parent FK ordering, secondary UNIQUE LWW collisions, and clock-skewed remote inserts', async () => {
    const devA = createDirectDbClient();
    await devA.init();
    const devB = createDirectDbClient();
    await devB.init();

    // Both devices independently create an account with the same name -> secondary UNIQUE collision
    await devA.accounts.create({ name: 'Joint Checking', group_type: 'cash_liquidity' });
    await new Promise((r) => setTimeout(r, 5));
    await devB.accounts.create({ name: 'Joint Checking', group_type: 'savings' });

    // devB creates a split_parent + child (child created_at_ms ensures both exist in remote)
    const parent = await devB.transactions.create({
      date: '2026-12-05',
      type: 'split_parent',
      amount: -100,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Split parent',
    });
    await devB.transactions.create({
      date: '2026-12-05',
      type: 'withdrawal',
      amount: 100,
      primary_category: 'food',
      secondary_category: 'groceries',
      parent_tx_id: parent.id,
      notes: 'Split child',
    });

    // Simulate clock skew: lastSyncedAtMs is far in the future relative to devB's rows
    const futureSyncTime = Date.now() + 60_000;
    const mergeRes = await mergeRemoteDatabase(
      devA,
      await devB.exportDatabaseBytes(),
      futureSyncTime,
    );

    expect(mergeRes.conflicts).toHaveLength(0);
    // Secondary UNIQUE collision resolved via LWW (devB is newer -> 'savings')
    const mergedAccs = await devA.accounts.list();
    expect(mergedAccs).toHaveLength(1);
    expect(mergedAccs[0].group_type).toBe('savings');

    // Split parent + child both inserted despite clock skew and FK order
    const mergedTxs = await devA.transactions.list();
    expect(mergedTxs.map((t) => t.notes).sort()).toEqual(['Split child', 'Split parent']);

    await devA.close();
    await devB.close();
  });

  it('remaps child FKs when parent natural-key collision resolves to surviving local ID', async () => {
    const devA = createDirectDbClient();
    await devA.init();
    const devB = createDirectDbClient();
    await devB.init();

    // Local parent entities created first
    const localAcc = await devA.accounts.create({ name: 'Main Bank', group_type: 'cash_liquidity' });
    const localHold = await devA.holdings.create({ symbol: 'IWDA', name: 'Local IWDA' });
    const localCat = await devA.categories.create({
      primary_name: 'Custom',
      secondary_name: 'Coffee',
      type: 'expense',
    });

    await new Promise((r) => setTimeout(r, 5));

    // Remote creates independent entities with the same natural keys -> different UUIDs
    const remoteAcc = await devB.accounts.create({ name: 'Main Bank', group_type: 'savings' });
    const remoteHold = await devB.holdings.create({ symbol: 'IWDA', name: 'Remote IWDA' });
    const remoteCat = await devB.categories.create({
      primary_name: 'Custom',
      secondary_name: 'Coffee',
      type: 'expense',
    });

    // Remote creates child rows referencing the remote parent IDs
    await devB.snapshots.upsertAccountSnapshot('2026-10', remoteAcc.id, 4200);
    await devB.snapshots.upsertHoldingSnapshot('2026-10', remoteHold.id, 10, 95);
    await devB.holdingTrades.create({
      holding_id: remoteHold.id,
      date: '2026-10-05',
      type: 'buy',
      shares: 10,
      unit_price: 95,
      notes: 'Remote trade',
    });
    await devB.transactions.create({
      date: '2026-10-06',
      type: 'withdrawal',
      amount: -3.5,
      category_id: remoteCat.id,
      primary_category: 'Custom',
      secondary_category: 'Coffee',
      notes: 'Remote coffee',
    });

    const res = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), 0);
    expect(res.conflicts).toHaveLength(0);

    const accSnaps = await devA.snapshots.listAccountSnapshots('2026-10');
    expect(accSnaps).toHaveLength(1);
    expect(accSnaps[0].account_id).toBe(localAcc.id);
    expect(accSnaps[0].id).toBe(`2026-10:${localAcc.id}`);
    expect(accSnaps[0].balance).toBe(4200);

    const holdSnaps = await devA.snapshots.listHoldingSnapshots('2026-10');
    expect(holdSnaps).toHaveLength(1);
    expect(holdSnaps[0].holding_id).toBe(localHold.id);
    expect(holdSnaps[0].id).toBe(`2026-10:${localHold.id}`);

    const trades = await devA.holdingTrades.list({ holdingId: localHold.id });
    expect(trades).toHaveLength(1);
    expect(trades[0].holding_id).toBe(localHold.id);
    expect(trades[0].notes).toBe('Remote trade');

    const txs = await devA.transactions.list();
    expect(txs).toHaveLength(1);
    expect(txs[0].category_id).toBe(localCat.id);
    expect(txs[0].notes).toBe('Remote coffee');

    await devA.close();
    await devB.close();
  });

  it('evicts stale natural keys on same-ID soft-delete so a recreated entity in the same batch is preserved', async () => {
    const base = createDirectDbClient();
    await base.init();

    const cat1 = await base.categories.create({
      primary_name: 'ProbeCat',
      secondary_name: 'Sub',
      type: 'expense',
      color_hex: '#000000',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const lastSyncedAtMs = Date.now();

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    await new Promise((r) => setTimeout(r, 5));

    // Remote soft-deletes cat1 and creates cat2 with the same natural key
    await devB.categories.softDelete(cat1.id);
    const cat2 = await devB.categories.create({
      primary_name: 'ProbeCat',
      secondary_name: 'Sub',
      type: 'expense',
      color_hex: '#111111',
    });

    const res = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), lastSyncedAtMs);
    expect(res.conflicts).toHaveLength(0);

    const rows = await devA.query<{ id: string; deleted_at_ms: number | null; color_hex: string }>(
      `SELECT id, deleted_at_ms, color_hex FROM categories WHERE primary_name = 'ProbeCat' ORDER BY color_hex ASC`,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].id).toBe(cat1.id);
    expect(rows[0].deleted_at_ms).not.toBeNull();
    expect(rows[0].color_hex).toBe('#000000');
    expect(rows[1].id).toBe(cat2.id);
    expect(rows[1].deleted_at_ms).toBeNull();
    expect(rows[1].color_hex).toBe('#111111');

    await base.close();
    await devA.close();
    await devB.close();
  });

  it('evicts stale natural keys regardless of remote row scan order (new row precedes same-ID soft-delete)', async () => {
    const base = createDirectDbClient();
    await base.init();

    const cat1 = await base.categories.create({
      primary_name: 'ProbeCatOrder',
      secondary_name: 'Sub',
      type: 'expense',
      color_hex: '#000000',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const lastSyncedAtMs = Date.now();

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    await new Promise((r) => setTimeout(r, 5));

    // Arrange devB so cat2 (active, reusing the natural key) has an earlier rowid
    // than soft-deleted cat1, causing SELECT * FROM categories to yield cat2 before cat1.
    await devB.executeBatch([
      { sql: 'DELETE FROM categories WHERE id = ?', bind: [cat1.id] },
    ]);
    const cat2 = await devB.categories.create({
      primary_name: 'ProbeCatOrder',
      secondary_name: 'Sub',
      type: 'expense',
      color_hex: '#111111',
    });
    const deletedAt = Date.now() + 10;
    await devB.executeBatch([
      {
        sql: `INSERT INTO categories (id, primary_name, secondary_name, type, icon_key, color_hex, sort_order, is_archived, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        bind: [
          cat1.id,
          'ProbeCatOrder',
          'Sub',
          'expense',
          cat1.icon_key,
          '#000000',
          cat1.sort_order,
          0,
          deletedAt,
          deletedAt,
        ],
      },
    ]);

    const remoteOrder = await devB.query<{ id: string }>(
      `SELECT id FROM categories WHERE primary_name = 'ProbeCatOrder'`,
    );
    expect(remoteOrder.map((r) => r.id)).toEqual([cat2.id, cat1.id]);

    const res = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), lastSyncedAtMs);
    expect(res.conflicts).toHaveLength(0);

    const rows = await devA.query<{ id: string; deleted_at_ms: number | null; color_hex: string }>(
      `SELECT id, deleted_at_ms, color_hex FROM categories WHERE primary_name = 'ProbeCatOrder' ORDER BY color_hex ASC`,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].id).toBe(cat1.id);
    expect(rows[0].deleted_at_ms).toBe(deletedAt);
    expect(rows[0].color_hex).toBe('#000000');
    expect(rows[1].id).toBe(cat2.id);
    expect(rows[1].deleted_at_ms).toBeNull();
    expect(rows[1].color_hex).toBe('#111111');

    await base.close();
    await devA.close();
    await devB.close();
  });

  it('recovers offline multi-device edits when both timestamps are <= lastSyncedAtMs and emits conflict on clock skew / tie', async () => {
    const base = createDirectDbClient();
    await base.init();

    const txRecover = await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -10,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Base note',
    });
    const txSkew = await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -20,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Skew base',
    });
    const txTie = await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -30,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Tie base',
    });

    const baseBytes = await base.exportDatabaseBytes();
    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    // Force explicit timestamps <= lastSyncedAtMs (300)
    await devA.executeBatch([
      { sql: `UPDATE transactions SET updated_at_ms = 100, notes = 'A old' WHERE id = ?`, bind: [txRecover.id] },
      { sql: `UPDATE transactions SET updated_at_ms = 200, notes = 'A newer skew' WHERE id = ?`, bind: [txSkew.id] },
      { sql: `UPDATE transactions SET updated_at_ms = 150, notes = 'A tie' WHERE id = ?`, bind: [txTie.id] },
    ]);
    await devB.executeBatch([
      { sql: `UPDATE transactions SET updated_at_ms = 200, notes = 'B offline edit' WHERE id = ?`, bind: [txRecover.id] },
      { sql: `UPDATE transactions SET updated_at_ms = 100, notes = 'B older skew' WHERE id = ?`, bind: [txSkew.id] },
      { sql: `UPDATE transactions SET updated_at_ms = 150, notes = 'B tie' WHERE id = ?`, bind: [txTie.id] },
    ]);

    const res = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), 300);

    // txRecover cleanly recovered Device B's edit without silent data loss
    const recovered = await devA.transactions.getById(txRecover.id);
    expect(recovered?.notes).toBe('B offline edit');

    // txSkew and txTie emit conflicts so neither edit is silently lost
    const conflictIds = res.conflicts.map((c) => c.rowId).sort();
    expect(conflictIds).toEqual([txSkew.id, txTie.id].sort());

    await base.close();
    await devA.close();
    await devB.close();
  });

  it('handles Pass-1 A<->B rename swaps without SQLITE_CONSTRAINT_UNIQUE and emits conflict on rename-vs-new-local-row collision', async () => {
    const base = createDirectDbClient();
    await base.init();

    const accA = await base.accounts.create({ name: 'Alpha', group_type: 'cash_liquidity' });
    const accB = await base.accounts.create({ name: 'Beta', group_type: 'savings' });
    const accC = await base.accounts.create({ name: 'Gamma', group_type: 'cash_liquidity' });
    const catA = await base.categories.create({ primary_name: 'SwapP', secondary_name: 'One', type: 'expense' });
    const catB = await base.categories.create({ primary_name: 'SwapP', secondary_name: 'Two', type: 'expense' });
    const holdA = await base.holdings.create({ symbol: 'AAA', name: 'Hold A' });
    const holdB = await base.holdings.create({ symbol: 'BBB', name: 'Hold B' });

    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();
    await new Promise((r) => setTimeout(r, 5));

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    // Device B swaps Alpha <-> Beta, One <-> Two, AAA <-> BBB, AND renames Gamma -> Delta
    await devB.accounts.update(accA.id, { name: '__tmp_swap__' });
    await devB.accounts.update(accB.id, { name: 'Alpha' });
    await devB.accounts.update(accA.id, { name: 'Beta' });
    await devB.accounts.update(accC.id, { name: 'Delta' });

    await devB.categories.update(catA.id, { secondary_name: '__tmp_cat__' });
    await devB.categories.update(catB.id, { secondary_name: 'One' });
    await devB.categories.update(catA.id, { secondary_name: 'Two' });

    await devB.holdings.update(holdA.id, { symbol: '__TMP__' });
    await devB.holdings.update(holdB.id, { symbol: 'AAA' });
    await devB.holdings.update(holdA.id, { symbol: 'BBB' });

    // Device A independently created a brand new local account named 'Delta'
    const localDelta = await devA.accounts.create({ name: 'Delta', group_type: 'savings' });

    const res = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);

    // Swaps succeeded cleanly!
    expect((await devA.accounts.getById(accA.id))?.name).toBe('Beta');
    expect((await devA.accounts.getById(accB.id))?.name).toBe('Alpha');
    expect((await devA.categories.getById(catA.id))?.secondary_name).toBe('Two');
    expect((await devA.categories.getById(catB.id))?.secondary_name).toBe('One');
    expect((await devA.holdings.getById(holdA.id))?.symbol).toBe('BBB');
    expect((await devA.holdings.getById(holdB.id))?.symbol).toBe('AAA');

    // Rename of accC ('Gamma' -> 'Delta') collided with localDelta -> emitted conflict, no crash
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0].table).toBe('accounts');
    expect(res.conflicts[0].rowId).toBe(accC.id);

    // Resolving conflict by choosing 'remote' safely disambiguates localDelta instead of crashing
    await applyConflictResolutions(devA, [{ ...res.conflicts[0], resolution: 'remote' }]);
    expect((await devA.accounts.getById(accC.id))?.name).toBe('Delta');
    expect((await devA.accounts.getById(localDelta.id))?.name).toBe('Delta (local)');

    await base.close();
    await devA.close();
    await devB.close();
  });

  it('guards applyConflictResolutions "both" on split_parent (cloning active children or disallowing childless orphan) and defers FKs', async () => {
    const base = createDirectDbClient();
    await base.init();

    // Case 1: split_parent WITH active children
    const parentWithChildren = await base.transactions.create({
      date: '2026-12-01',
      type: 'split_parent',
      amount: -100,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Split parent base',
    });
    await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: 60,
      primary_category: 'food',
      secondary_category: 'groceries',
      parent_tx_id: parentWithChildren.id,
      notes: 'Child 1',
    });
    await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: 40,
      primary_category: 'homeneeds',
      secondary_category: 'others',
      parent_tx_id: parentWithChildren.id,
      notes: 'Child 2',
    });

    // Case 2: childless split_parent
    const childlessParent = await base.transactions.create({
      date: '2026-12-02',
      type: 'split_parent',
      amount: -50,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Childless base',
    });

    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();
    await new Promise((r) => setTimeout(r, 5));

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    await devA.transactions.update(parentWithChildren.id, { notes: 'Parent A' });
    await devB.transactions.update(parentWithChildren.id, { notes: 'Parent B' });
    await devA.transactions.update(childlessParent.id, { notes: 'Childless A' });
    await devB.transactions.update(childlessParent.id, { notes: 'Childless B' });

    const mergeRes = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
    expect(mergeRes.conflicts).toHaveLength(2);

    await applyConflictResolutions(
      devA,
      mergeRes.conflicts.map((c) => ({ ...c, resolution: 'both' as const })),
    );

    const allTxs = await devA.transactions.list();
    // parentWithChildren was duplicated WITH 2 cloned children pointing to the new parent UUID
    const splitParents = allTxs.filter(
      (t) => t.type === 'split_parent' && (t.notes === 'Parent A' || t.notes === 'Parent B'),
    );
    expect(splitParents).toHaveLength(2);
    const clonedParent = splitParents.find((t) => t.notes === 'Parent B')!;
    const clonedChildren = allTxs.filter((t) => t.parent_tx_id === clonedParent.id);
    expect(clonedChildren).toHaveLength(2);
    expect(clonedChildren.map((c) => c.notes).sort()).toEqual(['Child 1', 'Child 2']);

    // childlessParent was NOT duplicated into a second orphan split_parent
    const childlessRows = allTxs.filter((t) => t.notes === 'Childless A' || t.notes === 'Childless B');
    expect(childlessRows).toHaveLength(1);
    expect(childlessRows[0].notes).toBe('Childless A');

    // Verify PRAGMA defer_foreign_keys = ON allows child-before-parent resolution batch
    const newCatId = 'cat-deferred-fk-test';
    const newTxId = 'tx-deferred-fk-test';
    await applyConflictResolutions(devA, [
      {
        table: 'transactions',
        rowId: newTxId,
        localRow: {},
        remoteRow: {
          id: newTxId,
          date: '2026-12-03',
          type: 'withdrawal',
          amount: -9.99,
          category_id: newCatId,
          primary_category: 'Deferred',
          secondary_category: 'Sub',
          notes: 'Child before parent',
          parent_tx_id: null,
          refund_of_tx_id: null,
          exclude_from_stats: 0,
          created_at_ms: Date.now(),
          updated_at_ms: Date.now(),
          deleted_at_ms: null,
        },
        localUpdatedAtMs: 0,
        remoteUpdatedAtMs: Date.now(),
        resolution: 'remote',
      },
      {
        table: 'categories',
        rowId: newCatId,
        localRow: {},
        remoteRow: {
          id: newCatId,
          primary_name: 'Deferred',
          secondary_name: 'Sub',
          type: 'expense',
          icon_key: 'category',
          color_hex: '#000000',
          sort_order: 99,
          is_archived: 0,
          updated_at_ms: Date.now(),
          deleted_at_ms: null,
        },
        localUpdatedAtMs: 0,
        remoteUpdatedAtMs: Date.now(),
        resolution: 'remote',
      },
    ]);
    expect((await devA.transactions.getById(newTxId))?.category_id).toBe(newCatId);

    await base.close();
    await devA.close();
    await devB.close();
  });
});
