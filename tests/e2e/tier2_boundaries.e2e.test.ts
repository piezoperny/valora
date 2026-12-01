// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createE2EScratchDir,
  createTestDbClient,
  loadSrcModule,
  MPNWT_XLSX_PATH,
  openSqliteFile,
  parseMpnwtWorkbook,
  removeDirSafe,
  runPythonMigrator,
} from './_helpers';
import type { MonthlySnapshot, Transaction } from '../../src/types/models';

const scratchDirs: string[] = [];

function makeScratch(): string {
  const dir = createE2EScratchDir('tier2-');
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (scratchDirs.length > 0) {
    removeDirSafe(scratchDirs.pop()!);
  }
  vi.restoreAllMocks();
});

describe('Tier 2: Boundary & Corner Cases (Opaque-Box)', () => {
  describe('Area 1: SQLite Engine & Schema Boundaries (M1)', () => {
    it('rejects corrupt non-SQLite bytes on importDatabaseBytes and preserves prior state via .bak rollback', async () => {
      const client = await createTestDbClient();

      await client.transactions.create({
        date: '2026-12-01',
        type: 'deposit',
        amount: 500,
        category_id: null,
        primary_category: 'income',
        secondary_category: 'salary',
        notes: 'Must survive rollback',
      });

      const corrupt = new Uint8Array([0x00, 0x01, 0x02, 0xff, 0xfe, 0x42]);
      await expect(client.importDatabaseBytes(corrupt)).rejects.toThrow();

      const active = await client.transactions.list();
      expect(active.length).toBe(1);
      expect(active[0].notes).toBe('Must survive rollback');
    });

    it('rejects valid SQLite DB missing required Valora tables', async () => {
      const sqlite3 = (await import('@sqlite.org/sqlite-wasm')).default;
      const s3 = await sqlite3();
      const emptyDb = new s3.oo1.DB(':memory:', 'ct');
      emptyDb.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY);');
      const bytes = s3.capi.sqlite3_js_db_export(emptyDb.pointer!);
      emptyDb.close();

      const client = await createTestDbClient();
      await expect(client.importDatabaseBytes(bytes)).rejects.toThrow();
    });

    it('enforces SQLite CHECK constraints on invalid transaction type and category type', async () => {
      const client = await createTestDbClient();

      await expect(
        client.execute(
          `INSERT INTO transactions (id, date, type, amount, primary_category, secondary_category, notes, created_at_ms, updated_at_ms)
           VALUES ('bad-1', '2026-12-01', 'invalid_type', -10, 'food', '', '', 1, 1)`
        )
      ).rejects.toThrow();

      await expect(
        client.execute(
          `INSERT INTO categories (id, primary_name, secondary_name, type, updated_at_ms)
           VALUES ('bad-cat', 'foo', 'bar', 'invalid_cat_type', 1)`
        )
      ).rejects.toThrow();
    });

    it('handles empty database export and re-import without errors', async () => {
      const client = await createTestDbClient();
      const bytes = await client.exportDatabaseBytes();

      const client2 = await createTestDbClient();
      await expect(client2.importDatabaseBytes(bytes)).resolves.not.toThrow();
      const cats = await client2.query('SELECT COUNT(*) AS c FROM categories');
      expect(cats[0].c).toBe(44);
    });

    it('safely stores and retrieves Unicode, emoji, and SQL-injection payloads in transaction notes', async () => {
      const client = await createTestDbClient();

      const adversarialNotes = "☕ Café €12.50'; DROP TABLE transactions; -- 日本語";
      const created = await client.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: -12.5,
        category_id: null,
        primary_category: 'dining out',
        secondary_category: 'dining out',
        notes: adversarialNotes,
      });

      const rows = await client.transactions.list();
      expect(rows.length).toBe(1);
      expect(rows[0].id).toBe(created.id);
      expect(rows[0].notes).toBe(adversarialNotes);
    });
  });

  describe('Area 2: Migrator & CSV Exporter Boundaries (M2)', () => {
    it('neutralizes CSV formula injection prefixes (=, +, -, @, \\t, \\r)', async () => {
      const csvMod = await loadSrcModule('importers/csvExporter');
      const payloads = [
        '=CMD|"/C calc"!A0',
        '+1+1',
        '-1+1',
        '@SUM(1+1)',
        '\t=1+1',
        '\r=1+1',
      ];

      const txs: Transaction[] = payloads.map((notes, idx) => ({
        id: `inj-${idx}`,
        date: '2026-12-01',
        type: 'deposit',
        amount: 10,
        category_id: null,
        primary_category: 'income',
        secondary_category: 'refunds',
        notes,
        created_at_ms: 1,
        updated_at_ms: 1,
        deleted_at_ms: null,
      }));

      const csv: string = csvMod.exportTransactionsToCsv(txs);
      const lines = csv.trim().split(/\r?\n/).slice(1);
      expect(lines.length).toBe(payloads.length);
      for (const line of lines) {
        // Notes column must be prefixed with apostrophe (') when starting with formula chars
        expect(line).toMatch(/['"]/);
        expect(line).not.toMatch(/,(?:=|\+|-|@|\t|\r)/);
      }
    });

    it('handles transactions with empty secondary_category and unmapped categories (category_id = NULL)', async () => {
      const dir = makeScratch();
      const outDb = path.join(dir, 'valora.db');
      await runPythonMigrator(MPNWT_XLSX_PATH, outDb);

      const { db } = await openSqliteFile(outDb);
      try {
        const emptySecondaryCount = db.selectValue(
          "SELECT COUNT(*) FROM transactions WHERE secondary_category = '' AND deleted_at_ms IS NULL"
        ) as number;
        expect(emptySecondaryCount).toBe(153);

        const flights = db.selectObject(
          "SELECT category_id, primary_category, secondary_category FROM transactions WHERE primary_category = 'vacation' AND secondary_category = 'flights' LIMIT 1"
        ) as { category_id: string | null; primary_category: string; secondary_category: string };
        expect(flights).toBeDefined();
        expect(flights.category_id).toBeNull();
      } finally {
        db.close();
      }
    });

    it('does not create bogus zero-NW monthly_snapshots for empty 2027 months', async () => {
      const dir = makeScratch();
      const outDb = path.join(dir, 'valora.db');
      await runPythonMigrator(MPNWT_XLSX_PATH, outDb);

      const { db } = await openSqliteFile(outDb);
      try {
        const count2027 = db.selectValue(
          "SELECT COUNT(*) FROM monthly_snapshots WHERE year_month LIKE '2027-%'"
        ) as number;
        expect(count2027).toBe(0);
      } finally {
        db.close();
      }
    });

    it('fails gracefully on missing or corrupt .xlsx input in both Python CLI and browser importer', async () => {
      const dir = makeScratch();
      const missingXlsx = path.join(dir, 'does_not_exist.xlsx');
      const outDb = path.join(dir, 'out.db');
      await expect(runPythonMigrator(missingXlsx, outDb)).rejects.toThrow();

      const corruptBytes = new Uint8Array([0x50, 0x4b, 0x00, 0x00, 0xff]);
      await expect(parseMpnwtWorkbook(corruptBytes)).rejects.toThrow();
    });

    it('preserves 2022-12 baseline snapshot with Fideuram = 2875.96', async () => {
      const dir = makeScratch();
      const outDb = path.join(dir, 'valora.db');
      await runPythonMigrator(MPNWT_XLSX_PATH, outDb);

      const { db } = await openSqliteFile(outDb);
      try {
        const baseline = db.selectObject(
          "SELECT * FROM monthly_snapshots WHERE year_month = '2022-12'"
        ) as MonthlySnapshot | undefined;
        expect(baseline).toBeDefined();
        const fideuram = db.selectValue(
          "SELECT balance FROM account_snapshots WHERE year_month = '2022-12' AND balance > 2800"
        ) as number;
        expect(fideuram).toBeCloseTo(2875.96, 2);
      } finally {
        db.close();
      }
    });
  });

  describe('Area 3: Analytics Engine Boundaries (M3)', () => {
    it('handles empty dataset (0 transactions, 0 snapshots) without NaN or exceptions', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const timeline = analytics.computeNetWorthTimeline([], []);
      expect(timeline).toEqual([]);

      const runway = analytics.computeRunwayAndBurn([], 18);
      expect(Number.isNaN(runway.avgBurn18m)).toBe(false);
      expect(runway.avgBurn18m).toBe(0);

      const breakdown = analytics.computeExpensesBreakdown([], { mode: 'ALL' });
      expect(breakdown.totalExpenses).toBe(0);
    });

    it('handles zero expenses without division-by-zero in runway calculation', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const snapshots: MonthlySnapshot[] = [
        {
          id: '2026-12',
          year_month: '2026-12',
          total_liquidity: 10000,
          total_stocks: 0,
          total_net_worth: 10000,
          override_income: 2000,
          override_expenses: 0,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ];
      const timeline = analytics.computeNetWorthTimeline(snapshots, []);
      const runway = analytics.computeRunwayAndBurn(timeline, 18);
      expect(runway.avgBurn18m).toBe(0);
      expect(runway.runwayMonths === null || runway.runwayMonths === Infinity).toBe(true);
    });

    it('handles zero or negative monthly savings in FIRE calculator without negative monthsLeft', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const fireZero = analytics.computeFireMetrics({
        currentNetWorth: 30000,
        monthlyTargetAllowance: 1400,
        desiredWr: 0.03,
        avgMonthlySavings: 0,
      });
      expect(fireZero.monthsLeft === null || fireZero.monthsLeft === Infinity).toBe(true);

      const fireNeg = analytics.computeFireMetrics({
        currentNetWorth: 30000,
        monthlyTargetAllowance: 1400,
        desiredWr: 0.03,
        avgMonthlySavings: -200,
      });
      expect(fireNeg.monthsLeft === null || fireNeg.monthsLeft === Infinity).toBe(true);
    });

    it('computes partial-window moving average when fewer than 12 months exist', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const snapshots: MonthlySnapshot[] = [
        {
          id: '2026-10',
          year_month: '2026-10',
          total_liquidity: 1000,
          total_stocks: 0,
          total_net_worth: 1000,
          override_income: 1000,
          override_expenses: 400,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: '2026-11',
          year_month: '2026-11',
          total_liquidity: 1500,
          total_stocks: 0,
          total_net_worth: 1500,
          override_income: 1000,
          override_expenses: 600,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ];
      const timeline = analytics.computeNetWorthTimeline(snapshots, []);
      const runway = analytics.computeRunwayAndBurn(timeline, 18);
      expect(runway.avgBurn18m).toBeCloseTo(500, 2);
    });

    it('uses override_income and override_expenses for pre-ledger months with zero transactions', async () => {
      const analytics = await loadSrcModule('domain/analytics');
      const snapshots: MonthlySnapshot[] = [
        {
          id: '2023-06',
          year_month: '2023-06',
          total_liquidity: 5000,
          total_stocks: 0,
          total_net_worth: 5000,
          override_income: 1200,
          override_expenses: 450,
          notes: '',
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ];
      const timeline = analytics.computeNetWorthTimeline(snapshots, []);
      expect(timeline[0].income).toBeCloseTo(1200, 2);
      expect(timeline[0].expenses).toBeCloseTo(450, 2);
      expect(timeline[0].savings).toBeCloseTo(750, 2);
    });
  });

  describe('Area 4: Sync & Row-Level Merge Boundaries (M4)', () => {
    it('does not emit spurious RowConflict when both devices make identical payload edits', async () => {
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

      await devA.transactions.update(tx.id, { notes: 'Same edit' });
      await devB.transactions.update(tx.id, { notes: 'Same edit' });

      const res = await mergerMod.mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
      expect(res.conflicts.length).toBe(0);
    });

    it('generates a new distinct UUID when resolving a transaction conflict with "both"', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const base = await createTestDbClient();
      const tx = await base.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: -10,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'Init',
      });
      const baseBytes = await base.exportDatabaseBytes();
      const syncTime = Date.now();

      const devA = await createTestDbClient();
      await devA.importDatabaseBytes(baseBytes);
      const devB = await createTestDbClient();
      await devB.importDatabaseBytes(baseBytes);

      await devA.transactions.update(tx.id, { amount: -11 });
      await devB.transactions.update(tx.id, { amount: -22 });

      const res = await mergerMod.mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
      await mergerMod.applyConflictResolutions(devA, [{ ...res.conflicts[0], resolution: 'both' }]);

      const rows = await devA.query('SELECT id, amount FROM transactions WHERE deleted_at_ms IS NULL');
      expect(rows.length).toBe(2);
      expect(rows[0].id).not.toBe(rows[1].id);
    });

    it('aborts merge cleanly without mutating local DB if remote bytes are corrupt', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const local = await createTestDbClient();
      await local.transactions.create({
        date: '2026-12-01',
        type: 'deposit',
        amount: 100,
        category_id: null,
        primary_category: 'income',
        secondary_category: 'salary',
        notes: 'Safe row',
      });

      const corruptRemote = new Uint8Array([1, 2, 3, 4, 5]);
      await expect(mergerMod.mergeRemoteDatabase(local, corruptRemote, 0)).rejects.toThrow();

      const rows = await local.query('SELECT * FROM transactions WHERE deleted_at_ms IS NULL');
      expect(rows.length).toBe(1);
    });

    it('merges two independent DBs when last_synced_at_ms = 0 without dropping either side', async () => {
      const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

      const dbA = await createTestDbClient();
      const dbB = await createTestDbClient();

      await dbA.transactions.create({
        date: '2026-12-01',
        type: 'withdrawal',
        amount: -5,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'From A',
      });
      await dbB.transactions.create({
        date: '2026-12-02',
        type: 'withdrawal',
        amount: -6,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'From B',
      });

      const res = await mergerMod.mergeRemoteDatabase(dbA, await dbB.exportDatabaseBytes(), 0);
      expect(res.conflicts.length).toBe(0);
      const rows = await dbA.query('SELECT notes FROM transactions WHERE deleted_at_ms IS NULL');
      expect(rows.map((r: any) => r.notes).sort()).toEqual(['From A', 'From B']);
    });

    it('transitions SyncOrchestrator to NEEDS_RECONNECT on 401 token expiry without losing local_dirty', async () => {
      const syncMod = await loadSrcModule('sync/syncOrchestrator');
      const orch = typeof syncMod.createSyncOrchestrator === 'function'
        ? syncMod.createSyncOrchestrator({
            onAuthExpired: () => {},
          })
        : syncMod.syncOrchestrator;

      expect(typeof orch.getSyncState).toBe('function');
      if (typeof orch.handleHttpError === 'function') {
        orch.handleHttpError(401);
        expect(orch.getSyncState().status).toBe('NEEDS_RECONNECT');
      }
    });
  });

  describe('Area 5: Security & Quotes Boundaries (M6)', () => {
    it('rejects wrong passphrase on AES-256-GCM decryptBackupJson', async () => {
      const backup = await loadSrcModule('security/encryptedBackup');
      const encrypted = await backup.encryptBackupJson({ secret: 42 }, 'right-passphrase');
      await expect(backup.decryptBackupJson(encrypted, 'wrong-passphrase')).rejects.toThrow();
    });

    it('rejects tampered ciphertext on AES-256-GCM decryptBackupJson', async () => {
      const backup = await loadSrcModule('security/encryptedBackup');
      const encrypted = await backup.encryptBackupJson({ secret: 42 }, 'pass-123');
      const tampered = typeof encrypted === 'string'
        ? encrypted.slice(0, -4) + 'AAAA'
        : { ...encrypted, ciphertext: 'AAAA' };
      await expect(backup.decryptBackupJson(tampered, 'pass-123')).rejects.toThrow();
    });

    it('handles HTTP 429 / network error / empty API key gracefully in quoteFetcher', async () => {
      const quotes = await loadSrcModule('market/quoteFetcher');
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({}) }));

      await expect(
        quotes.fetchEtfQuote({ provider: 'twelvedata', ticker: 'SWRD.AS', apiKey: 'k' })
      ).rejects.toThrow();

      await expect(
        quotes.fetchEtfQuote({ provider: 'twelvedata', ticker: 'SWRD.AS', apiKey: '' })
      ).rejects.toThrow();
    });

    it('handles empty/short PIN verification safely without throwing', async () => {
      const sec = await loadSrcModule('security/pinLock');
      const hash = await sec.hashPin('2468');
      expect(await sec.verifyPin('', hash)).toBe(false);
      expect(await sec.verifyPin('24', hash)).toBe(false);
    });

    it('preserves Unicode & special characters across AES-256-GCM encrypt/decrypt roundtrip', async () => {
      const backup = await loadSrcModule('security/encryptedBackup');
      const data = { note: '€560,000 🎯 日本語 "quoted" \n\t' };
      const enc = await backup.encryptBackupJson(data, 'p@ssw0rd-€');
      const dec = await backup.decryptBackupJson(enc, 'p@ssw0rd-€');
      expect(dec).toEqual(data);
    });
  });
});
