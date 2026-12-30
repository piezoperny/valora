import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDirectDbClient,
  createRepositories,
  DatabaseIntegrityError,
  DEFAULT_CATEGORIES,
  detectSchemaVersion,
  hasSqliteMagicHeader,
  migrateV1ToV2,
  REQUIRED_TABLES,
  SqliteEngine,
  type Repositories,
} from '../../src/db';
import { REDUNDANT_LEGACY_INDEXES } from '../../src/db/migrations';
import { SCHEMA_DDL } from '../../src/db/schema.sql';
import { TARGET_SQLITE_PAGE_SIZE } from '../../src/db/sqliteEngine';

const V1_TEST_DDL = `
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

describe('M1: SQLite-WASM Engine, Schema v2, Migrations, Repositories & QuoteCache', () => {
  let engine: SqliteEngine;
  let repos: Repositories;

  beforeEach(async () => {
    engine = new SqliteEngine({ storageMode: 'memory' });
    const backend = await engine.init();
    expect(backend).toBe('memory');
    repos = createRepositories(engine);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await engine.close();
  });

  it('creates all 10 v2 schema tables, pragmas, 44 deterministic categories, and default financial settings', async () => {
    const db = engine.getRawDb();
    expect(db.selectValue('PRAGMA user_version;')).toBe(4);
    expect(db.selectValue('PRAGMA foreign_keys;')).toBe(1);

    const tables = engine
      .query<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .map((r) => r.name);
    for (const req of REQUIRED_TABLES) {
      expect(tables).toContain(req);
    }

    const categories = repos.categories.list();
    expect(categories).toHaveLength(44);
    expect(DEFAULT_CATEGORIES).toHaveLength(44);

    // Deterministic UUIDv5 check across a fresh engine instance
    const engine2 = new SqliteEngine({ storageMode: 'memory' });
    await engine2.init();
    try {
      const repos2 = createRepositories(engine2);
      const cats2 = repos2.categories.list();
      expect(cats2.map((c) => c.id)).toEqual(categories.map((c) => c.id));
    } finally {
      await engine2.close();
    }

    const settings = repos.settings.getAll();
    expect(settings.currency_symbol).toBe('€');
    expect(repos.syncMeta.get('db_instance_id')).toBeTruthy();
    expect(repos.syncMeta.isLocalDirty()).toBe(false);
  });

  it('validates enumerations in TS repositories and supports v2 fields', () => {
    expect(() =>
      repos.categories.create({
        primary_name: 'test',
        secondary_name: 'bad',
        type: 'invalid' as 'expense',
      }),
    ).toThrow(/Invalid CategoryType/);

    expect(() =>
      repos.transactions.create({
        date: '2026-12-01',
        type: 'transfer' as 'withdrawal',
        amount: 10,
        primary_category: 'food',
      }),
    ).toThrow(/Invalid TransactionType/);

    expect(() =>
      repos.accounts.create({
        name: 'Bad Account',
        group_type: 'crypto_wallet' as 'cash_liquidity',
      }),
    ).toThrow(/Invalid AccountGroupType/);

    expect(() =>
      repos.holdings.create({
        symbol: 'BAD',
        asset_class: 'nft' as 'etf',
      }),
    ).toThrow(/Invalid AssetClass/);

    // Liability account auto-flags is_liability = 1
    const card = repos.accounts.create({
      name: 'Visa Platinum',
      group_type: 'credit_card',
      metadata_json: JSON.stringify({ creditLimit: 5000, apr: 18.9 }),
    });
    expect(card.is_liability).toBe(1);
    expect(JSON.parse(card.metadata_json).creditLimit).toBe(5000);

    // CategoryBudgetsRepo
    const budget = repos.categoryBudgets.upsert({
      primary_category: 'Food',
      is_watchlisted: 1,
      monthly_budget: 450,
    });
    expect(budget.id).toBe('food');
    expect(budget.is_watchlisted).toBe(1);
    expect(budget.monthly_budget).toBe(450);
    expect(repos.categoryBudgets.list({ watchlistedOnly: true })).toHaveLength(1);
  });

  it('supports TransactionsRepo split_parent, parent_tx_id, refund_of_tx_id, exclude_from_stats, restore, and hardDelete', () => {
    const parent = repos.transactions.create({
      date: '2026-12-01',
      type: 'split_parent',
      amount: -100,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Supermarket receipt',
    });
    const child = repos.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: 40,
      primary_category: 'homeneeds',
      secondary_category: 'cleaning supplies',
      parent_tx_id: parent.id,
      exclude_from_stats: 1,
    });
    expect(child.parent_tx_id).toBe(parent.id);
    expect(child.exclude_from_stats).toBe(1);

    const refund = repos.transactions.create({
      date: '2026-12-02',
      type: 'deposit',
      amount: 15,
      primary_category: 'income',
      secondary_category: 'refunds',
      refund_of_tx_id: child.id,
    });
    expect(refund.refund_of_tx_id).toBe(child.id);

    expect(repos.transactions.softDelete(refund.id)).toBe(true);
    expect(repos.transactions.getById(refund.id)).toBeNull();
    expect(repos.transactions.restore(refund.id)).toBe(true);
    expect(repos.transactions.getById(refund.id)).not.toBeNull();
    expect(repos.transactions.hardDelete(refund.id)).toBe(true);
    expect(repos.transactions.list({ includeDeleted: true }).some((t) => t.id === refund.id)).toBe(
      false,
    );
  });

  it('stores raw account_snapshots & holding_snapshots without derived columns on monthly_snapshots', () => {
    const acc = repos.accounts.create({ name: 'BBVA', group_type: 'cash_liquidity' });
    const holding = repos.holdings.create({
      symbol: 'VWCE',
      quote_ticker: 'VWCE.DE',
      asset_class: 'etf',
      portfolio_group: 'Core Portfolio',
    });

    const accSnap = repos.snapshots.upsertAccountSnapshot('2026-12', acc.id, 3500);
    expect(accSnap.balance).toBe(3500);

    const holdSnap = repos.snapshots.upsertHoldingSnapshot('2026-12', holding.id, 10, 125.5);
    expect(holdSnap.shares).toBe(10);
    expect(holdSnap.unit_price).toBe(125.5);
    expect((holdSnap as unknown as Record<string, unknown>).total_value).toBeUndefined();

    const monthly = repos.snapshots.getMonthly('2026-12')!;
    expect(monthly.year_month).toBe('2026-12');
    expect((monthly as unknown as Record<string, unknown>).total_net_worth).toBeUndefined();
  });

  it('migrates v1 database to v2 non-destructively, preserving 100% of rows and legacy quote metadata', async () => {
    const sqlite3 = await sqlite3InitModule();
    const v1Db = new sqlite3.oo1.DB(':memory:', 'ct');
    let v1Bytes: Uint8Array;
    try {
      v1Db.exec(V1_TEST_DDL);
      v1Db.exec(`
        INSERT INTO _sync_meta (key, value) VALUES ('db_instance_id', 'inst-v1'), ('local_dirty', '0');
        INSERT INTO categories (id, primary_name, secondary_name, type, updated_at_ms)
          VALUES ('cat-1', 'food', 'groceries', 'expense', 1000);
        INSERT INTO transactions (id, date, type, amount, category_id, primary_category, secondary_category, notes, created_at_ms, updated_at_ms)
          VALUES ('tx-1', '2026-11-15', 'withdrawal', -45.2, 'cat-1', 'food', 'groceries', 'V1 grocery run', 1000, 1000);
        INSERT INTO accounts (id, name, group_type, country_code, currency, updated_at_ms)
          VALUES ('acc-1', 'V1 Checking', 'cash_liquidity', 'ES', 'EUR', 1000);
        INSERT INTO etf_holdings (id, symbol, quote_ticker, exchange_label, name, current_shares, last_unit_price, last_price_updated_at, ytd_start_price, updated_at_ms)
          VALUES ('etf-1', 'SWRD', 'SWRD.AS', 'AMS:SWRD', 'SPDR MSCI World', 42.5, 48.75, '2026-11-30', 41.2, 1000);
        INSERT INTO monthly_snapshots (id, year_month, total_liquidity, total_stocks, total_net_worth, notes, updated_at_ms)
          VALUES ('2026-11', '2026-11', 5000, 2071.875, 7071.875, 'Nov v1 note', 1000);
        INSERT INTO account_snapshots (id, year_month, account_id, balance, updated_at_ms)
          VALUES ('2026-11:acc-1', '2026-11', 'acc-1', 5000, 1000);
        INSERT INTO etf_snapshots (id, year_month, holding_id, shares, unit_price, total_value, updated_at_ms)
          VALUES ('2026-11:etf-1', '2026-11', 'etf-1', 42.5, 48.75, 2071.875, 1000);
        INSERT INTO financial_settings (key, value, updated_at_ms)
          VALUES ('currency_symbol', '€', 1000);
      `);
      expect(detectSchemaVersion(v1Db)).toBe(1);
      v1Bytes = new Uint8Array(sqlite3.capi.sqlite3_js_db_export(v1Db));
    } finally {
      v1Db.close();
    }

    // Import v1 bytes into v4 engine -> auto-migrates v1 -> v2 -> v3 -> v4
    await engine.importDatabaseBytes(v1Bytes);
    expect(detectSchemaVersion(engine.getRawDb())).toBe(4);
    expect(engine.getRawDb().selectValue('PRAGMA user_version;')).toBe(4);

    // Verify 100% of rows preserved
    const txs = repos.transactions.list();
    expect(txs).toHaveLength(1);
    expect(txs[0].notes).toBe('V1 grocery run');
    expect(txs[0].exclude_from_stats).toBe(0);

    const holdings = repos.holdings.list();
    expect(holdings).toHaveLength(1);
    expect(holdings[0].symbol).toBe('SWRD');
    expect(holdings[0].asset_class).toBe('etf');
    expect(holdings[0].portfolio_group).toBe('Core Portfolio');
    const meta = JSON.parse(holdings[0].metadata_json);
    expect(meta.legacyCurrentShares).toBe(42.5);
    expect(meta.legacyLastUnitPrice).toBe(48.75);
    expect(meta.legacyYtdStartPrice).toBe(41.2);

    const holdSnaps = repos.snapshots.listHoldingSnapshots('2026-11');
    expect(holdSnaps).toHaveLength(1);
    expect(holdSnaps[0].shares).toBe(42.5);
    expect(holdSnaps[0].unit_price).toBe(48.75);

    // Calling migrateV1ToV2 again on v3 DB is a no-op
    expect(migrateV1ToV2(engine.getRawDb())).toBe(false);
  });

  it('exports standalone SQLite bytes, rolls back on corrupt DBs, and emits onMutate(changedTables)', async () => {
    const client = createDirectDbClient();
    await client.init();
    const mutatedEvents: Array<readonly string[]> = [];
    const unsub = client.onMutate((tables) => {
      mutatedEvents.push(tables);
    });

    try {
      await client.transactions.create({
        date: '2026-12-11',
        type: 'withdrawal',
        amount: 15,
        primary_category: 'transport',
        secondary_category: 'fuel',
      });
      expect(mutatedEvents).toEqual([['transactions']]);

      const exported = await client.exportDatabaseBytes({ vacuum: true });
      expect(hasSqliteMagicHeader(exported)).toBe(true);

      await expect(client.importDatabaseBytes(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(
        DatabaseIntegrityError,
      );
      expect(await client.transactions.list()).toHaveLength(1);
    } finally {
      unsub();
      await client.close();
    }
  });

  it('migrates v2 database to v3 without data loss and supports HoldingTradesRepo & CategoryBudgetsRepo sort/reorder', async () => {
    const engine = new SqliteEngine({ storageMode: 'memory' });
    await engine.init();
    const rawDb = engine.getRawDb();

    // Simulate a v2 database by dropping holding_trades and setting user_version = 2
    rawDb.exec('DROP TABLE IF EXISTS holding_trades; PRAGMA user_version = 2;');
    expect(detectSchemaVersion(rawDb)).toBe(2);

    const { migrateV2ToV3 } = await import('../../src/db/migrations');
    expect(migrateV2ToV3(rawDb)).toBe(true);
    expect(detectSchemaVersion(rawDb)).toBe(3);
    expect(migrateV2ToV3(rawDb)).toBe(false);

    const repos = createRepositories(engine);
    const holding = repos.holdings.create({ symbol: 'VWCE', name: 'Vanguard FTSE All-World' });

    // HoldingTradesRepo CRUD & validation
    expect(() =>
      repos.holdingTrades.create({
        holding_id: holding.id,
        date: '2026-10-01',
        type: 'buy',
        shares: 0,
        unit_price: 120,
      }),
    ).toThrow();

    const trade = repos.holdingTrades.create({
      holding_id: holding.id,
      date: '2026-10-01',
      type: 'buy',
      shares: 10,
      unit_price: 120.5,
      fees: 1.5,
      notes: 'Initial buy',
    });
    expect(trade.shares).toBe(10);
    expect(repos.holdingTrades.list({ holdingId: holding.id })).toHaveLength(1);

    const updated = repos.holdingTrades.update(trade.id, { shares: 12, fees: 2 });
    expect(updated?.shares).toBe(12);
    expect(updated?.fees).toBe(2);

    expect(repos.holdingTrades.softDelete(trade.id)).toBe(true);
    expect(repos.holdingTrades.list({ holdingId: holding.id })).toHaveLength(0);
    expect(repos.holdingTrades.list({ holdingId: holding.id, includeDeleted: true })).toHaveLength(1);

    // CategoryBudgetsRepo sort_order preservation & reorder
    const b1 = repos.categoryBudgets.upsert({ primary_category: 'Food', is_watchlisted: 1 });
    const b2 = repos.categoryBudgets.upsert({ primary_category: 'Transport', is_watchlisted: 1 });
    expect(b1.sort_order).toBe(0);
    expect(b2.sort_order).toBe(1);

    // Reorder [b2, b1]
    repos.categoryBudgets.reorder([b2.id, b1.id]);
    expect(repos.categoryBudgets.getById(b2.id)?.sort_order).toBe(0);
    expect(repos.categoryBudgets.getById(b1.id)?.sort_order).toBe(1);

    // Upsert without sort_order preserves existing sort_order
    const b1Updated = repos.categoryBudgets.upsert({
      primary_category: 'Food',
      is_watchlisted: 1,
      monthly_budget: 500,
    });
    expect(b1Updated.sort_order).toBe(1);
    expect(b1Updated.monthly_budget).toBe(500);

    await engine.close();
  });

  it('softDeleteAccountSnapshot soft-deletes existing account snapshot and marks local dirty', async () => {
    const acc = repos.accounts.create({
      name: 'Main Checking',
      group_type: 'cash_liquidity',
    });
    const snap = repos.snapshots.upsertAccountSnapshot('2026-07', acc.id, 1500);
    expect(snap.balance).toBe(1500);
    expect(repos.snapshots.listAccountSnapshots()).toHaveLength(1);

    repos.syncMeta.setLocalDirty(false);
    const deleted = repos.snapshots.softDeleteAccountSnapshot('2026-07', acc.id);
    expect(deleted).toBe(true);
    expect(repos.snapshots.listAccountSnapshots()).toHaveLength(0);
    expect(repos.syncMeta.isLocalDirty()).toBe(true);

    // Deleting again returns false
    expect(repos.snapshots.softDeleteAccountSnapshot('2026-07', acc.id)).toBe(false);

    // Re-upserting after soft-delete restores the row
    const restored = repos.snapshots.upsertAccountSnapshot('2026-07', acc.id, 2200);
    expect(restored.balance).toBe(2200);
    expect(restored.deleted_at_ms).toBeNull();
    expect(repos.snapshots.listAccountSnapshots()).toHaveLength(1);
  });

  it('SnapshotsRepo.upsertMonthly distinguishes undefined vs explicit null and preserves notes', () => {
    const initial = repos.snapshots.upsertMonthly({
      year_month: '2026-08',
      override_income: 3000,
      override_expenses: 1500,
      notes: 'August check-in',
    });
    expect(initial.override_income).toBe(3000);
    expect(initial.override_expenses).toBe(1500);
    expect(initial.notes).toBe('August check-in');

    // Omitting override_income & notes preserves them; explicit null clears override_expenses
    const cleared = repos.snapshots.upsertMonthly({
      year_month: '2026-08',
      override_expenses: null,
    });
    expect(cleared.override_income).toBe(3000);
    expect(cleared.override_expenses).toBeNull();
    expect(cleared.notes).toBe('August check-in');

    // Explicit notes overwrite
    const updatedNotes = repos.snapshots.upsertMonthly({
      year_month: '2026-08',
      notes: 'Updated note',
    });
    expect(updatedNotes.override_income).toBe(3000);
    expect(updatedNotes.override_expenses).toBeNull();
    expect(updatedNotes.notes).toBe('Updated note');
  });

  it('TransactionsRepo.softDelete and restore cascade to split_parent children', () => {
    const parent = repos.transactions.create({
      date: '2026-09-10',
      type: 'split_parent',
      amount: -120,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Supermarket split',
    });
    const child1 = repos.transactions.create({
      date: '2026-09-10',
      type: 'withdrawal',
      amount: 80,
      primary_category: 'food',
      secondary_category: 'groceries',
      parent_tx_id: parent.id,
    });
    const child2 = repos.transactions.create({
      date: '2026-09-10',
      type: 'withdrawal',
      amount: 40,
      primary_category: 'homeneeds',
      secondary_category: 'cleaning supplies',
      parent_tx_id: parent.id,
    });

    expect(repos.transactions.list()).toHaveLength(3);
    expect(repos.transactions.softDelete(parent.id)).toBe(true);
    expect(repos.transactions.list()).toHaveLength(0);

    // Both children were soft-deleted with the same timestamp
    const deletedRows = repos.transactions.list({ includeDeleted: true });
    expect(deletedRows).toHaveLength(3);
    expect(deletedRows.every((r) => r.deleted_at_ms !== null)).toBe(true);

    // Restoring parent restores both children
    expect(repos.transactions.restore(parent.id)).toBe(true);
    const restoredRows = repos.transactions.list();
    expect(restoredRows.map((r) => r.id).sort()).toEqual([child1.id, child2.id, parent.id].sort());
  });

  it('AccountsRepo.update syncs is_liability when group_type changes unless explicitly provided', () => {
    const acc = repos.accounts.create({
      name: 'Flexible Account',
      group_type: 'cash_liquidity',
    });
    expect(acc.is_liability).toBe(0);

    const asLoan = repos.accounts.update(acc.id, { group_type: 'loan' });
    expect(asLoan?.is_liability).toBe(1);

    const backToSavings = repos.accounts.update(acc.id, { group_type: 'savings' });
    expect(backToSavings?.is_liability).toBe(0);

    const explicitOverride = repos.accounts.update(acc.id, {
      group_type: 'credit_card',
      is_liability: 0,
    });
    expect(explicitOverride?.is_liability).toBe(0);
  });

  it('Schema v4 partial unique indexes allow reusing names/symbols of soft-deleted categories, accounts, and holdings', () => {
    const cat = repos.categories.create({
      primary_name: 'custom',
      secondary_name: 'coffee',
      type: 'expense',
    });
    expect(repos.categories.softDelete(cat.id)).toBe(true);
    const cat2 = repos.categories.create({
      primary_name: 'custom',
      secondary_name: 'coffee',
      type: 'expense',
    });
    expect(cat2.id).not.toBe(cat.id);
    // Active duplicate still throws
    expect(() =>
      repos.categories.create({ primary_name: 'custom', secondary_name: 'coffee', type: 'expense' }),
    ).toThrow();

    const acc = repos.accounts.create({ name: 'Main Wallet', group_type: 'cash_on_hand' });
    expect(repos.accounts.softDelete(acc.id)).toBe(true);
    const acc2 = repos.accounts.create({ name: 'Main Wallet', group_type: 'cash_on_hand' });
    expect(acc2.id).not.toBe(acc.id);

    const hold = repos.holdings.create({ symbol: 'VWCE', name: 'Vanguard' });
    expect(repos.holdings.softDelete(hold.id)).toBe(true);
    const hold2 = repos.holdings.create({ symbol: 'VWCE', name: 'Vanguard New' });
    expect(hold2.id).not.toBe(hold.id);
  });

  it('skips flush() on read-only repo calls, fires onMutate on reorder, and resets initPromise on failure', async () => {
    const { isMutatingRepoMethod } = await import('../../src/db/rpcTypes');
    expect(isMutatingRepoMethod('categoryBudgets', 'reorder')).toBe(true);
    expect(isMutatingRepoMethod('transactions', 'list')).toBe(false);

    const flushSpy = vi.spyOn(engine, 'flush');
    const client = createDirectDbClient(engine);
    await client.init();
    flushSpy.mockClear();

    await client.transactions.list();
    await client.accounts.list();
    expect(flushSpy).not.toHaveBeenCalled();

    const mutated: Array<readonly string[]> = [];
    const unsub = client.onMutate((tables) => mutated.push(tables));
    const b1 = await client.categoryBudgets.upsert({ primary_category: 'food', is_watchlisted: 1 });
    await client.categoryBudgets.reorder([b1.id]);
    expect(flushSpy).toHaveBeenCalled();
    expect(mutated).toContainEqual(['category_budgets']);
    unsub();

    // Verify initPromise resets on failure so retry succeeds
    const failEngine = new SqliteEngine({ storageMode: 'memory' });
    const initSpy = vi.spyOn(failEngine, 'init').mockRejectedValueOnce(new Error('OPFS lock'));
    const retryClient = createDirectDbClient(failEngine);
    await expect(retryClient.init()).rejects.toThrow('OPFS lock');
    initSpy.mockRestore();
    await expect(retryClient.init()).resolves.toBe('memory');
    await retryClient.close();
  });

  it('seeds default categories and financial_settings with updated_at_ms = 0 and preserves v5+ PRAGMA user_version', async () => {
    const cats = repos.categories.list();
    expect(cats.length).toBe(44);
    expect(cats.every((c) => c.updated_at_ms === 0)).toBe(true);

    const settingRows = engine.query<{ key: string; updated_at_ms: number }>(
      `SELECT key, updated_at_ms FROM financial_settings`,
    );
    expect(settingRows.length).toBeGreaterThan(0);
    expect(settingRows.every((r) => r.updated_at_ms === 0)).toBe(true);

    // Create a v5 database and verify importDatabaseBytes does NOT downgrade user_version to 4
    const v5Engine = new SqliteEngine({ storageMode: 'memory' });
    await v5Engine.init();
    v5Engine.getRawDb().exec('PRAGMA user_version = 5;');
    const v5Bytes = await v5Engine.exportDatabaseBytes();
    await v5Engine.close();

    await engine.importDatabaseBytes(v5Bytes);
    expect(engine.getRawDb().selectValue('PRAGMA user_version;')).toBe(5);
  });

  it('recovers corrupted IDB live image from valora.db.bak or throws DatabaseIntegrityError without silent wipe, and captures .v3.bak', async () => {
    // Minimal mock IndexedDB storing key-value entries in a Map
    const stores = new Map<string, Map<string, unknown>>();
    const getStoreMap = (dbName: string, storeName: string) => {
      const k = `${dbName}:${storeName}`;
      let m = stores.get(k);
      if (!m) {
        m = new Map();
        stores.set(k, m);
      }
      return m;
    };
    const mockIndexedDB = {
      open: (dbName: string) => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          const storeNames = new Set<string>(['db_images']);
          const db = {
            objectStoreNames: { contains: (n: string) => storeNames.has(n) },
            createObjectStore: (n: string) => {
              storeNames.add(n);
              return {};
            },
            transaction: (storeName: string) => {
              const map = getStoreMap(dbName, storeName);
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = map.get(key);
                      (getReq.onsuccess as (() => void) | undefined)?.();
                    });
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    map.set(key, val);
                    queueMicrotask(() => {
                      (tx.oncomplete as (() => void) | undefined)?.();
                    });
                  },
                }),
              };
              return tx;
            },
            close: () => {},
          };
          req.result = db;
          (req.onupgradeneeded as (() => void) | undefined)?.();
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    };
    vi.stubGlobal('indexedDB', mockIndexedDB);

    // Build a valid DB with a transaction
    repos.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -55,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Persisted before crash',
    });
    const validBytes = await engine.exportDatabaseBytes();

    // Case 1: Live IDB image is corrupt, backup is valid -> recovers cleanly from valora.db.bak
    const dbName1 = 'test-idb-recover';
    const map1 = getStoreMap(dbName1, 'db_images');
    map1.set('valora.db', new Uint8Array([0, 1, 2, 3, 4])); // corrupt live
    map1.set('valora.db.bak', validBytes); // valid backup

    const recoveredEngine = new SqliteEngine({ storageMode: 'idb', idbName: dbName1 });
    await recoveredEngine.init();
    const recoveredRepos = createRepositories(recoveredEngine);
    expect(recoveredRepos.transactions.list().map((t) => t.notes)).toContain('Persisted before crash');
    await recoveredEngine.close();

    // Case 2: Both live and backup are corrupt/missing -> throws DatabaseIntegrityError (never wipes silently)
    const dbName2 = 'test-idb-corrupt';
    const map2 = getStoreMap(dbName2, 'db_images');
    map2.set('valora.db', new Uint8Array([9, 9, 9, 9]));

    const corruptEngine = new SqliteEngine({ storageMode: 'idb', idbName: dbName2 });
    await expect(corruptEngine.init()).rejects.toThrow(DatabaseIntegrityError);

    // Case 3: Migrating v3 -> v4 captures valora.db.v3.bak in IDB
    const v3Engine = new SqliteEngine({ storageMode: 'memory' });
    await v3Engine.init();
    v3Engine.getRawDb().exec('DROP INDEX IF EXISTS idx_categories_unique_active; PRAGMA user_version = 3;');
    const v3Bytes = await v3Engine.exportDatabaseBytes();
    await v3Engine.close();

    const dbName3 = 'test-idb-v3-bak';
    const map3 = getStoreMap(dbName3, 'db_images');
    map3.set('valora.db', v3Bytes);
    const migratedEngine = new SqliteEngine({ storageMode: 'idb', idbName: dbName3 });
    await migratedEngine.init();
    expect(migratedEngine.getRawDb().selectValue('PRAGMA user_version;')).toBe(4);
    expect(map3.get('valora.db.v3.bak')).toBeInstanceOf(Uint8Array);
    await migratedEngine.close();
  });

  it('flushes syncMeta writes without emitting onMutate and returns [] from extractTablesFromSql for _sync_meta-only SQL', async () => {
    const { shouldFlushRepoMethod, shouldEmitMutationEvent } = await import('../../src/db/rpcTypes');
    const { extractTablesFromSql } = await import('../../src/db/dbClient');

    expect(shouldFlushRepoMethod('syncMeta', 'set')).toBe(true);
    expect(shouldFlushRepoMethod('syncMeta', 'setLocalDirty')).toBe(true);
    expect(shouldFlushRepoMethod('syncMeta', 'get')).toBe(false);
    expect(shouldEmitMutationEvent('syncMeta', 'set')).toBe(false);
    expect(shouldEmitMutationEvent('syncMeta', 'setLocalDirty')).toBe(false);

    expect(extractTablesFromSql([`UPDATE _sync_meta SET value = '1' WHERE key = 'local_dirty'`])).toEqual([]);
    expect(
      extractTablesFromSql([
        `INSERT INTO _sync_meta (key, value) VALUES ('k', 'v')`,
        `UPDATE transactions SET notes = 'x'`,
      ]),
    ).toEqual(['transactions']);

    const flushSpy = vi.spyOn(engine, 'flush');
    const client = createDirectDbClient(engine);
    await client.init();
    flushSpy.mockClear();

    const mutated: Array<readonly string[]> = [];
    const unsub = client.onMutate((t) => mutated.push(t));

    await client.syncMeta.set('last_synced_drive_file_name', 'valora.db');
    await client.syncMeta.setLocalDirty(true);
    expect(flushSpy).toHaveBeenCalledTimes(2);
    expect(mutated).toHaveLength(0);

    await client.execute(`UPDATE _sync_meta SET value = '0' WHERE key = 'local_dirty'`);
    expect(mutated).toHaveLength(0);

    unsub();
  });

  it('handles legacy UUID snapshot/budget rows, finite number guards, LIKE wildcard escaping, and category rename cascade', () => {
    // 1. Legacy UUID rows in account_snapshots & holding_snapshots
    const acc = repos.accounts.create({ name: 'Legacy Acc', group_type: 'cash_liquidity' });
    const hold = repos.holdings.create({ symbol: 'LGCY', name: 'Legacy Hold' });
    repos.snapshots.upsertMonthly({ year_month: '2026-05' });

    engine.execute(
      `INSERT INTO account_snapshots (id, year_month, account_id, balance, updated_at_ms, deleted_at_ms)
       VALUES ('legacy-uuid-acc-snap', '2026-05', ?, 1000, 1000, NULL)`,
      [acc.id],
    );
    engine.execute(
      `INSERT INTO holding_snapshots (id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms)
       VALUES ('legacy-uuid-hold-snap', '2026-05', ?, 5, 100, 1000, NULL)`,
      [hold.id],
    );

    const updatedAccSnap = repos.snapshots.upsertAccountSnapshot('2026-05', acc.id, 1500);
    expect(updatedAccSnap).not.toBeNull();
    expect(updatedAccSnap.id).toBe('legacy-uuid-acc-snap');
    expect(updatedAccSnap.balance).toBe(1500);
    expect(repos.snapshots.softDeleteAccountSnapshot('2026-05', acc.id)).toBe(true);
    expect(repos.snapshots.listAccountSnapshots('2026-05')).toHaveLength(0);

    const updatedHoldSnap = repos.snapshots.upsertHoldingSnapshot('2026-05', hold.id, 8, 120);
    expect(updatedHoldSnap).not.toBeNull();
    expect(updatedHoldSnap.id).toBe('legacy-uuid-hold-snap');
    expect(updatedHoldSnap.shares).toBe(8);
    expect(repos.snapshots.softDeleteHoldingSnapshot('2026-05', hold.id)).toBe(true);
    expect(repos.snapshots.listHoldingSnapshots('2026-05')).toHaveLength(0);

    // 2. CategoryBudgetsRepo.upsert handles legacy UUID row matching primary_category
    engine.execute(
      `INSERT INTO category_budgets (id, primary_category, is_watchlisted, monthly_budget, sort_order, updated_at_ms, deleted_at_ms)
       VALUES ('legacy-budget-uuid', 'Dining Out', 1, 200, 3, 1000, NULL)`,
    );
    const upsertedBudget = repos.categoryBudgets.upsert({
      primary_category: 'Dining Out',
      is_watchlisted: 1,
      monthly_budget: 350,
    });
    expect(upsertedBudget.id).toBe('legacy-budget-uuid');
    expect(upsertedBudget.monthly_budget).toBe(350);
    expect(upsertedBudget.sort_order).toBe(3);

    // 3. Number.isFinite guards
    expect(() =>
      repos.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: Number.NaN,
        primary_category: 'food',
      }),
    ).toThrow(/finite/i);
    const validTx = repos.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -10,
      primary_category: 'food',
      notes: '100% organic_tea \\ herbal',
    });
    expect(() => repos.transactions.update(validTx.id, { amount: Number.POSITIVE_INFINITY })).toThrow(
      /finite/i,
    );
    expect(() => repos.snapshots.upsertAccountSnapshot('2026-05', acc.id, Number.NaN)).toThrow(/finite/i);
    expect(() => repos.snapshots.upsertHoldingSnapshot('2026-05', hold.id, Number.POSITIVE_INFINITY, 10)).toThrow(
      /finite/i,
    );
    expect(() => repos.snapshots.upsertHoldingSnapshot('2026-05', hold.id, 10, Number.NaN)).toThrow(/finite/i);

    // 4. LIKE wildcard escaping (% _ \)
    repos.transactions.create({
      date: '2026-12-02',
      type: 'withdrawal',
      amount: -12,
      primary_category: 'food',
      notes: 'Regular coffee shop',
    });
    expect(repos.transactions.list({ search: '100%' })).toHaveLength(1);
    expect(repos.transactions.list({ search: 'organic_tea' })).toHaveLength(1);
    expect(repos.transactions.list({ search: '\\' })).toHaveLength(1);
    expect(repos.transactions.list({ search: '%' })).toHaveLength(1);

    // 5. CategoriesRepo.update cascades renamed primary_name / secondary_name to transactions
    const cat = repos.categories.create({
      primary_name: 'OldPrimary',
      secondary_name: 'OldSecondary',
      type: 'expense',
    });
    const linkedTx = repos.transactions.create({
      date: '2026-12-03',
      type: 'withdrawal',
      amount: -25,
      category_id: cat.id,
      primary_category: 'OldPrimary',
      secondary_category: 'OldSecondary',
      notes: 'Linked tx',
    });
    repos.categories.update(cat.id, {
      primary_name: 'NewPrimary',
      secondary_name: 'NewSecondary',
    });
    const reloadedTx = repos.transactions.getById(linkedTx.id)!;
    expect(reloadedTx.primary_category).toBe('NewPrimary');
    expect(reloadedTx.secondary_category).toBe('NewSecondary');
  });

  it('creates fresh blank databases with 4 KB page_size, lean indexes, and <= 180 KB footprint', async () => {
    const stats = engine.getDatabaseStats();
    const bytes = await engine.exportDatabaseBytes();

    expect(stats.pageSize).toBe(TARGET_SQLITE_PAGE_SIZE);
    expect(stats.freelistCount).toBe(0);
    expect(bytes.byteLength).toBe(stats.dbSizeBytes);
    expect(bytes.byteLength).toBeLessThanOrEqual(180 * 1024);

    const indexNames = engine
      .query<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'index'`)
      .map((r) => r.name);

    for (const redundant of REDUNDANT_LEGACY_INDEXES) {
      expect(indexNames).not.toContain(redundant);
    }
    // Actively used indexes remain intact
    expect(indexNames).toContain('idx_tx_active_date_created');
    expect(indexNames).toContain('idx_tx_parent');
    expect(indexNames).toContain('idx_tx_refund');
    expect(indexNames).toContain('idx_tx_cat_id');
    expect(indexNames).toContain('idx_tx_type_date');
    expect(indexNames).toContain('idx_hold_trades_holding_date');
    expect(indexNames).toContain('idx_hold_trades_date_created');
  });

  it('prunes legacy redundant indexes on import and losslessly converts legacy 8 KB DBs to 4 KB on compact', async () => {
    // Build a realistic legacy 8 KB database with all 10 redundant indexes + user data
    const sqlite3 = await sqlite3InitModule();
    const legacyDb = new sqlite3.oo1.DB(':memory:', 'c');
    let legacyBytes: Uint8Array;
    try {
      legacyDb.exec('PRAGMA page_size = 8192;');
      legacyDb.exec(SCHEMA_DDL);
      legacyDb.exec(`
        PRAGMA user_version = 4;
        CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date) WHERE deleted_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS idx_tx_cat_date ON transactions(primary_category, date) WHERE deleted_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS idx_tx_deleted_date_created ON transactions(deleted_at_ms, date DESC, created_at_ms DESC);
        CREATE INDEX IF NOT EXISTS idx_tx_primary_secondary_date ON transactions(primary_category, secondary_category, date DESC) WHERE deleted_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS idx_tx_updated ON transactions(updated_at_ms);
        CREATE INDEX IF NOT EXISTS idx_monthly_snap_ym ON monthly_snapshots(year_month) WHERE deleted_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS idx_acc_snap_ym ON account_snapshots(year_month) WHERE deleted_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS idx_acc_snap_acc_ym ON account_snapshots(account_id, year_month) WHERE deleted_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS idx_hold_snap_ym ON holding_snapshots(year_month) WHERE deleted_at_ms IS NULL;
        CREATE INDEX IF NOT EXISTS idx_hold_snap_hold_ym ON holding_snapshots(holding_id, year_month) WHERE deleted_at_ms IS NULL;
        INSERT INTO _sync_meta (key, value) VALUES ('db_instance_id', 'legacy-inst-1');
        INSERT INTO accounts (id, name, group_type, is_liability, country_code, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
          VALUES ('acc-1', 'Main Checking', 'cash_liquidity', 0, 'ES', 'EUR', '{}', 1, 0, 1700000000000, NULL);
        INSERT INTO transactions (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
          VALUES ('tx-1', '2026-06-15', 'withdrawal', -42.5, NULL, 'food', 'groceries', 'Supermarket', NULL, NULL, 0, 1700000000000, 1700000000000, NULL);
      `);
      expect(Number(legacyDb.selectValue('PRAGMA page_size;'))).toBe(8192);
      legacyBytes = new Uint8Array(sqlite3.capi.sqlite3_js_db_export(legacyDb));
    } finally {
      legacyDb.close();
    }

    expect(legacyBytes.byteLength).toBeGreaterThanOrEqual(380 * 1024);

    // Import into live engine: redundant indexes are pruned immediately without data loss
    await engine.importDatabaseBytes(legacyBytes);
    const indexesAfterImport = engine
      .query<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'index'`)
      .map((r) => r.name);
    for (const redundant of REDUNDANT_LEGACY_INDEXES) {
      expect(indexesAfterImport).not.toContain(redundant);
    }

    // Optimize & compact converts 8 KB -> 4 KB losslessly
    const compactedStats = await engine.optimizeAndCompact({ vacuum: true });
    expect(compactedStats.pageSize).toBe(TARGET_SQLITE_PAGE_SIZE);
    expect(compactedStats.freelistCount).toBe(0);
    expect(compactedStats.dbSizeBytes).toBeLessThan(legacyBytes.byteLength * 0.5);

    // Verify full integrity and 100% row preservation
    expect(engine.getRawDb().selectValue('PRAGMA quick_check;')).toBe('ok');
    expect(Number(engine.getRawDb().selectValue('PRAGMA user_version;'))).toBe(4);
    expect(repos.accounts.list().map((a) => a.name)).toEqual(['Main Checking']);
    const tx = repos.transactions.getById('tx-1');
    expect(tx).not.toBeNull();
    expect(tx?.amount).toBe(-42.5);
    expect(tx?.notes).toBe('Supermarket');
  });
});
