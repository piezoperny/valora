import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDirectDbClient,
  createRepositories,
  DatabaseIntegrityError,
  DEFAULT_CATEGORIES,
  hasSqliteMagicHeader,
  REQUIRED_TABLES,
  SqliteEngine,
  type Repositories,
} from '../../src/db';

describe('WS1: SQLite-WASM Engine, Schema, Repositories & Integrity Layer', () => {
  let engine: SqliteEngine;
  let repos: Repositories;

  beforeEach(async () => {
    engine = new SqliteEngine({ storageMode: 'memory' });
    const backend = await engine.init();
    expect(backend).toBe('memory');
    repos = createRepositories(engine);
  });

  afterEach(async () => {
    await engine.close();
  });

  it('creates all 9 schema tables, pragmas, 44 deterministic categories, and default financial settings', async () => {
    const db = engine.getRawDb();
    expect(db.selectValue('PRAGMA user_version;')).toBe(1);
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

    const incomeCats = categories.filter((c) => c.type === 'income');
    const expenseCats = categories.filter((c) => c.type === 'expense');
    expect(incomeCats).toHaveLength(3);
    expect(incomeCats.map((c) => c.secondary_name).sort()).toEqual([
      'refunds',
      'salary',
      'side projects',
    ]);
    expect(expenseCats).toHaveLength(41);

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

    // Default financial settings
    const settings = repos.settings.getAll();
    expect(settings.currency_symbol).toBe('€');
    expect(settings.fire_monthly_target_allowance).toBe('1400');
    expect(settings.fire_desired_wr).toBe('0.03');
    expect(settings.runway_burn_window_months).toBe('18');

    // Sync meta initialized clean
    expect(repos.syncMeta.get('db_instance_id')).toBeTruthy();
    expect(repos.syncMeta.isLocalDirty()).toBe(false);
  });

  it('supports TransactionsRepo CRUD, soft-delete tombstones, and sets local_dirty = 1', () => {
    const foodCat = repos.categories
      .list()
      .find((c) => c.primary_name === 'food' && c.secondary_name === 'groceries');
    expect(foodCat).toBeDefined();

    const created = repos.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: 42.5, // passed positive, normalized negative for withdrawal
      category_id: foodCat!.id,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Weekly groceries',
    });

    expect(created.amount).toBe(-42.5);
    expect(created.updated_at_ms).toBeGreaterThan(0);
    expect(created.deleted_at_ms).toBeNull();
    expect(repos.syncMeta.isLocalDirty()).toBe(true);

    const deposit = repos.transactions.create({
      date: '2026-12-02',
      type: 'deposit',
      amount: 2500,
      primary_category: 'income',
      secondary_category: 'salary',
      notes: 'December salary',
    });
    expect(deposit.amount).toBe(2500);

    // Filtering
    expect(repos.transactions.list({ yearMonth: '2026-12' })).toHaveLength(2);
    expect(repos.transactions.list({ search: 'grocer' })).toHaveLength(1);
    expect(repos.transactions.list({ type: 'deposit' })).toHaveLength(1);

    // Update
    const updated = repos.transactions.update(created.id, {
      amount: 50,
      notes: 'Updated groceries',
    });
    expect(updated?.amount).toBe(-50);
    expect(updated?.notes).toBe('Updated groceries');
    expect(updated!.updated_at_ms).toBeGreaterThanOrEqual(created.updated_at_ms);

    // Soft delete tombstone
    expect(repos.transactions.softDelete(created.id)).toBe(true);
    expect(repos.transactions.getById(created.id)).toBeNull();
    expect(repos.transactions.list()).toHaveLength(1);

    const withDeleted = repos.transactions.list({ includeDeleted: true });
    expect(withDeleted).toHaveLength(2);
    const tombstone = withDeleted.find((t) => t.id === created.id)!;
    expect(tombstone.deleted_at_ms).not.toBeNull();
  });

  it('automatically recomputes monthly_snapshots totals on account_snapshots & etf_snapshots changes', () => {
    const acc1 = repos.accounts.create({
      name: 'IT - BBVA',
      group_type: 'cash_liquidity',
      country_code: 'IT',
    });
    const acc2 = repos.accounts.create({
      name: 'ES - Trade republic',
      group_type: 'cash_liquidity',
      country_code: 'ES',
    });
    const etf = repos.holdings.create({
      symbol: 'SWRD',
      quote_ticker: 'SWRD.AS',
      exchange_label: 'AMS:SWRD',
      name: 'SPDR MSCI World',
    });

    repos.snapshots.upsertAccountSnapshot('2026-12', acc1.id, 3006.15);
    repos.snapshots.upsertAccountSnapshot('2026-12', acc2.id, 21610.39);

    let snap = repos.snapshots.getMonthly('2026-12')!;
    expect(snap).not.toBeNull();
    expect(snap.total_liquidity).toBeCloseTo(24616.54, 4);
    expect(snap.total_stocks).toBe(0);
    expect(snap.total_net_worth).toBeCloseTo(24616.54, 4);

    repos.snapshots.upsertEtfSnapshot('2026-12', etf.id, 124.737586, 46.92, 5852.687535);
    snap = repos.snapshots.getMonthly('2026-12')!;
    expect(snap.total_stocks).toBeCloseTo(5852.687535, 4);
    expect(snap.total_net_worth).toBeCloseTo(30469.227535, 4);

    // Soft-deleting an account snapshot recomputes totals
    expect(repos.snapshots.softDeleteAccountSnapshot('2026-12', acc1.id)).toBe(true);
    snap = repos.snapshots.getMonthly('2026-12')!;
    expect(snap.total_liquidity).toBeCloseTo(21610.39, 4);
    expect(snap.total_net_worth).toBeCloseTo(27463.077535, 4);
  });

  it('exports standalone SQLite bytes, roundtrips cleanly, and rolls back on corrupt or incomplete DBs', async () => {
    repos.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -19.99,
      primary_category: 'leisure',
      secondary_category: 'subscriptions',
      notes: 'Original before export',
    });
    repos.settings.set('currency_symbol', '$');

    const exported = await engine.exportDatabaseBytes();
    expect(hasSqliteMagicHeader(exported)).toBe(true);

    // Roundtrip into a fresh engine
    const freshEngine = new SqliteEngine({ storageMode: 'memory' });
    await freshEngine.init();
    try {
      await freshEngine.importDatabaseBytes(exported);
      const freshRepos = createRepositories(freshEngine);
      const txs = freshRepos.transactions.list();
      expect(txs).toHaveLength(1);
      expect(txs[0].notes).toBe('Original before export');
      expect(txs[0].amount).toBe(-19.99);
      expect(freshRepos.settings.get('currency_symbol')).toBe('$');
    } finally {
      await freshEngine.close();
    }

    // Mutate live DB, then attempt to import corrupt bytes -> must throw and preserve live state
    repos.transactions.create({
      date: '2026-12-05',
      type: 'deposit',
      amount: 100,
      primary_category: 'income',
      secondary_category: 'refunds',
      notes: 'Keep me safe',
    });

    // 1. Invalid magic header
    await expect(engine.importDatabaseBytes(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(
      DatabaseIntegrityError,
    );
    expect(repos.transactions.list()).toHaveLength(2);
    expect(engine.getLastBackupBytes()).not.toBeNull();

    // 2. Corrupt SQLite body (valid header, garbage payload)
    const corruptBytes = new Uint8Array(exported);
    corruptBytes.fill(0xff, 100, 512);
    await expect(engine.importDatabaseBytes(corruptBytes)).rejects.toThrow();
    expect(repos.transactions.list()).toHaveLength(2);

    // 3. Valid SQLite DB missing required Valora tables
    const sqlite3 = await sqlite3InitModule();
    const incompleteDb = new sqlite3.oo1.DB(':memory:', 'ct');
    let incompleteBytes: Uint8Array;
    try {
      incompleteDb.exec('CREATE TABLE dummy (id INTEGER PRIMARY KEY);');
      incompleteBytes = new Uint8Array(sqlite3.capi.sqlite3_js_db_export(incompleteDb));
    } finally {
      incompleteDb.close();
    }
    await expect(engine.importDatabaseBytes(incompleteBytes)).rejects.toThrow(
      DatabaseIntegrityError,
    );
    expect(repos.transactions.list()).toHaveLength(2);
    expect(repos.transactions.list().some((t) => t.notes === 'Keep me safe')).toBe(true);
  });

  it('supports ATTACH remote DB and ValoraDbClient async repository RPC', async () => {
    const remoteEngine = new SqliteEngine({ storageMode: 'memory' });
    await remoteEngine.init();
    let remoteBytes: Uint8Array;
    try {
      const remoteRepos = createRepositories(remoteEngine);
      remoteRepos.transactions.create({
        date: '2026-12-10',
        type: 'withdrawal',
        amount: -8.5,
        primary_category: 'dining out',
        secondary_category: 'dining out',
        notes: 'Remote coffee',
      });
      remoteBytes = await remoteEngine.exportDatabaseBytes();
    } finally {
      await remoteEngine.close();
    }

    const remoteNotes = await engine.withAttachedRemoteDb(remoteBytes, 'remote', (db) => {
      const rows: string[] = [];
      db.exec({
        sql: `SELECT notes FROM "remote"."transactions" WHERE deleted_at_ms IS NULL`,
        rowMode: 'array',
        callback: (row) => {
          rows.push(String((row as unknown[])[0]));
        },
      });
      return rows;
    });
    expect(remoteNotes).toEqual(['Remote coffee']);

    // Verify ValoraDbClient direct wrapper
    const client = createDirectDbClient();
    await client.init();
    try {
      const cats = await client.categories.list();
      expect(cats).toHaveLength(44);
      const tx = await client.transactions.create({
        date: '2026-12-11',
        type: 'withdrawal',
        amount: 15,
        primary_category: 'transport',
        secondary_category: 'fuel',
      });
      expect(tx.amount).toBe(-15);
      const tables = await client.readRemoteTables(remoteBytes, ['transactions']);
      expect(tables.transactions).toHaveLength(1);
    } finally {
      await client.close();
    }
  });
});
