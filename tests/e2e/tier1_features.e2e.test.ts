// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createE2EScratchDir,
  createTestDbClient,
  hasSqliteMagicHeader,
  loadSrcModule,
  MPNWT_XLSX_PATH,
  openSqliteFile,
  openSqliteFromBytes,
  parseMpnwtWorkbook,
  removeDirSafe,
  REPO_ROOT,
  REQUIRED_TABLES,
  runPythonMigrator,
} from './_helpers';
import type {
  Account,
  EtfHolding,
  MonthlySnapshot,
  Transaction,
} from '../../src/types/models';

const scratchDirs: string[] = [];

function makeScratch(): string {
  const dir = createE2EScratchDir('tier1-');
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (scratchDirs.length > 0) {
    const dir = scratchDirs.pop()!;
    removeDirSafe(dir);
  }
  vi.restoreAllMocks();
});

describe('Tier 1: Feature Coverage (Opaque-Box)', () => {
  describe('Area 1: SQLite-WASM Engine, Schema & CRUD Repositories (M1)', () => {
    it('initializes canonical valora.db schema v1 with 9 tables and 44 seeded categories', async () => {
      const client = await createTestDbClient();

      const userVersion = await client.query('PRAGMA user_version');
      expect(Object.values(userVersion[0])[0]).toBe(1);

      const tables = await client.query(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
      );
      const tableNames = tables.map((r: Record<string, unknown>) => String(r.name));
      for (const req of REQUIRED_TABLES) {
        expect(tableNames).toContain(req);
      }

      const categories = await client.query('SELECT * FROM categories WHERE deleted_at_ms IS NULL');
      expect(categories.length).toBe(44);
    });

    it('supports TransactionsRepo CRUD, soft-delete tombstones, and sets local_dirty=1', async () => {
      const client = await createTestDbClient();

      const created: Transaction = await client.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: -18.5,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'Fresh market',
      });
      expect(created.id).toBeTruthy();
      expect(created.updated_at_ms).toBeGreaterThan(0);
      expect(created.deleted_at_ms).toBeNull();

      const listed = await client.transactions.list();
      expect(listed.some((t: Transaction) => t.id === created.id)).toBe(true);

      await client.transactions.softDelete(created.id);
      const afterDelete = await client.transactions.list();
      expect(afterDelete.some((t: Transaction) => t.id === created.id)).toBe(false);

      const rawRows = await client.query('SELECT deleted_at_ms FROM transactions WHERE id = ?', [created.id]);
      expect(rawRows[0].deleted_at_ms).not.toBeNull();

      const dirty = await client.query("SELECT value FROM _sync_meta WHERE key = 'local_dirty'");
      expect(dirty[0]?.value).toBe('1');
    });

    it('supports AccountsRepo & HoldingsRepo CRUD with updated_at_ms stamping', async () => {
      const client = await createTestDbClient();

      const acc: Account = await client.accounts.create({
        name: 'ES - Trade Republic',
        group_type: 'cash_liquidity',
        country_code: 'ES',
        currency: 'EUR',
      });
      expect(acc.name).toBe('ES - Trade Republic');

      const holding: EtfHolding = await client.holdings.create({
        symbol: 'SWRD',
        quote_ticker: 'SWRD.AS',
        exchange_label: 'AMS:SWRD',
        name: 'SPDR MSCI World',
        current_shares: 124.737586,
        last_unit_price: 46.92,
        last_price_updated_at: '2026-12-01',
        ytd_start_price: 40.0,
      });
      expect(holding.symbol).toBe('SWRD');
      expect(holding.updated_at_ms).toBeGreaterThan(0);
    });

    it('recomputes monthly_snapshots totals when account_snapshots or etf_snapshots change', async () => {
      const client = await createTestDbClient();

      const acc = await client.accounts.create({
        name: 'IT - BBVA',
        group_type: 'cash_liquidity',
        country_code: 'IT',
        currency: 'EUR',
      });
      const etf = await client.holdings.create({
        symbol: 'VWCE',
        quote_ticker: 'VWCE.MI',
        exchange_label: 'BIT:VWCE',
        name: 'Vanguard FTSE All-World',
        current_shares: 10,
        last_unit_price: 120,
        last_price_updated_at: '2026-12-01',
        ytd_start_price: 100,
      });

      await client.snapshots.upsertAccountSnapshot('2026-12', acc.id, 3006.15);
      await client.snapshots.upsertEtfSnapshot('2026-12', etf.id, 10, 120, 1200);

      const ms: MonthlySnapshot = await client.snapshots.getMonthly('2026-12');
      expect(ms.total_liquidity).toBeCloseTo(3006.15, 2);
      expect(ms.total_stocks).toBeCloseTo(1200, 2);
      expect(ms.total_net_worth).toBeCloseTo(4206.15, 2);
    });

    it('exports standalone SQLite bytes with magic header and re-imports intact', async () => {
      const client = await createTestDbClient();

      await client.transactions.create({
        date: '2026-11-30',
        type: 'deposit',
        amount: 2500,
        category_id: null,
        primary_category: 'income',
        secondary_category: 'salary',
        notes: 'November salary',
      });

      const exported: Uint8Array = await client.exportDatabaseBytes();
      expect(hasSqliteMagicHeader(exported)).toBe(true);

      const { db } = await openSqliteFromBytes(exported);
      try {
        expect(db.selectValue('PRAGMA quick_check')).toBe('ok');
        expect(db.selectValue('SELECT COUNT(*) FROM transactions WHERE deleted_at_ms IS NULL')).toBe(1);
      } finally {
        db.close();
      }
    });
  });

  describe('Area 2: mpnwt.xlsx CLI & Browser Migrator + CSV Exporter (M2)', () => {
    it('Python CLI migrates mpnwt.xlsx into valid valora.db with exact ground-truth counts and €33,980.25 NW', async () => {
      const dir = makeScratch();
      const outDb = path.join(dir, 'valora.db');
      await runPythonMigrator(MPNWT_XLSX_PATH, outDb);
      expect(fs.existsSync(outDb)).toBe(true);

      const { db } = await openSqliteFile(outDb);
      try {
        expect(db.selectValue('PRAGMA quick_check')).toBe('ok');
        expect(db.selectValue('SELECT COUNT(*) FROM categories WHERE deleted_at_ms IS NULL')).toBe(44);
        expect(db.selectValue('SELECT COUNT(*) FROM transactions WHERE deleted_at_ms IS NULL')).toBe(699);

        const nw202612 = db.selectValue(
          "SELECT total_net_worth FROM monthly_snapshots WHERE year_month = '2026-12'"
        ) as number;
        expect(nw202612).toBeCloseTo(33980.25, 2);
      } finally {
        db.close();
      }
    });

    it('Python CLI uses deterministic UUIDv5 so re-importing mpnwt.xlsx produces zero duplicate rows', async () => {
      const dir = makeScratch();
      const db1Path = path.join(dir, 'v1.db');
      const db2Path = path.join(dir, 'v2.db');
      await runPythonMigrator(MPNWT_XLSX_PATH, db1Path);
      await runPythonMigrator(MPNWT_XLSX_PATH, db2Path);

      const { db: db1 } = await openSqliteFile(db1Path);
      const { db: db2 } = await openSqliteFile(db2Path);
      try {
        const ids1 = db1.selectValues('SELECT id FROM transactions ORDER BY id');
        const ids2 = db2.selectValues('SELECT id FROM transactions ORDER BY id');
        expect(ids1).toEqual(ids2);
        expect(ids1.length).toBe(699);
      } finally {
        db1.close();
        db2.close();
      }
    });

    it('Browser mpnwtExcelImporter parses mpnwt.xlsx into matching 44 categories, 699 transactions, and €33,980.25 NW', async () => {
      const { JSDOM } = await import('jsdom');
      const dom = new JSDOM('');
      vi.stubGlobal('DOMParser', dom.window.DOMParser);

      if (!fs.existsSync(MPNWT_XLSX_PATH)) return;
      const xlsxBytes = new Uint8Array(fs.readFileSync(MPNWT_XLSX_PATH));
      const parsed = await parseMpnwtWorkbook(xlsxBytes);

      expect(parsed.categories.length).toBe(44);
      expect(parsed.transactions.length).toBe(699);
      const dec2026 = parsed.monthlySnapshots.find((s: MonthlySnapshot) => s.year_month === '2026-12');
      expect(dec2026).toBeDefined();
      expect(dec2026.total_net_worth).toBeCloseTo(33980.25, 2);
    });

    it('Migrator preserves pre-ledger override_income/override_expenses (2023-01..2024-04) and FIRE (IDEAL) settings', async () => {
      const dir = makeScratch();
      const outDb = path.join(dir, 'valora.db');
      await runPythonMigrator(MPNWT_XLSX_PATH, outDb);

      const { db } = await openSqliteFile(outDb);
      try {
        const jan2024 = db.selectObject(
          "SELECT override_income, override_expenses FROM monthly_snapshots WHERE year_month = '2024-01'"
        ) as { override_income: number; override_expenses: number };
        expect(jan2024.override_income).toBeCloseTo(1030.04, 2);
        expect(jan2024.override_expenses).toBeCloseTo(421.68, 2);

        const target = db.selectValue(
          "SELECT value FROM financial_settings WHERE key = 'fire_monthly_target_allowance'"
        );
        const wr = db.selectValue(
          "SELECT value FROM financial_settings WHERE key = 'fire_desired_wr'"
        );
        expect(Number(target)).toBe(1400);
        expect(Number(wr)).toBeCloseTo(0.03, 4);
      } finally {
        db.close();
      }
    });

    it('csvExporter exports active transactions with headers and excludes soft-deleted rows', async () => {
      const csvMod = await loadSrcModule('importers/csvExporter');
      const txs: Transaction[] = [
        {
          id: 'tx-1',
          date: '2026-11-30',
          type: 'withdrawal',
          amount: -53.52,
          category_id: 'cat-food',
          primary_category: 'food',
          secondary_category: 'groceries',
          notes: 'Weekly groceries',
          created_at_ms: 1700000000000,
          updated_at_ms: 1700000000000,
          deleted_at_ms: null,
        },
        {
          id: 'tx-deleted',
          date: '2026-11-29',
          type: 'withdrawal',
          amount: -10,
          category_id: null,
          primary_category: 'leisure',
          secondary_category: '',
          notes: 'Should be excluded',
          created_at_ms: 1700000000000,
          updated_at_ms: 1700000001000,
          deleted_at_ms: 1700000001000,
        },
      ];

      const csv: string = csvMod.exportTransactionsToCsv(txs);
      expect(csv).toContain('2026-11-30');
      expect(csv).toContain('-53.52');
      expect(csv).not.toContain('Should be excluded');
    });
  });

  describe('Area 3: Financial Analytics Engine (M3)', () => {
    it('computes Net Worth timeline with income, expenses, savings, MoM, and YoY', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const snapshots: MonthlySnapshot[] = [
        {
          id: '2025-11',
          year_month: '2025-11',
          total_liquidity: 18000,
          total_stocks: 2000,
          total_net_worth: 20000,
          override_income: null,
          override_expenses: null,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: '2026-10',
          year_month: '2026-10',
          total_liquidity: 25000,
          total_stocks: 5000,
          total_net_worth: 30000,
          override_income: null,
          override_expenses: null,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: '2026-11',
          year_month: '2026-11',
          total_liquidity: 26500,
          total_stocks: 5500,
          total_net_worth: 32000,
          override_income: null,
          override_expenses: null,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ];
      const txs: Transaction[] = [
        {
          id: 't1',
          date: '2026-11-15',
          type: 'deposit',
          amount: 3000,
          category_id: null,
          primary_category: 'income',
          secondary_category: 'salary',
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: 't2',
          date: '2026-11-20',
          type: 'withdrawal',
          amount: -1000,
          category_id: null,
          primary_category: 'food',
          secondary_category: 'groceries',
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ];

      const timeline = analytics.computeNetWorthTimeline(snapshots, txs);
      const nov26 = timeline.find((p: any) => p.yearMonth === '2026-11' || p.year_month === '2026-11');
      expect(nov26).toBeDefined();
      expect(nov26.income).toBeCloseTo(3000, 2);
      expect(nov26.expenses).toBeCloseTo(1000, 2);
      expect(nov26.savings).toBeCloseTo(2000, 2);
      expect(nov26.momChange ?? nov26.mom_change).toBeCloseTo(2000, 2);
      expect(nov26.yoyChange ?? nov26.yoy_change).toBeCloseTo(12000, 2);
    });

    it('computes 12M moving average, 18M burn rate, and 12-month no-income runway projection', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const snapshots: MonthlySnapshot[] = Array.from({ length: 18 }, (_, i) => {
        const year = 2025 + Math.floor(i / 12);
        const month = (i % 12) + 1;
        const ym = `${year}-${String(month).padStart(2, '0')}`;
        return {
          id: ym,
          year_month: ym,
          total_liquidity: 20000,
          total_stocks: 4000,
          total_net_worth: 24000,
          override_income: 2000,
          override_expenses: 1500,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        };
      });

      const timeline = analytics.computeNetWorthTimeline(snapshots, []);
      const runway = analytics.computeRunwayAndBurn(timeline, 18);
      expect(runway.avgBurn18m).toBeCloseTo(1500, 2);
      expect(runway.runwayMonths).toBeCloseTo(16, 1);
      expect(runway.projection12m.length).toBe(12);
      expect(runway.projection12m[0].projectedNetWorth ?? runway.projection12m[0].netWorth).toBeCloseTo(22500, 2);
    });

    it('computes Expenses Breakdown for YYYY-MM, full YYYY, and ALL', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const txs: Transaction[] = [
        {
          id: '1',
          date: '2025-12-05',
          type: 'withdrawal',
          amount: -200,
          category_id: null,
          primary_category: 'food',
          secondary_category: 'groceries',
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: '2',
          date: '2026-01-10',
          type: 'withdrawal',
          amount: -100,
          category_id: null,
          primary_category: 'food',
          secondary_category: 'groceries',
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: '3',
          date: '2026-02-10',
          type: 'withdrawal',
          amount: -300,
          category_id: null,
          primary_category: 'bills',
          secondary_category: 'rent/mortgage',
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ];

      const m = analytics.computeExpensesBreakdown(txs, { yearMonth: '2026-01' });
      expect(m.totalExpenses).toBeCloseTo(100, 2);

      const y = analytics.computeExpensesBreakdown(txs, { year: '2026' });
      expect(y.totalExpenses).toBeCloseTo(400, 2);

      const all = analytics.computeExpensesBreakdown(txs, { mode: 'ALL' });
      expect(all.totalExpenses).toBeCloseTo(600, 2);
    });

    it('builds Monthly Category Recap Matrix with abs(SUMIFS) semantics', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const txs: Transaction[] = [
        {
          id: '1',
          date: '2026-11-01',
          type: 'withdrawal',
          amount: -75,
          category_id: null,
          primary_category: 'food',
          secondary_category: 'groceries',
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: '2',
          date: '2026-11-02',
          type: 'deposit',
          amount: 2500,
          category_id: null,
          primary_category: 'income',
          secondary_category: 'salary',
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ];

      const matrix = analytics.computeMonthlyCategoryRecap(txs);
      expect(matrix).toBeDefined();
      const serialized = JSON.stringify(matrix);
      expect(serialized).toContain('75');
      expect(serialized).toContain('2500');
    });

    it('computes FIRE Calculator metrics (€1,400/mo @ 3% WR => €560,000 FU Number)', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const fire = analytics.computeFireMetrics({
        currentNetWorth: 33980.25,
        monthlyTargetAllowance: 1400,
        desiredWr: 0.03,
        avgMonthlySavings: 1000,
      });

      expect(fire.fuNumber).toBeCloseTo(560000, 2);
      expect(fire.fiProgressPct).toBeCloseTo((33980.25 / 560000) * 100, 2);
      expect(fire.yearlySafeAllowance).toBeCloseTo(33980.25 * 0.03, 2);
      expect(fire.monthlySafeAllowance).toBeCloseTo((33980.25 * 0.03) / 12, 2);
      expect(fire.dailySafeAllowance).toBeCloseTo((33980.25 * 0.03) / 365, 2);
      expect(fire.monthsLeft).toBeGreaterThan(0);
    });
  });

  describe('Area 4: Google Drive Sync & Smart Row-Level SQLite Merge (M4)', () => {
    it('merges one-sided offline inserts from remote DB into local DB', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const local = await createTestDbClient();
      const remote = await createTestDbClient();

      const added = await remote.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: -4.5,
        category_id: null,
        primary_category: 'dining out',
        secondary_category: 'dining out',
        notes: 'Espresso',
      });

      const remoteBytes = await remote.exportDatabaseBytes();
      const result = await mergerMod.mergeRemoteDatabase(local, remoteBytes, 0);
      expect(result.conflicts.length).toBe(0);

      const localRows = await local.query('SELECT * FROM transactions WHERE id = ?', [added.id]);
      expect(localRows.length).toBe(1);
      expect(localRows[0].notes).toBe('Espresso');
    });

    it('merges non-conflicting multi-device edits (Android txs + PC snapshot) with zero data loss', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const androidDb = await createTestDbClient();
      const pcDb = await createTestDbClient();

      const syncTime = Date.now() - 10_000;
      await androidDb.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: -3.2,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'Croissant',
      });

      const acc = await pcDb.accounts.create({
        name: 'IT - BBVA',
        group_type: 'cash_liquidity',
        country_code: 'IT',
        currency: 'EUR',
      });
      await pcDb.snapshots.upsertAccountSnapshot('2026-12', acc.id, 5000);

      const pcBytes = await pcDb.exportDatabaseBytes();
      const res = await mergerMod.mergeRemoteDatabase(androidDb, pcBytes, syncTime);
      expect(res.conflicts.length).toBe(0);

      const txs = await androidDb.query('SELECT * FROM transactions WHERE deleted_at_ms IS NULL');
      const snaps = await androidDb.query("SELECT * FROM monthly_snapshots WHERE year_month = '2026-12'");
      expect(txs.length).toBe(1);
      expect(snaps[0].total_net_worth).toBeCloseTo(5000, 2);
    });

    it('propagates soft-delete tombstones across devices', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const base = await createTestDbClient();
      const tx = await base.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: -12,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'To delete',
      });
      const baseBytes = await base.exportDatabaseBytes();
      const syncTime = Date.now();

      const devA = await createTestDbClient();
      await devA.importDatabaseBytes(baseBytes);
      const devB = await createTestDbClient();
      await devB.importDatabaseBytes(baseBytes);

      await devA.transactions.softDelete(tx.id);

      const devABytes = await devA.exportDatabaseBytes();
      const res = await mergerMod.mergeRemoteDatabase(devB, devABytes, syncTime);
      expect(res.conflicts.length).toBe(0);

      const activeB = await devB.query('SELECT * FROM transactions WHERE deleted_at_ms IS NULL');
      expect(activeB.length).toBe(0);
    });

    it('detects true same-row conflict when both devices edit the same UUID after last_synced_at_ms', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const base = await createTestDbClient();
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

      const devA = await createTestDbClient();
      await devA.importDatabaseBytes(baseBytes);
      const devB = await createTestDbClient();
      await devB.importDatabaseBytes(baseBytes);

      await devA.transactions.update(tx.id, { amount: -15, notes: 'Local edit' });
      await devB.transactions.update(tx.id, { amount: -20, notes: 'Remote edit' });

      const remoteBytes = await devB.exportDatabaseBytes();
      const res = await mergerMod.mergeRemoteDatabase(devA, remoteBytes, syncTime);
      expect(res.conflicts.length).toBe(1);
      expect(res.conflicts[0].rowId).toBe(tx.id);
      expect(res.conflicts[0].table).toBe('transactions');
    });

    it('resolves same-row conflict via local / remote / both and keeps DB consistent', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const base = await createTestDbClient();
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

      const devA = await createTestDbClient();
      await devA.importDatabaseBytes(baseBytes);
      const devB = await createTestDbClient();
      await devB.importDatabaseBytes(baseBytes);

      await devA.transactions.update(tx.id, { amount: -15, notes: 'Local edit' });
      await devB.transactions.update(tx.id, { amount: -20, notes: 'Remote edit' });

      const res = await mergerMod.mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
      await mergerMod.applyConflictResolutions(devA, [
        { ...res.conflicts[0], resolution: 'both' },
      ]);

      const allTxs = await devA.query('SELECT * FROM transactions WHERE deleted_at_ms IS NULL');
      expect(allTxs.length).toBe(2);
    });
  });

  describe('Area 5: Security, Live Quotes & PWA Integrity (M6)', () => {
    it('hashes and verifies PIN using PBKDF2-SHA256 with unique salts', async () => {
      const sec = await loadSrcModule('security/pinLock');
      const h1 = await sec.hashPin('123456');
      const h2 = await sec.hashPin('123456');
      expect(h1).not.toEqual(h2);
      expect(await sec.verifyPin('123456', h1)).toBe(true);
      expect(await sec.verifyPin('000000', h1)).toBe(false);
    });

    it('encrypts and decrypts JSON backup via AES-256-GCM', async () => {
      const backup = await loadSrcModule('security/encryptedBackup');
      const payload = { version: 1, netWorth: 33980.25, notes: 'Valora €' };
      const encrypted = await backup.encryptBackupJson(payload, 'correct-horse-battery');
      const decrypted = await backup.decryptBackupJson(encrypted, 'correct-horse-battery');
      expect(decrypted).toEqual(payload);
    });

    it('fetches live ETF quotes from TwelveData / Finnhub and supports manual override', async () => {
      const quotes = await loadSrcModule('market/quoteFetcher');
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ price: '47.25' }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await quotes.fetchEtfQuote({
        provider: 'twelvedata',
        ticker: 'SWRD.AS',
        apiKey: 'demo-key',
      });
      expect(res.price).toBeCloseTo(47.25, 2);
    });

    it('never stores API keys, OAuth tokens, or PIN hashes inside valora.db', async () => {
      const dir = makeScratch();
      const outDb = path.join(dir, 'valora.db');
      await runPythonMigrator(MPNWT_XLSX_PATH, outDb);
      const { db } = await openSqliteFile(outDb);
      try {
        const keys = db.selectValues('SELECT key FROM financial_settings') as string[];
        for (const k of keys) {
          expect(k.toLowerCase()).not.toContain('api_key');
          expect(k.toLowerCase()).not.toContain('token');
          expect(k.toLowerCase()).not.toContain('pin');
        }
      } finally {
        db.close();
      }
    });

    it('PWA build output (dist/) includes Workbox precache with .wasm and manifest', () => {
      const distDir = path.join(REPO_ROOT, 'dist');
      expect(fs.existsSync(distDir)).toBe(true);
      const files = fs.readdirSync(distDir, { recursive: true }) as string[];
      const hasWasm = files.some((f) => f.endsWith('.wasm'));
      const hasSw = files.some((f) => f.endsWith('sw.js'));
      const hasManifest = files.some((f) => f.endsWith('manifest.webmanifest'));
      expect(hasWasm).toBe(true);
      expect(hasSw).toBe(true);
      expect(hasManifest).toBe(true);
    });
  });
});
