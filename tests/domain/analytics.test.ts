import { describe, expect, it } from 'vitest';
import {
  addMonthsToYearMonth,
  buildMonthlyRecapMatrix,
  buildNetWorthTimeline,
  computeExpensesBreakdown,
  computeFireMetrics,
  computeRunwayAndProjection,
  parseAnalyticsSettings,
} from '../../src/domain/analytics';
import type {
  Category,
  MonthlySnapshot,
  Transaction,
} from '../../src/types/models';

function makeSnapshot(
  yearMonth: string,
  overrides: Partial<MonthlySnapshot> = {},
): MonthlySnapshot {
  return {
    id: yearMonth,
    year_month: yearMonth,
    total_liquidity: 10000,
    total_stocks: 5000,
    total_net_worth: 15000,
    override_income: null,
    override_expenses: null,
    notes: '',
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary: string,
  secondary = '',
  deletedAt: number | null = null,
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
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: deletedAt,
  };
}

function makeCategory(
  id: string,
  primary: string,
  secondary: string,
  type: 'expense' | 'income' = 'expense',
  sortOrder = 0,
): Category {
  return {
    id,
    primary_name: primary,
    secondary_name: secondary,
    type,
    icon_key: 'category',
    color_hex: '#4CAF82',
    sort_order: sortOrder,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('parseAnalyticsSettings & date helpers', () => {
  it('parses defaults and custom settings safely', () => {
    const defaults = parseAnalyticsSettings();
    expect(defaults).toEqual({
      currencySymbol: '€',
      fireMonthlyTarget: 1400,
      fireDesiredWr: 0.03,
      runwayBurnWindowMonths: 18,
    });

    const custom = parseAnalyticsSettings({
      currency_symbol: '$',
      fire_monthly_target_allowance: '2000',
      fire_desired_wr: '0.04',
      runway_burn_window_months: '12',
    });
    expect(custom).toEqual({
      currencySymbol: '$',
      fireMonthlyTarget: 2000,
      fireDesiredWr: 0.04,
      runwayBurnWindowMonths: 12,
    });
  });

  it('adds months across year boundaries accurately', () => {
    expect(addMonthsToYearMonth('2026-11', 2)).toBe('2027-01');
    expect(addMonthsToYearMonth('2026-01', -1)).toBe('2025-12');
    expect(addMonthsToYearMonth('2026-12', 12)).toBe('2027-12');
  });
});

describe('buildNetWorthTimeline', () => {
  it('merges snapshots and transactions, honors overrides, and computes MoM/YoY & splits', () => {
    const snapshots: MonthlySnapshot[] = [
      makeSnapshot('2025-01', {
        total_liquidity: 8000,
        total_stocks: 2000,
        total_net_worth: 10000,
        override_income: 2000,
        override_expenses: 1200,
      }),
      makeSnapshot('2025-02', {
        total_liquidity: 8500,
        total_stocks: 2500,
        total_net_worth: 11000,
      }),
      makeSnapshot('2026-01', {
        total_liquidity: 12000,
        total_stocks: 8000,
        total_net_worth: 20000,
      }),
      makeSnapshot('2026-02', {
        total_liquidity: 12500,
        total_stocks: 9500,
        total_net_worth: 22000,
        deleted_at_ms: 9999, // soft-deleted, must be ignored
      }),
    ];

    const transactions: Transaction[] = [
      // 2025-01 has transactions too, but override_income/override_expenses must win
      makeTx('t1', '2025-01-10', -500, 'food', 'groceries'),
      // 2025-02 uses transactions
      makeTx('t2', '2025-02-01', 3000, 'income', 'salary'),
      makeTx('t3', '2025-02-05', -900, 'bills', 'rent/mortgage'),
      makeTx('t4', '2025-02-06', -300, 'food', 'groceries'),
      makeTx('t_del', '2025-02-07', -9999, 'food', 'groceries', 1234), // ignored
      // 2026-01 uses transactions
      makeTx('t5', '2026-01-01', 2500, 'income', 'salary'),
      makeTx('t6', '2026-01-15', -1000, 'bills', 'rent/mortgage'),
    ];

    const timeline = buildNetWorthTimeline(snapshots, transactions);
    expect(timeline).toHaveLength(3);

    // 2025-01
    expect(timeline[0].yearMonth).toBe('2025-01');
    expect(timeline[0].income).toBe(2000);
    expect(timeline[0].expenses).toBe(1200);
    expect(timeline[0].savings).toBe(800);
    expect(timeline[0].savingsRatePct).toBeCloseTo(40, 5);
    expect(timeline[0].isOverrideIncome).toBe(true);
    expect(timeline[0].isOverrideExpenses).toBe(true);
    expect(timeline[0].momChange).toBeNull();
    expect(timeline[0].yoyChange).toBeNull();
    expect(timeline[0].stocksPct).toBeCloseTo(20, 5);
    expect(timeline[0].liquidityPct).toBeCloseTo(80, 5);

    // 2025-02
    expect(timeline[1].income).toBe(3000);
    expect(timeline[1].expenses).toBe(1200);
    expect(timeline[1].savings).toBe(1800);
    expect(timeline[1].savingsRatePct).toBeCloseTo(60, 5);
    expect(timeline[1].momChange).toBe(1000);
    expect(timeline[1].momChangePct).toBeCloseTo(10, 5);
    expect(timeline[1].yoyChange).toBeNull();

    // 2026-01: YoY compares against 2025-01 (even though months were non-contiguous)
    expect(timeline[2].yearMonth).toBe('2026-01');
    expect(timeline[2].momChange).toBe(9000);
    expect(timeline[2].yoyChange).toBe(10000);
    expect(timeline[2].yoyChangePct).toBeCloseTo(100, 5);
    expect(timeline[2].stocksPct).toBeCloseTo(40, 5);
    expect(timeline[2].liquidityPct).toBeCloseTo(60, 5);
  });

  it('computes 12-month moving average expenses starting at month 12', () => {
    const snapshots: MonthlySnapshot[] = [];
    for (let m = 1; m <= 14; m++) {
      const ym = `2025-${String(m).padStart(2, '0')}`;
      const normalizedYm = m <= 12 ? ym : `2026-${String(m - 12).padStart(2, '0')}`;
      snapshots.push(
        makeSnapshot(normalizedYm, {
          total_net_worth: 10000 + m * 500,
          override_income: 2000,
          override_expenses: m * 100, // 100, 200, ..., 1400
        }),
      );
    }

    const timeline = buildNetWorthTimeline(snapshots, []);
    for (let i = 0; i < 11; i++) {
      expect(timeline[i].movingAvg12m).toBeNull();
    }
    // Month 12 (idx 11): avg(100..1200) = 650
    expect(timeline[11].movingAvg12m).toBeCloseTo(650, 6);
    // Month 13 (idx 12): avg(200..1300) = 750
    expect(timeline[12].movingAvg12m).toBeCloseTo(750, 6);
    // Month 14 (idx 13): avg(300..1400) = 850
    expect(timeline[13].movingAvg12m).toBeCloseTo(850, 6);
  });
});

describe('computeRunwayAndProjection', () => {
  it('computes 18M non-zero burn avg, runway months, and 12M no-income projection', () => {
    // Build 22 months: 20 with expenses = 1500, and 2 trailing/interleaved zero-expense months
    const snapshots: MonthlySnapshot[] = [];
    for (let i = 0; i < 20; i++) {
      const ym = addMonthsToYearMonth('2025-01', i);
      snapshots.push(
        makeSnapshot(ym, {
          total_net_worth: 30000,
          override_income: 2000,
          // First 2 months = 1000, next 18 non-zero months = 1600
          override_expenses: i < 2 ? 1000 : 1600,
        }),
      );
    }
    // Add a zero-expense month (e.g. 2026-09 with 0 expenses and 33980.25 NW)
    snapshots.push(
      makeSnapshot('2026-09', {
        total_net_worth: 33980.25,
        override_income: 0,
        override_expenses: 0,
      }),
    );

    const timeline = buildNetWorthTimeline(snapshots, []);
    const runway = computeRunwayAndProjection(timeline, {
      asOfYearMonth: '2026-09',
      burnWindowMonths: 18,
    });

    // Last 18 non-zero expense months are all 1600 (skips 2026-09=0 and the oldest 2=1000)
    expect(runway.avgBurn18m).toBeCloseTo(1600, 6);
    expect(runway.burnWindowUsed).toBe(18);
    expect(runway.currentNetWorth).toBeCloseTo(33980.25, 2);
    expect(runway.runwayMonths).toBeCloseTo(33980.25 / 1600, 6);
    expect(runway.projection12m).toHaveLength(12);
    expect(runway.projection12m[0]).toEqual({
      yearMonth: '2026-10',
      projectedNetWorth: 33980.25 - 1600,
    });
    expect(runway.projection12m[11]).toEqual({
      yearMonth: '2027-09',
      projectedNetWorth: 33980.25 - 12 * 1600,
    });
  });
});

describe('computeExpensesBreakdown', () => {
  const txs: Transaction[] = [
    makeTx('1', '2026-01-10', -100, 'food', 'groceries'),
    makeTx('2', '2026-01-15', -50, 'dining out', 'dining out'),
    makeTx('3', '2026-02-05', -200, 'food', 'groceries'),
    makeTx('4', '2026-02-20', -150, 'bills', 'utilites'),
    makeTx('5', '2025-12-01', -400, 'vacation', 'accomodation'),
    makeTx('6', '2026-01-25', 2500, 'income', 'salary'), // deposit ignored
    makeTx('7', '2026-01-26', -500, 'food', 'groceries', 12345), // deleted ignored
  ];

  it('aggregates by YYYY-MM', () => {
    const res = computeExpensesBreakdown(txs, '2026-01');
    expect(res.totalExpenses).toBe(150);
    expect(res.transactionCount).toBe(2);
    expect(res.categories[0].primaryCategory).toBe('food');
    expect(res.categories[0].amount).toBe(100);
    expect(res.categories[0].percentage).toBeCloseTo(66.6667, 3);
    expect(res.categories[1].primaryCategory).toBe('dining out');
    expect(res.categories[1].amount).toBe(50);
  });

  it('aggregates by whole year YYYY', () => {
    const res = computeExpensesBreakdown(txs, '2026');
    expect(res.totalExpenses).toBe(500);
    expect(res.categories.map((c) => c.primaryCategory)).toEqual([
      'food',
      'bills',
      'dining out',
    ]);
    expect(res.categories[0].amount).toBe(300);
    expect(res.categories[0].percentage).toBeCloseTo(60, 5);
  });

  it('aggregates across ALL', () => {
    const res = computeExpensesBreakdown(txs, 'ALL');
    expect(res.totalExpenses).toBe(900);
    expect(res.categories[0].primaryCategory).toBe('vacation');
    expect(res.categories[0].amount).toBe(400);
  });
});

describe('buildMonthlyRecapMatrix', () => {
  it('builds Category x Month grid with abs(SUMIFS) and totals', () => {
    const categories: Category[] = [
      makeCategory('c1', 'Food', 'groceries', 'expense', 1),
      makeCategory('c2', 'Bills', 'rent/mortgage', 'expense', 2),
      makeCategory('c3', 'Income', 'salary', 'income', 3),
    ];
    const txs: Transaction[] = [
      makeTx('1', '2026-01-05', -120, 'food', 'groceries'),
      makeTx('2', '2026-01-12', -80, 'Food', 'groceries'), // case-insensitive
      makeTx('3', '2026-02-01', -700, 'bills', 'rent/mortgage'),
      makeTx('4', '2026-01-28', 2200, 'income', 'salary'),
    ];

    const matrix = buildMonthlyRecapMatrix(txs, categories, { year: '2026' });
    expect(matrix.months).toHaveLength(12);
    expect(matrix.cells['Food']['2026-01']).toBe(200);
    expect(matrix.cells['Food']['2026-02']).toBe(0);
    expect(matrix.cells['Bills']['2026-02']).toBe(700);
    expect(matrix.cells['Income']['2026-01']).toBe(2200);
    expect(matrix.totalByCategory['Food']).toBe(200);
    expect(matrix.totalByMonth['2026-01']).toBe(2400);
    expect(matrix.totalByMonth['2026-02']).toBe(700);
    expect(matrix.grandTotal).toBe(3100);
  });
});

describe('computeFireMetrics', () => {
  it('computes €1,400 @ 3% = €560,000 FU Number and Safe Allowance', () => {
    const timeline = buildNetWorthTimeline(
      [
        makeSnapshot('2026-01', { total_net_worth: 21980.25 }),
        makeSnapshot('2026-02', { total_net_worth: 22980.25 }),
        makeSnapshot('2026-03', { total_net_worth: 23980.25 }),
        makeSnapshot('2026-12', { total_net_worth: 33980.25 }),
      ],
      [],
    );

    const fire = computeFireMetrics({
      currentNw: 33980.25,
      monthlyTarget: 1400,
      desiredWr: 0.03,
      timeline,
      asOfYearMonth: '2026-12',
    });

    expect(fire.yearlyTarget).toBe(16800);
    expect(fire.fuNumber).toBe(560000);
    expect(fire.fiProgressPct).toBeCloseTo((33980.25 / 560000) * 100, 6);
    expect(fire.remainingToFi).toBeCloseTo(526019.75, 2);

    // Safe allowance
    expect(fire.currentSafeAllowance.yearly).toBeCloseTo(33980.25 * 0.03, 6);
    expect(fire.currentSafeAllowance.monthly).toBeCloseTo(
      (33980.25 * 0.03) / 12,
      6,
    );
    expect(fire.currentSafeAllowance.daily).toBeCloseTo(
      (33980.25 * 0.03) / 365,
      6,
    );

    // Current WR & Years of Expenses
    expect(fire.currentWr).toBeCloseTo(16800 / 33980.25, 6);
    expect(fire.yearsOfExpenses).toBeCloseTo(33980.25 / 16800, 6);

    // Pace & Months left: momChanges are 1000, 1000, 10000 -> avg = 4000/mo
    expect(fire.avgMonthlyNwChange).toBeCloseTo(4000, 6);
    expect(fire.monthsLeft).toBe(Math.ceil(526019.75 / 4000));
    expect(fire.fireDate).toBe(
      addMonthsToYearMonth('2026-12', fire.monthsLeft!),
    );
  });

  it('handles already-FI and zero/negative pace edge cases', () => {
    const reached = computeFireMetrics({
      currentNw: 600000,
      monthlyTarget: 1400,
      desiredWr: 0.03,
      asOfYearMonth: '2026-12',
    });
    expect(reached.monthsLeft).toBe(0);
    expect(reached.fireDate).toBe('2026-12');
    expect(reached.remainingToFi).toBe(0);

    const stalled = computeFireMetrics({
      currentNw: 50000,
      monthlyTarget: 1400,
      desiredWr: 0.03,
      timeline: buildNetWorthTimeline(
        [
          makeSnapshot('2026-11', { total_net_worth: 52000 }),
          makeSnapshot('2026-12', { total_net_worth: 50000 }),
        ],
        [],
      ),
    });
    expect(stalled.monthsLeft).toBeNull();
    expect(stalled.fireDate).toBeNull();
  });
});
