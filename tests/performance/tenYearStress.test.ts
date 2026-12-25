import { describe, expect, it } from 'vitest';
import { createDirectDbClient } from '../../src/db/dbClient';
import type { SqlStatement } from '../../src/db/rpcTypes';
import { SqliteEngine } from '../../src/db/sqliteEngine';
import { buildNetWorthTimeline } from '../../src/domain/analytics';
import { computeDataHealthReport } from '../../src/domain/dataHealth';
import { normalizeLedger } from '../../src/domain/ledger';
import { buildPivotTable } from '../../src/domain/pivot';
import { computeRecapDigest } from '../../src/domain/recapDigest';
import { mapCsvRowsToTransactions } from '../../src/importers/csvImporter';
import { mergeRemoteDatabase } from '../../src/sync/sqliteRowMerger';
import type {
  AccountSnapshot,
  HoldingSnapshot,
  MonthlySnapshot,
  Transaction,
} from '../../src/types/models';
import { buildRealisticDataset } from '../fixtures/realisticDataset';

function buildTenYearDataset() {
  const base = buildRealisticDataset();
  const baseStartYear = 2017;
  const yearsCount = 10; // 2017-01 .. 2026-12 = 120 months

  const monthlySnapshots: MonthlySnapshot[] = [];
  const accountSnapshots: AccountSnapshot[] = [];
  const holdingSnapshots: HoldingSnapshot[] = [];
  const transactions: Transaction[] = [];

  const templateCategories = base.categories.filter((c) => c.type === 'expense');
  const salaryCat = base.categories.find((c) => c.type === 'income')!;
  const baseTs = 1_483_228_800_000; // 2017-01-01T00:00:00Z

  let txSeq = 0;

  for (let yIdx = 0; yIdx < yearsCount; yIdx++) {
    const year = baseStartYear + yIdx;
    const growthFactor = 1 + yIdx * 0.08;

    for (let m = 1; m <= 12; m++) {
      const monthIdx = yIdx * 12 + (m - 1);
      const ym = `${year}-${String(m).padStart(2, '0')}`;
      const ts = baseTs + monthIdx * 2_592_000_000;

      monthlySnapshots.push({
        id: ym,
        year_month: ym,
        override_income: null,
        override_expenses: null,
        notes: '',
        updated_at_ms: ts,
        deleted_at_ms: null,
      });

      for (const acc of base.accounts) {
        const baseBal = acc.is_liability
          ? -350 - ((monthIdx * 17) % 250)
          : acc.group_type === 'cash_liquidity'
            ? 3200 + monthIdx * 65
            : 8000 + monthIdx * 120;
        accountSnapshots.push({
          id: `${ym}:${acc.id}`,
          year_month: ym,
          account_id: acc.id,
          balance: Math.round(baseBal * 100) / 100,
          updated_at_ms: ts,
          deleted_at_ms: null,
        });
      }

      for (const h of base.holdings) {
        const shares = 20 + monthIdx * 1.5;
        const unitPrice = Math.round((85 + monthIdx * 0.95) * 100) / 100;
        holdingSnapshots.push({
          id: `${ym}:${h.id}`,
          year_month: ym,
          holding_id: h.id,
          shares,
          unit_price: unitPrice,
          updated_at_ms: ts,
          deleted_at_ms: null,
        });
      }

      // ~209 transactions per month across 120 months => 25,080 transactions
      // 1 salary deposit
      transactions.push({
        id: `tx-10y-${++txSeq}`,
        date: `${ym}-01`,
        type: 'deposit',
        amount: Math.round(3100 * growthFactor * 100) / 100,
        category_id: salaryCat.id,
        primary_category: salaryCat.primary_name,
        secondary_category: salaryCat.secondary_name,
        notes: `Monthly salary ${ym}`,
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: ts + txSeq,
        updated_at_ms: ts + txSeq,
        deleted_at_ms: null,
      });

      // 208 expense transactions spread across days 1..28
      for (let i = 0; i < 208; i++) {
        const cat = templateCategories[i % templateCategories.length];
        const day = String((i % 28) + 1).padStart(2, '0');
        const amount = -Math.round((8 + ((i * 13 + monthIdx * 7) % 85)) * 100) / 100;
        transactions.push({
          id: `tx-10y-${++txSeq}`,
          date: `${ym}-${day}`,
          type: 'withdrawal',
          amount,
          category_id: cat.id,
          primary_category: cat.primary_name,
          secondary_category: cat.secondary_name,
          notes: `${cat.primary_name} merchant #${i % 40}`,
          parent_tx_id: null,
          refund_of_tx_id: null,
          exclude_from_stats: i === 207 ? 1 : 0,
          created_at_ms: ts + txSeq,
          updated_at_ms: ts + txSeq,
          deleted_at_ms: null,
        });
      }
    }
  }

  return {
    base,
    monthlySnapshots,
    accountSnapshots,
    holdingSnapshots,
    transactions,
  };
}

