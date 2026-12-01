// @vitest-environment node
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createE2EScratchDir,
  createTestDbClient,
  loadSrcModule,
  MPNWT_XLSX_PATH,
  openSqliteFile,
  removeDirSafe,
  runPythonMigrator,
} from './_helpers';
import type { MonthlySnapshot, Transaction } from '../../src/types/models';

const scratchDirs: string[] = [];

function makeScratch(): string {
  const dir = createE2EScratchDir('tier3-');
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (scratchDirs.length > 0) {
    removeDirSafe(scratchDirs.pop()!);
  }
  vi.restoreAllMocks();
});

describe('Tier 3: Cross-Feature Pairwise Combinations (Opaque-Box)', () => {
  it('Migrator × Analytics: imported mpnwt.xlsx data yields exact 2026-12 NW, 18M burn (€1,625.53), and FIRE FU (€560,000)', async () => {
    const dir = makeScratch();
    const outDb = path.join(dir, 'valora.db');
    await runPythonMigrator(MPNWT_XLSX_PATH, outDb);

    const analytics = await loadSrcModule('domain/analytics');
    const { db } = await openSqliteFile(outDb);
    try {
      const snapshots = db.selectObjects(
        'SELECT * FROM monthly_snapshots WHERE deleted_at_ms IS NULL ORDER BY year_month ASC'
      ) as unknown as MonthlySnapshot[];
      const transactions = db.selectObjects(
        'SELECT * FROM transactions WHERE deleted_at_ms IS NULL ORDER BY date ASC'
      ) as unknown as Transaction[];

      const timeline = analytics.computeNetWorthTimeline(snapshots, transactions);
      const dec26 = timeline.find((p: any) => (p.yearMonth ?? p.year_month) === '2026-12');
      expect(dec26).toBeDefined();
      expect(dec26.netWorth ?? dec26.total_net_worth).toBeCloseTo(33980.25, 2);

      const runway = analytics.computeRunwayAndBurn(timeline, 18);
      expect(runway.avgBurn18m).toBeCloseTo(1625.53, 1);

      const fire = analytics.computeFireMetrics({
        currentNetWorth: 33980.25,
        monthlyTargetAllowance: 1400,
        desiredWr: 0.03,
        avgMonthlySavings: 1000,
      });
      expect(fire.fuNumber).toBeCloseTo(560000, 2);
    } finally {
      db.close();
    }
  });

  it('CRUD Repos × Analytics: mutations recompute snapshots and immediately reflect in timeline & breakdown', async () => {
    const analytics = await loadSrcModule('domain/analytics');

    const client = await createTestDbClient();

    const acc = await client.accounts.create({
      name: 'ES - Trade Republic',
      group_type: 'cash_liquidity',
      country_code: 'ES',
      currency: 'EUR',
    });
    await client.snapshots.upsertAccountSnapshot('2026-12', acc.id, 15000);
    await client.transactions.create({
      date: '2026-12-05',
      type: 'withdrawal',
      amount: -120,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Supermarket',
    });

    const snapshots = await client.snapshots.listMonthly();
    const txs = await client.transactions.list();

    const timeline = analytics.computeNetWorthTimeline(snapshots, txs);
    expect(timeline[0].netWorth ?? timeline[0].total_net_worth).toBeCloseTo(15000, 2);
    expect(timeline[0].expenses).toBeCloseTo(120, 2);

    const breakdown = analytics.computeExpensesBreakdown(txs, { yearMonth: '2026-12' });
    expect(breakdown.totalExpenses).toBeCloseTo(120, 2);
  });

  it('CRUD Repos × CSV Exporter: soft-deleted rows excluded & formula payloads neutralized', async () => {
    const csvMod = await loadSrcModule('importers/csvExporter');

    const client = await createTestDbClient();

    await client.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -9.99,
      category_id: null,
      primary_category: 'leisure',
      secondary_category: 'subscriptions',
      notes: '=HYPERLINK("http://evil.example","Click")',
    });
    const toDelete = await client.transactions.create({
      date: '2026-12-02',
      type: 'withdrawal',
      amount: -5.0,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Deleted item',
    });
    await client.transactions.softDelete(toDelete.id);

    const active = await client.transactions.list();
    const csv: string = csvMod.exportTransactionsToCsv(active);
    expect(csv).not.toContain('Deleted item');
    expect(csv).toContain("'=HYPERLINK");
  });

  it('Migrator × Row-Level Merger: two devices importing mpnwt.xlsx independently merge with 0 conflicts and 699 txs', async () => {
    const dir = makeScratch();
    const db1Path = path.join(dir, 'dev1.db');
    const db2Path = path.join(dir, 'dev2.db');
    await runPythonMigrator(MPNWT_XLSX_PATH, db1Path);
    await runPythonMigrator(MPNWT_XLSX_PATH, db2Path);

    const mergerMod = await loadSrcModule('sync/sqliteRowMerger');

    const client1 = await createTestDbClient();
    await client1.importDatabaseBytes(new Uint8Array((await import('node:fs')).readFileSync(db1Path)));
    const bytes2 = new Uint8Array((await import('node:fs')).readFileSync(db2Path));

    const res = await mergerMod.mergeRemoteDatabase(client1, bytes2, 0);
    expect(res.conflicts.length).toBe(0);

    const txCount = await client1.query('SELECT COUNT(*) AS c FROM transactions WHERE deleted_at_ms IS NULL');
    expect(txCount[0].c).toBe(699);
  });

  it('Security (AES-256-GCM) × DB Export/Import: encrypted JSON backup restores DB state cleanly', async () => {
    const backupMod = await loadSrcModule('security/encryptedBackup');

    const client1 = await createTestDbClient();
    await client1.transactions.create({
      date: '2026-12-01',
      type: 'deposit',
      amount: 1234.56,
      category_id: null,
      primary_category: 'income',
      secondary_category: 'side projects',
      notes: 'Freelance',
    });

    const txs = await client1.transactions.list();
    const encrypted = await backupMod.encryptBackupJson({ transactions: txs }, 'backup-secret');
    const decrypted = await backupMod.decryptBackupJson(encrypted, 'backup-secret');

    expect(decrypted.transactions.length).toBe(1);
    expect(decrypted.transactions[0].amount).toBeCloseTo(1234.56, 2);
  });

  it('Live Quotes × HoldingsRepo × Snapshots: quote refresh updates ETF valuation & monthly Net Worth', async () => {
    const quotesMod = await loadSrcModule('market/quoteFetcher');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ price: '50.00' }),
      })
    );

    const client = await createTestDbClient();

    const swrd = await client.holdings.create({
      symbol: 'SWRD',
      quote_ticker: 'SWRD.AS',
      exchange_label: 'AMS:SWRD',
      name: 'SPDR MSCI World',
      current_shares: 100,
      last_unit_price: 46.92,
      last_price_updated_at: '2026-11-30',
      ytd_start_price: 40.0,
    });

    const q = await quotesMod.fetchEtfQuote({
      provider: 'twelvedata',
      ticker: swrd.quote_ticker,
      apiKey: 'demo',
    });
    await client.holdings.update(swrd.id, { last_unit_price: q.price });
    await client.snapshots.upsertEtfSnapshot('2026-12', swrd.id, 100, q.price, 100 * q.price);

    const ms = await client.snapshots.getMonthly('2026-12');
    expect(ms.total_stocks).toBeCloseTo(5000, 2);
    expect(ms.total_net_worth).toBeCloseTo(5000, 2);
  });
});
