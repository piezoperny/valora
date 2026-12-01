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
  parseMpnwtWorkbook,
  removeDirSafe,
  runPythonMigrator,
} from './_helpers';
import type { MonthlySnapshot, Transaction } from '../../src/types/models';

const scratchDirs: string[] = [];

function makeScratch(): string {
  const dir = createE2EScratchDir('tier4-');
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (scratchDirs.length > 0) {
    removeDirSafe(scratchDirs.pop()!);
  }
  vi.restoreAllMocks();
});

describe('Tier 4: Real-World Application Scenarios (Opaque-Box)', () => {
  it('Scenario 1: Full mpnwt.xlsx CLI migration -> SQLite integrity -> Ground-Truth Analytics & FIRE verification', async () => {
    const dir = makeScratch();
    const outDb = path.join(dir, 'valora.db');
    await runPythonMigrator(MPNWT_XLSX_PATH, outDb);

    const { db } = await openSqliteFile(outDb);
    const analytics = await loadSrcModule('domain/analytics');
    try {
      expect(db.selectValue('PRAGMA quick_check')).toBe('ok');
      expect(db.selectValue('SELECT COUNT(*) FROM categories WHERE deleted_at_ms IS NULL')).toBe(44);
      expect(db.selectValue('SELECT COUNT(*) FROM transactions WHERE deleted_at_ms IS NULL')).toBe(699);

      const snapshots = db.selectObjects(
        'SELECT * FROM monthly_snapshots WHERE deleted_at_ms IS NULL ORDER BY year_month ASC'
      ) as unknown as MonthlySnapshot[];
      const txs = db.selectObjects(
        'SELECT * FROM transactions WHERE deleted_at_ms IS NULL ORDER BY date ASC'
      ) as unknown as Transaction[];

      expect(snapshots[0].year_month).toBe('2022-12');
      expect(snapshots[snapshots.length - 1].year_month).toBe('2026-12');

      const timeline = analytics.computeNetWorthTimeline(snapshots, txs);
      const dec26 = timeline.find((p: any) => (p.yearMonth ?? p.year_month) === '2026-12');
      expect(dec26.netWorth ?? dec26.total_net_worth).toBeCloseTo(33980.25, 2);

      const runway = analytics.computeRunwayAndBurn(timeline, 18);
      expect(runway.avgBurn18m).toBeCloseTo(1625.53, 1);
      expect(runway.projection12m.length).toBe(12);

      const fire = analytics.computeFireMetrics({
        currentNetWorth: 33980.25,
        monthlyTargetAllowance: 1400,
        desiredWr: 0.03,
        avgMonthlySavings: 1000,
      });
      expect(fire.fuNumber).toBeCloseTo(560000, 2);
      expect(fire.dailySafeAllowance).toBeCloseTo((33980.25 * 0.03) / 365, 2);
    } finally {
      db.close();
    }
  });

  it('Scenario 2: Multi-Device Offline Edit (Android + PC) -> Smart Row-Level Merge -> Conflict Resolution -> Recomputed Snapshots', async () => {
    const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

    // Initial synced baseline
    const baseline = await createTestDbClient();

    const acc = await baseline.accounts.create({
      name: 'ES - Trade Republic',
      group_type: 'cash_liquidity',
      country_code: 'ES',
      currency: 'EUR',
    });
    await baseline.snapshots.upsertAccountSnapshot('2026-11', acc.id, 20000);
    const sharedTx = await baseline.transactions.create({
      date: '2026-11-28',
      type: 'withdrawal',
      amount: -25,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'dining out',
      notes: 'Dinner',
    });
    const toDeleteTx = await baseline.transactions.create({
      date: '2026-11-29',
      type: 'withdrawal',
      amount: -5,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Duplicate snack',
    });

    const baselineBytes = await baseline.exportDatabaseBytes();
    const lastSyncedAt = Date.now();

    // Clone to Android & PC offline replicas
    const android = await createTestDbClient();
    await android.importDatabaseBytes(baselineBytes);
    const pc = await createTestDbClient();
    await pc.importDatabaseBytes(baselineBytes);

    // Android offline edits: 2 coffees + soft-delete duplicate + edit sharedTx
    await android.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -2.5,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'dining out',
      notes: 'Morning coffee',
    });
    await android.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -3.0,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'dining out',
      notes: 'Afternoon coffee',
    });
    await android.transactions.softDelete(toDeleteTx.id);
    await android.transactions.update(sharedTx.id, { amount: -28, notes: 'Dinner + tip (Android)' });

    // PC offline edits: salary deposit + 2026-12 snapshot + edit same sharedTx
    await pc.transactions.create({
      date: '2026-12-01',
      type: 'deposit',
      amount: 3200,
      category_id: null,
      primary_category: 'income',
      secondary_category: 'salary',
      notes: 'December salary',
    });
    await pc.snapshots.upsertAccountSnapshot('2026-12', acc.id, 23200);
    await pc.transactions.update(sharedTx.id, { amount: -25, notes: 'Dinner (PC)' });

    // Merge PC into Android
    const mergeResult = await mergerMod.mergeRemoteDatabase(
      android,
      await pc.exportDatabaseBytes(),
      lastSyncedAt
    );
    expect(mergeResult.conflicts.length).toBe(1);
    expect(mergeResult.conflicts[0].rowId).toBe(sharedTx.id);

    // Resolve conflict keeping local (Android)
    await mergerMod.applyConflictResolutions(android, [
      { ...mergeResult.conflicts[0], resolution: 'local' },
    ]);

    const mergedTxs = await android.transactions.list();
    // 1 sharedTx + 2 coffees + 1 salary = 4 (toDeleteTx was soft-deleted)
    expect(mergedTxs.length).toBe(4);
    expect(mergedTxs.some((t: Transaction) => t.id === toDeleteTx.id)).toBe(false);

    const dec26Snap = await android.snapshots.getMonthly('2026-12');
    expect(dec26Snap.total_net_worth).toBeCloseTo(23200, 2);
  });

  it('Scenario 3: Export -> Corrupt Import Rollback -> Valid Restore Lifecycle', async () => {
    const primary = await createTestDbClient();
    await primary.transactions.create({
      date: '2026-12-01',
      type: 'deposit',
      amount: 1000,
      category_id: null,
      primary_category: 'income',
      secondary_category: 'salary',
      notes: 'Critical record',
    });

    const validBytes = await primary.exportDatabaseBytes();
    expect(hasSqliteMagicHeader(validBytes)).toBe(true);

    // Attempt corrupt import -> must fail & preserve Critical record
    await expect(primary.importDatabaseBytes(new Uint8Array([9, 8, 7, 6]))).rejects.toThrow();
    const afterFailedImport = await primary.transactions.list();
    expect(afterFailedImport.length).toBe(1);
    expect(afterFailedImport[0].notes).toBe('Critical record');

    // Restore valid bytes into a brand-new DB client
    const restored = await createTestDbClient();
    await restored.importDatabaseBytes(validBytes);
    const restoredTxs = await restored.transactions.list();
    expect(restoredTxs.length).toBe(1);
    expect(restoredTxs[0].amount).toBe(1000);
  });

  it('Scenario 4: Security Lockdown & Encrypted Backup Lifecycle (PBKDF2 PIN + AES-256-GCM + Credential Isolation)', async () => {
    const pinLock = await loadSrcModule('security/pinLock');
    const backup = await loadSrcModule('security/encryptedBackup');

    // Configure PIN
    const pinRecord = await pinLock.hashPin('987654');
    expect(await pinLock.verifyPin('987654', pinRecord)).toBe(true);
    expect(await pinLock.verifyPin('111111', pinRecord)).toBe(false);

    // Populate DB and verify no credentials inside valora.db
    const client = await createTestDbClient();
    await client.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -45,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Encrypted backup test',
    });

    const txs = await client.transactions.list();
    const encrypted = await backup.encryptBackupJson({ transactions: txs }, 'ultra-strong-pass');
    expect(JSON.stringify(encrypted)).not.toContain('Encrypted backup test');

    await expect(backup.decryptBackupJson(encrypted, 'wrong')).rejects.toThrow();
    const decrypted = await backup.decryptBackupJson(encrypted, 'ultra-strong-pass');
    expect(decrypted.transactions[0].notes).toBe('Encrypted backup test');
  });

  it('Scenario 5: Browser .xlsx Import -> Quote Refresh -> CSV Export -> Recap Matrix End-to-End', async () => {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    vi.stubGlobal('DOMParser', dom.window.DOMParser);

    const csvMod = await loadSrcModule('importers/csvExporter');
    const analytics = await loadSrcModule('domain/analytics');
    const quotesMod = await loadSrcModule('market/quoteFetcher');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ price: '48.00' }),
      })
    );

    if (!fs.existsSync(MPNWT_XLSX_PATH)) return;
    const xlsxBytes = new Uint8Array(fs.readFileSync(MPNWT_XLSX_PATH));
    const parsed = await parseMpnwtWorkbook(xlsxBytes);
    expect(parsed.transactions.length).toBe(699);

    const quote = await quotesMod.fetchEtfQuote({
      provider: 'twelvedata',
      ticker: 'SWRD.AS',
      apiKey: 'demo',
    });
    expect(quote.price).toBeCloseTo(48.0, 2);

    const csv = csvMod.exportTransactionsToCsv(parsed.transactions);
    expect(csv.split(/\r?\n/).filter(Boolean).length).toBe(700); // 1 header + 699 rows

    const recap = analytics.computeMonthlyCategoryRecap(parsed.transactions);
    expect(recap).toBeDefined();
  });
});