function buildSeedStatements(dataset: ReturnType<typeof buildTenYearDataset>): SqlStatement[] {
  const statements: SqlStatement[] = [];
  for (const c of dataset.base.categories) {
    statements.push({
      sql: `INSERT OR REPLACE INTO categories (id, primary_name, secondary_name, type, icon_key, color_hex, sort_order, is_archived, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      bind: [
        c.id,
        c.primary_name,
        c.secondary_name,
        c.type,
        c.icon_key,
        c.color_hex,
        c.sort_order,
        c.is_archived,
        c.updated_at_ms,
      ],
    });
  }
  for (const a of dataset.base.accounts) {
    statements.push({
      sql: `INSERT OR REPLACE INTO accounts (id, name, group_type, is_liability, country_code, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      bind: [
        a.id,
        a.name,
        a.group_type,
        a.is_liability,
        a.country_code,
        a.currency,
        a.metadata_json,
        a.sort_order,
        a.is_archived,
        a.updated_at_ms,
      ],
    });
  }
  for (const h of dataset.base.holdings) {
    statements.push({
      sql: `INSERT OR REPLACE INTO holdings (id, symbol, quote_ticker, exchange_label, name, asset_class, portfolio_group, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      bind: [
        h.id,
        h.symbol,
        h.quote_ticker,
        h.exchange_label,
        h.name,
        h.asset_class,
        h.portfolio_group,
        h.currency,
        h.metadata_json,
        h.sort_order,
        h.is_archived,
        h.updated_at_ms,
      ],
    });
  }
  for (const ms of dataset.monthlySnapshots) {
    statements.push({
      sql: `INSERT OR REPLACE INTO monthly_snapshots (id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      bind: [ms.id, ms.year_month, ms.override_income, ms.override_expenses, ms.notes, ms.updated_at_ms],
    });
  }
  for (const as of dataset.accountSnapshots) {
    statements.push({
      sql: `INSERT OR REPLACE INTO account_snapshots (id, year_month, account_id, balance, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, NULL)`,
      bind: [as.id, as.year_month, as.account_id, as.balance, as.updated_at_ms],
    });
  }
  for (const hs of dataset.holdingSnapshots) {
    statements.push({
      sql: `INSERT OR REPLACE INTO holding_snapshots (id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      bind: [hs.id, hs.year_month, hs.holding_id, hs.shares, hs.unit_price, hs.updated_at_ms],
    });
  }
  for (const tx of dataset.transactions) {
    statements.push({
      sql: `INSERT INTO transactions (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        tx.id,
        tx.date,
        tx.type,
        tx.amount,
        tx.category_id,
        tx.primary_category,
        tx.secondary_category,
        tx.notes,
        tx.parent_tx_id,
        tx.refund_of_tx_id,
        tx.exclude_from_stats,
        tx.created_at_ms,
        tx.updated_at_ms,
        tx.deleted_at_ms,
      ],
    });
  }
  return statements;
}

describe('10-year scale stress benchmark (25,000+ transactions & 120 monthly snapshots)', () => {
  it('executes SQLite queries, domain derivations, CSV duplicate checks, and sync merge within snappy budgets', async () => {
    const dataset = buildTenYearDataset();
    expect(dataset.transactions.length).toBeGreaterThanOrEqual(25_000);
    expect(dataset.monthlySnapshots.length).toBe(120);

    const engine = new SqliteEngine({ storageMode: 'memory' });
    const client = createDirectDbClient(engine);
    await client.init();

    // 1. Batched insert with prepared statement caching
    const statements = buildSeedStatements(dataset);
    const tSeedStart = performance.now();
    await client.executeBatch(statements);
    const seedMs = performance.now() - tSeedStart;

    // 2. Verify composite index usage in EXPLAIN QUERY PLAN
    const plan = await client.query<{ detail: string }>(
      `EXPLAIN QUERY PLAN SELECT * FROM transactions WHERE deleted_at_ms IS NULL ORDER BY date DESC, created_at_ms DESC LIMIT 100`,
    );
    const planText = plan.map((p) => p.detail).join(' | ');
    expect(planText).toMatch(/USING INDEX idx_tx_(active|deleted)_date_created/);
    expect(planText).not.toContain('TEMP B-TREE');

    // 3. Hot SQLite queries
    const tPageStart = performance.now();
    const page1 = await client.transactions.list({ limit: 100, offset: 0 });
    const pageMs = performance.now() - tPageStart;
    expect(page1).toHaveLength(100);
    expect(pageMs).toBeLessThan(50);

    const tFilteredStart = performance.now();
    const filtered = await client.transactions.list({
      yearMonth: '2026-06',
      primaryCategory: 'Food',
    });
    const filteredMs = performance.now() - tFilteredStart;
    expect(filtered.length).toBeGreaterThan(0);
    expect(filteredMs).toBeLessThan(50);

    const tCountStart = performance.now();
    const count2025 = await client.transactions.count({ year: '2025' });
    const countMs = performance.now() - tCountStart;
    expect(count2025).toBe(12 * 209);
    expect(countMs).toBeLessThan(50);

    const tSummaryStart = performance.now();
    const monthlySummary = await client.transactions.getMonthlySummary();
    const summaryMs = performance.now() - tSummaryStart;
    expect(monthlySummary).toHaveLength(120);
    expect(summaryMs).toBeLessThan(120);

    // 4. Domain derivations on 25,080 transactions & 120 monthly snapshots
    const tNormStart = performance.now();
    const normalized = normalizeLedger(dataset.transactions);
    const normMs = performance.now() - tNormStart;
    expect(normalized.leafEntries.length).toBeGreaterThan(24_000);
    expect(normMs).toBeLessThan(80);

    const tTimelineStart = performance.now();
    const timeline = buildNetWorthTimeline(dataset.monthlySnapshots, dataset.transactions, {
      accounts: dataset.base.accounts,
      holdings: dataset.base.holdings,
      accountSnapshots: dataset.accountSnapshots,
      holdingSnapshots: dataset.holdingSnapshots,
    });
    const timelineMs = performance.now() - tTimelineStart;
    expect(timeline).toHaveLength(120);
    expect(timelineMs).toBeLessThan(150);

    const tPivotStart = performance.now();
    const pivot = buildPivotTable(dataset.transactions, {
      rows: 'primary',
      columns: 'month',
      metric: 'expense',
      dateRange: { from: '2026-01', to: '2026-12' },
      ledger: normalized,
    });
    const pivotMs = performance.now() - tPivotStart;
    expect(pivot.rows.length).toBeGreaterThan(0);
    expect(pivotMs).toBeLessThan(120);

    const tRecapStart = performance.now();
    const recap = computeRecapDigest({
      granularity: 'year',
      period: '2026',
      transactions: dataset.transactions,
      monthlySnapshots: dataset.monthlySnapshots,
      accounts: dataset.base.accounts,
      holdings: dataset.base.holdings,
      accountSnapshots: dataset.accountSnapshots,
      holdingSnapshots: dataset.holdingSnapshots,
      ledger: normalized,
    });
    const recapMs = performance.now() - tRecapStart;
    expect(recap.income).toBeGreaterThan(0);
    expect(recapMs).toBeLessThan(150);

    const tHealthStart = performance.now();
    const health = computeDataHealthReport({
      transactions: dataset.transactions,
      categories: dataset.base.categories,
      accounts: dataset.base.accounts,
      holdings: dataset.base.holdings,
      accountSnapshots: dataset.accountSnapshots,
      holdingSnapshots: dataset.holdingSnapshots,
      currentYearMonth: '2026-12',
    });
    const healthMs = performance.now() - tHealthStart;
    expect(health.currentYearMonth).toBe('2026-12');
    expect(healthMs).toBeLessThan(200);

    // 5. O(M+N) CSV duplicate detection: 500 incoming rows against 25,080 existing transactions
    const incomingCsvRows: string[][] = Array.from({ length: 500 }, (_, i) => [
      `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
      i % 2 === 0 ? '-24.00' : `-${(19.99 + (i % 50)).toFixed(2)}`,
      'Food',
      'Groceries',
      `Food merchant #${i % 40}`,
    ]);
    const tCsvStart = performance.now();
    const csvMapped = mapCsvRowsToTransactions(
      incomingCsvRows,
      {
        dateCol: 0,
        amountMode: 'single',
        amountCol: 1,
        debitCol: null,
        creditCol: null,
        categoryCol: 2,
        subcategoryCol: 3,
        notesCol: 4,
      },
      dataset.transactions,
    );
    const csvMs = performance.now() - tCsvStart;
    expect(csvMapped).toHaveLength(500);
    expect(csvMs).toBeLessThan(150);

    // 6. Sync merge benchmark: clone DB, mutate 500 remote rows, and merge into local
    const remoteBytesBase = await client.exportDatabaseBytes({ vacuum: false });
    const remoteClient = createDirectDbClient();
    await remoteClient.init();
    await remoteClient.importDatabaseBytes(remoteBytesBase);

    const syncWatermark = Date.now();
    const remoteEdits: SqlStatement[] = Array.from({ length: 500 }, (_, i) => ({
      sql: `INSERT INTO transactions (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
            VALUES (?, '2026-12-20', 'withdrawal', -15.5, 'cat-food', 'Food', 'Groceries', 'Remote mobile entry', NULL, NULL, 0, ?, ?, NULL)`,
      bind: [`tx-remote-${i}`, syncWatermark + 1000 + i, syncWatermark + 1000 + i],
    }));
    await remoteClient.executeBatch(remoteEdits);
    const remoteBytes = await remoteClient.exportDatabaseBytes({ vacuum: false });

    const tMergeStart = performance.now();
    const mergeRes = await mergeRemoteDatabase(client, remoteBytes, syncWatermark);
    const mergeMs = performance.now() - tMergeStart;
    expect(mergeRes.insertedCount).toBe(500);
    expect(mergeRes.conflicts).toHaveLength(0);
    expect(mergeMs).toBeLessThan(4000);

    // 7. Database maintenance & stats
    const stats = await client.optimizeDatabase({ vacuum: true });
    expect(stats.dbSizeBytes).toBeGreaterThan(0);
    expect(stats.freelistCount).toBe(0);

    console.log(
      `[10-Year Stress Benchmark] seed25k=${seedMs.toFixed(1)}ms | page100=${pageMs.toFixed(1)}ms | filterYM=${filteredMs.toFixed(1)}ms | countYear=${countMs.toFixed(1)}ms | sqlSummary120m=${summaryMs.toFixed(1)}ms | normalize25k=${normMs.toFixed(1)}ms | timeline120m=${timelineMs.toFixed(1)}ms | pivot=${pivotMs.toFixed(1)}ms | recap=${recapMs.toFixed(1)}ms | health=${healthMs.toFixed(1)}ms | csv500x25k=${csvMs.toFixed(1)}ms | merge25k+500=${mergeMs.toFixed(1)}ms | dbSize=${(stats.dbSizeBytes / (1024 * 1024)).toFixed(2)}MB`,
    );

    await remoteClient.close();
    await client.close();
  }, 20_000);
});
