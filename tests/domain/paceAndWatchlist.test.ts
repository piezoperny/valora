import { describe, expect, it } from 'vitest';
import {
  computeCategoriesWatchlist,
  computeSpendingPace,
} from '../../src/domain/paceAndWatchlist';
import type { CategoryBudget, Transaction } from '../../src/types/models';

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary: string,
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    id,
    date,
    type: amount >= 0 ? 'deposit' : 'withdrawal',
    amount,
    category_id: null,
    primary_category: primary,
    secondary_category: '',
    notes: '',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeBudget(
  primary_category: string,
  is_watchlisted: number,
  monthly_budget: number | null,
): CategoryBudget {
  return {
    id: primary_category.toLowerCase(),
    primary_category,
    is_watchlisted,
    monthly_budget,
    sort_order: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('paceAndWatchlist.ts', () => {
  it('computes day-by-day spending pace vs 3-month average and projects month-end spend', () => {
    const txs: Transaction[] = [
      // Trailing 3 months: 2026-01, 2026-02, 2026-03 each have 300 by day 10 and 600 by day 20
      makeTx('j1', '2026-01-05', -300, 'food'),
      makeTx('j2', '2026-01-20', -300, 'food'),
      makeTx('f1', '2026-02-05', -300, 'food'),
      makeTx('f2', '2026-02-20', -300, 'food'),
      makeTx('m1', '2026-03-05', -300, 'food'),
      makeTx('m2', '2026-03-20', -300, 'food'),
      // Active month 2026-04 (30 days): 450 spent by day 10 (asOfDay = 15)
      makeTx('a1', '2026-04-10', -500, 'food'),
      makeTx('a1_ref', '2026-04-12', 50, 'food', { refund_of_tx_id: 'a1' }), // net 450
      makeTx('a_excl', '2026-04-11', -999, 'food', { exclude_from_stats: 1 }),
    ];

    const pace = computeSpendingPace(txs, '2026-04', { asOfDay: 15 });
    expect(pace.daysInMonth).toBe(30);
    expect(pace.asOfDay).toBe(15);
    expect(pace.daysRemaining).toBe(15);
    expect(pace.currentSpentToDate).toBe(450);
    expect(pace.threeMonthAvgAtSameDay).toBe(300);
    expect(pace.pctVsThreeMonthAvg).toBeCloseTo(50, 5); // 450 vs 300 = +50%
    expect(pace.projectedMonthEndSpend).toBeCloseTo(900, 5); // 450/15 * 30
    expect(pace.curve).toHaveLength(31);
    expect(pace.curve[14].currentCumulative).toBe(450);
    expect(pace.curve[15].currentCumulative).toBeNull();
  });

  it('computes Categories Watchlist sparkline, % vs previous period, and budget progress', () => {
    const budgets: CategoryBudget[] = [
      makeBudget('Food', 1, 500),
      makeBudget('Dining Out', 1, 200),
      makeBudget('Ignored', 0, 100),
    ];

    const txs: Transaction[] = [
      makeTx('1', '2026-01-10', -300, 'food'),
      makeTx('2', '2026-02-10', -350, 'food'),
      makeTx('3', '2026-03-10', -400, 'food'),
      makeTx('4', '2026-04-10', -450, 'food'),
      makeTx('5', '2026-03-15', -100, 'dining out'),
      makeTx('6', '2026-04-15', -250, 'dining out'),
    ];

    const items = computeCategoriesWatchlist(txs, budgets, {
      activeYearMonth: '2026-04',
      trailingMonths: 6,
    });

    expect(items).toHaveLength(2);
    const food = items.find((i) => i.primaryCategory === 'Food')!;
    expect(food.sparklineMonths).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
    expect(food.sparklineValues).toEqual([0, 0, 300, 350, 400, 450]);
    expect(food.currentPeriodSpend).toBe(450);
    expect(food.previousPeriodSpend).toBe(400);
    expect(food.pctVsPreviousPeriod).toBeCloseTo(12.5, 5);
    expect(food.budgetProgressPct).toBeCloseTo(90, 5);

    const dining = items.find((i) => i.primaryCategory === 'Dining Out')!;
    expect(dining.budgetProgressPct).toBeCloseTo(125, 5);
  });

  it('divides spending pace trailing average by populatedMonthCount for new users', () => {
    const txs: Transaction[] = [
      // Only 1 trailing month (2026-03) has data; 2026-01 and 2026-02 are empty
      makeTx('m1', '2026-03-05', -300, 'food'),
      makeTx('a1', '2026-04-10', -300, 'food'),
    ];
    const pace = computeSpendingPace(txs, '2026-04', { asOfDay: 15 });
    expect(pace.threeMonthAvgAtSameDay).toBe(300);
    expect(pace.pctVsThreeMonthAvg).toBeCloseTo(0, 5);
    expect(pace.trailingMonthsUsed).toEqual(['2026-03']);
  });

  it('guards NaN asOfDay and clamps out-of-range days like 2026-02-30 into month bounds', () => {
    const txs: Transaction[] = [
      makeTx('f1', '2026-02-10', -200, 'food'),
      makeTx('f2', '2026-02-30', -100, 'food'), // invalid day 30 in 28-day Feb -> clamped to day 28
    ];

    const pace = computeSpendingPace(txs, '2026-02', { asOfDay: Number.NaN });
    expect(pace.daysInMonth).toBe(28);
    expect(pace.asOfDay).toBe(28);
    expect(pace.currentSpentToDate).toBe(300);
    expect(pace.trailingMonthsUsed).toEqual([]);
  });
});
