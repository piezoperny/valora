import { describe, expect, it } from 'vitest';
import {
  computeRecapDigest,
  getAvailableRecapPeriods,
} from '../../src/domain/recapDigest';
import type { Transaction } from '../../src/types/models';
import { buildRealisticDataset } from '../fixtures/realisticDataset';

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary: string,
  secondary = '',
): Transaction {
  return {
    id,
    date,
    type: amount >= 0 ? 'deposit' : 'withdrawal',
    amount,
    category_id: null,
    primary_category: primary,
    secondary_category: secondary,
    notes: '',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('recapDigest domain engine', () => {
  it('computes monthly savings rate vs trailing baseline, filters < €25 noise, and ranks top anomalies & top 3 categories', () => {
    const txs: Transaction[] = [
      // Prior 2 months: Income 3000, Food 400, Bills 800, Coffee 20
      makeTx('m1-i', '2026-01-01', 3000, 'Income', 'Salary'),
      makeTx('m1-f', '2026-01-10', -400, 'Food', 'Groceries'),
      makeTx('m1-b', '2026-01-05', -800, 'Bills', 'Rent'),
      makeTx('m1-c', '2026-01-12', -20, 'Coffee', 'Cafe'),

      makeTx('m2-i', '2026-02-01', 3000, 'Income', 'Salary'),
      makeTx('m2-f', '2026-02-10', -400, 'Food', 'Groceries'),
      makeTx('m2-b', '2026-02-05', -800, 'Bills', 'Rent'),
      makeTx('m2-c', '2026-02-12', -20, 'Coffee', 'Cafe'),

      // Target month (2026-03): Income 3000, Bills 800, Food 100 (drop -300), Vacation 600 (spike +600), Coffee 35 (+15 noise, filtered out!)
      makeTx('m3-i', '2026-03-01', 3000, 'Income', 'Salary'),
      makeTx('m3-b', '2026-03-05', -800, 'Bills', 'Rent'),
      makeTx('m3-f', '2026-03-10', -100, 'Food', 'Groceries'),
      makeTx('m3-v', '2026-03-18', -600, 'Vacation', 'Flights'),
      makeTx('m3-c', '2026-03-12', -35, 'Coffee', 'Cafe'),
    ];

    const available = getAvailableRecapPeriods(txs);
    expect(available.latestMonth).toBe('2026-03');
    expect(available.latestYear).toBe('2026');

    const digest = computeRecapDigest({
      granularity: 'month',
      period: '2026-03',
      transactions: txs,
      currentYearMonth: '2026-03',
    });

    expect(digest.isInProgress).toBe(true);
    expect(digest.income).toBe(3000);
    expect(digest.expenses).toBe(1535);
    expect(digest.netSavings).toBe(1465);
    expect(digest.savingsRatePct).toBeCloseTo((1465 / 3000) * 100, 3);
    expect(digest.baselineMonthsUsed).toBe(2);
    expect(digest.baselineAvgExpenses).toBe(1220);

    // Anomalies: Vacation (+600 spike) and Food (-300 drop); Coffee (+15) filtered out as < €25 noise
    expect(digest.anomalies.map((a) => a.primaryCategory)).toEqual([
      'Vacation',
      'Food',
    ]);
    expect(digest.anomalies[0].direction).toBe('spike');
    expect(digest.anomalies[1].direction).toBe('drop');

    // Top 3 expense categories: Bills (800), Vacation (600), Food (100)
    expect(digest.topCategories.map((c) => c.primaryCategory)).toEqual([
      'Bills',
      'Vacation',
      'Food',
    ]);
  });

  it('computes annual recap with YoY comparison against prior year', () => {
    const txs: Transaction[] = [
      makeTx('y1-i', '2025-06-01', 30000, 'Income', 'Salary'),
      makeTx('y1-e', '2025-06-15', -12000, 'Bills', 'Rent'),
      makeTx('y2-i', '2026-06-01', 36000, 'Income', 'Salary'),
      makeTx('y2-e', '2026-06-15', -12000, 'Bills', 'Rent'),
      makeTx('y2-t', '2026-07-01', -2400, 'Vacation', 'Trip'),
    ];

    const annual = computeRecapDigest({
      granularity: 'year',
      period: '2026',
      transactions: txs,
      currentYearMonth: '2027-01',
    });

    expect(annual.isInProgress).toBe(false);
    expect(annual.income).toBe(36000);
    expect(annual.expenses).toBe(14400);
    expect(annual.netSavings).toBe(21600);
    expect(annual.baselineLabel).toBe('vs 2025');
    expect(annual.anomalies[0].primaryCategory).toBe('Vacation');
    expect(annual.anomalies[0].deltaAmount).toBe(2400);
  });

  it('preserves wealth delta Saved + Grown === deltaNetWorth invariant on realisticDataset', () => {
    const data = buildRealisticDataset();
    const digest = computeRecapDigest({
      granularity: 'month',
      period: data.activeYearMonth,
      transactions: data.transactions,
      monthlySnapshots: data.monthlySnapshots,
      accounts: data.accounts,
      holdings: data.holdings,
      accountSnapshots: data.accountSnapshots,
      holdingSnapshots: data.holdingSnapshots,
      holdingTrades: data.holdingTrades,
      currentYearMonth: data.activeYearMonth,
    });

    expect(digest.expenses).toBe(840);
    expect(digest.topCategories.length).toBeGreaterThan(0);
    if (digest.wealth.hasWealthData) {
      expect(digest.wealth.saved + digest.wealth.grown).toBeCloseTo(
        digest.wealth.deltaNetWorth,
        2,
      );
    }
  });
});
