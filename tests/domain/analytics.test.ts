import { describe, expect, it } from 'vitest';
import {
  addMonthsToYearMonth,
  buildMonthlyRecapMatrix,
  buildNetWorthTimeline,
  computeCompoundProjection,
  computeExpensesBreakdown,
  computeFireMetrics,
  computeNetWorthGrowthProjection12m,
  computeRunwayAndProjection,
  filterEffectiveTimeline,
  parseAnalyticsSettings,
  type WealthTimelineInputs,
} from '../../src/domain/analytics';
import type {
  Account,
  AccountSnapshot,
  Category,
  Holding,
  HoldingSnapshot,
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
    override_income: null,
    override_expenses: null,
    notes: '',
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeAccount(
  id: string,
  name: string,
  overrides: Partial<Account> = {},
): Account {
  return {
    id,
    name,
    group_type: 'cash_liquidity',
    is_liability: 0,
    country_code: 'IT',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeHolding(
  id: string,
  symbol: string,
  overrides: Partial<Holding> = {},
): Holding {
  return {
    id,
    symbol,
    quote_ticker: symbol,
    exchange_label: 'XETRA',
    name: `${symbol} ETF`,
    asset_class: 'etf',
    portfolio_group: 'Core Portfolio',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeAccSnap(
  yearMonth: string,
  accountId: string,
  balance: number,
): AccountSnapshot {
  return {
    id: `${yearMonth}:${accountId}`,
    year_month: yearMonth,
    account_id: accountId,
    balance,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeHoldSnap(
  yearMonth: string,
  holdingId: string,
  shares: number,
  unitPrice: number,
): HoldingSnapshot {
  return {
    id: `${yearMonth}:${holdingId}`,
    year_month: yearMonth,
    holding_id: holdingId,
    shares,
    unit_price: unitPrice,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary: string,
  secondary = '',
  overrides: Partial<Transaction> = {},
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
    ...overrides,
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

function buildSimpleWealth(
  entries: Array<{
    ym: string;
    liquidity?: number;
    stocks?: number;
    otherAsset?: number;
    liability?: number;
  }>,
): WealthTimelineInputs {
  const cashAcc = makeAccount('acc_cash', 'Checking', { group_type: 'cash_liquidity' });
  const realAcc = makeAccount('acc_re', 'Apartment', { group_type: 'real_estate' });
  const loanAcc = makeAccount('acc_loan', 'Mortgage', {
    group_type: 'loan',
    is_liability: 1,
  });
  const etf = makeHolding('hold_etf', 'VWCE');

  const accountSnapshots: AccountSnapshot[] = [];
  const holdingSnapshots: HoldingSnapshot[] = [];

  for (const e of entries) {
    if (e.liquidity !== undefined) {
      accountSnapshots.push(makeAccSnap(e.ym, cashAcc.id, e.liquidity));
    }
    if (e.otherAsset !== undefined) {
      accountSnapshots.push(makeAccSnap(e.ym, realAcc.id, e.otherAsset));
    }
    if (e.liability !== undefined) {
      accountSnapshots.push(makeAccSnap(e.ym, loanAcc.id, e.liability));
    }
    if (e.stocks !== undefined) {
      holdingSnapshots.push(makeHoldSnap(e.ym, etf.id, 1, e.stocks));
    }
  }

  return {
    accounts: [cashAcc, realAcc, loanAcc],
    holdings: [etf],
    accountSnapshots,
    holdingSnapshots,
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
  it('computes v2 wealth, honors overrides, splits, refunds, exclusions, and MoM/YoY', () => {
    const snapshots: MonthlySnapshot[] = [
      makeSnapshot('2025-01', {
        override_income: 2000,
        override_expenses: 1200,
      }),
      makeSnapshot('2025-02'),
      makeSnapshot('2026-01'),
      makeSnapshot('2026-02', {
        deleted_at_ms: 9999, // soft-deleted, must be ignored
      }),
    ];

    const wealth = buildSimpleWealth([
      { ym: '2025-01', liquidity: 8000, stocks: 2000 },
      { ym: '2025-02', liquidity: 8500, stocks: 2500 },
      { ym: '2026-01', liquidity: 12000, stocks: 8000, otherAsset: 5000, liability: 5000 },
      { ym: '2026-02', liquidity: 12500, stocks: 9500 },
    ]);

    const transactions: Transaction[] = [
      // 2025-01 has transactions too, but override_income/override_expenses must win
      makeTx('t1', '2025-01-10', -500, 'food', 'groceries'),
      // 2025-02 uses transactions (including split, refund, and excluded tx)
      makeTx('t2', '2025-02-01', 3000, 'income', 'salary'),
      makeTx('t3', '2025-02-05', -900, 'bills', 'rent/mortgage'),
      // Split parent (-300) + 2 children (-200, -100) => must NOT double-count -300
      makeTx('t_sp', '2025-02-06', -300, 'food', '', { type: 'split_parent' }),
      makeTx('t_c1', '2025-02-06', -200, 'food', 'groceries', { parent_tx_id: 't_sp' }),
      makeTx('t_c2', '2025-02-06', -100, 'food', 'household', { parent_tx_id: 't_sp' }),
      // Excluded tx => ignored
      makeTx('t_excl', '2025-02-07', -5000, 'food', 'groceries', { exclude_from_stats: 1 }),
      // Deleted tx => ignored
      makeTx('t_del', '2025-02-07', -9999, 'food', 'groceries', { deleted_at_ms: 1234 }),
      // 2026-01: expense -1200 with +200 refund => net expense 1000, income 2500 (refund not counted as income)
      makeTx('t5', '2026-01-01', 2500, 'income', 'salary'),
      makeTx('t6', '2026-01-15', -1200, 'bills', 'rent/mortgage'),
      makeTx('t6_ref', '2026-01-20', 200, 'bills', 'rent/mortgage', { refund_of_tx_id: 't6' }),
    ];

    const timeline = buildNetWorthTimeline(snapshots, transactions, wealth);
    expect(timeline).toHaveLength(3);

    // 2025-01
    expect(timeline[0].yearMonth).toBe('2025-01');
    expect(timeline[0].income).toBe(2000);
    expect(timeline[0].expenses).toBe(1200);
    expect(timeline[0].savings).toBe(800);
    expect(timeline[0].savingsRatePct).toBeCloseTo(40, 5);
    expect(timeline[0].isOverrideIncome).toBe(true);
    expect(timeline[0].isOverrideExpenses).toBe(true);
    expect(timeline[0].totalNetWorth).toBe(10000);
    expect(timeline[0].momChange).toBeNull();
    expect(timeline[0].yoyChange).toBeNull();
    expect(timeline[0].stocksPct).toBeCloseTo(20, 5);
    expect(timeline[0].liquidityPct).toBeCloseTo(80, 5);

    // 2025-02
    expect(timeline[1].income).toBe(3000);
    expect(timeline[1].expenses).toBe(1200);
    expect(timeline[1].savings).toBe(1800);
    expect(timeline[1].savingsRatePct).toBeCloseTo(60, 5);
    expect(timeline[1].totalNetWorth).toBe(11000);
    expect(timeline[1].momChange).toBe(1000);
    expect(timeline[1].momChangePct).toBeCloseTo(10, 5);
    expect(timeline[1].yoyChange).toBeNull();

    // 2026-01: assets = 12000 + 8000 + 5000 = 25000, liabilities = 5000 => NW = 20000
    expect(timeline[2].yearMonth).toBe('2026-01');
    expect(timeline[2].income).toBe(2500);
    expect(timeline[2].expenses).toBe(1000);
    expect(timeline[2].totalOtherAssets).toBe(5000);
    expect(timeline[2].totalLiabilities).toBe(5000);
    expect(timeline[2].totalAssets).toBe(25000);
    expect(timeline[2].totalNetWorth).toBe(20000);
    // Strict calendar MoM: 2025-12 is missing before 2026-01 -> momChange is null
    expect(timeline[2].momChange).toBeNull();
    expect(timeline[2].yoyChange).toBe(10000);
    expect(timeline[2].yoyChangePct).toBeCloseTo(100, 5);
  });

  it('computes 12-month moving average expenses starting at month 12', () => {
    const snapshots: MonthlySnapshot[] = [];
    const wealthEntries: Array<{ ym: string; liquidity: number }> = [];
    for (let m = 1; m <= 14; m++) {
      const ym = m <= 12
        ? `2025-${String(m).padStart(2, '0')}`
        : `2026-${String(m - 12).padStart(2, '0')}`;
      snapshots.push(
        makeSnapshot(ym, {
          override_income: 2000,
          override_expenses: m * 100,
        }),
      );
      wealthEntries.push({ ym, liquidity: 10000 + m * 500 });
    }

    const timeline = buildNetWorthTimeline(snapshots, [], buildSimpleWealth(wealthEntries));
    for (let i = 0; i < 11; i++) {
      expect(timeline[i].movingAvg12m).toBeNull();
    }
    expect(timeline[11].movingAvg12m).toBeCloseTo(650, 6);
    expect(timeline[12].movingAvg12m).toBeCloseTo(750, 6);
    expect(timeline[13].movingAvg12m).toBeCloseTo(850, 6);
  });
});

describe('computeRunwayAndProjection', () => {
  it('computes 18M non-zero burn avg, runway months, and 12M no-income projection', () => {
    const snapshots: MonthlySnapshot[] = [];
    const wealthEntries: Array<{ ym: string; liquidity: number }> = [];
    for (let i = 0; i < 20; i++) {
      const ym = addMonthsToYearMonth('2025-01', i);
      snapshots.push(
        makeSnapshot(ym, {
          override_income: 2000,
          override_expenses: i < 2 ? 1000 : 1600,
        }),
      );
      wealthEntries.push({ ym, liquidity: 30000 });
    }
    snapshots.push(
      makeSnapshot('2026-09', {
        override_income: 0,
        override_expenses: 0,
      }),
    );
    wealthEntries.push({ ym: '2026-09', liquidity: 33980.25 });

    const timeline = buildNetWorthTimeline(snapshots, [], buildSimpleWealth(wealthEntries));
    const runway = computeRunwayAndProjection(timeline, {
      asOfYearMonth: '2026-09',
      burnWindowMonths: 18,
    });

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
    makeTx('3', '2026-02-05', -250, 'food', 'groceries'),
    makeTx('3_ref', '2026-02-08', 50, 'food', 'groceries', { refund_of_tx_id: '3' }),
    makeTx('4', '2026-02-20', -150, 'bills', 'utilites'),
    makeTx('5', '2025-12-01', -400, 'vacation', 'accomodation'),
    makeTx('6', '2026-01-25', 2500, 'income', 'salary'),
    makeTx('7', '2026-01-26', -500, 'food', 'groceries', { deleted_at_ms: 12345 }),
    makeTx('8', '2026-01-27', -900, 'food', 'groceries', { exclude_from_stats: 1 }),
  ];

  it('aggregates by YYYY-MM', () => {
    const res = computeExpensesBreakdown(txs, '2026-01');
    expect(res.totalExpenses).toBe(150);
    expect(res.transactionCount).toBe(2);
    expect(res.categories[0].primaryCategory).toBe('food');
    expect(res.categories[0].amount).toBe(100);
    expect(res.categories[0].percentage).toBeCloseTo(66.6667, 3);
  });

  it('aggregates by whole year YYYY with refund netting', () => {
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
  it('builds Category x Month grid with splits, refunds, and exclusions honored', () => {
    const categories: Category[] = [
      makeCategory('c1', 'Food', 'groceries', 'expense', 1),
      makeCategory('c2', 'Bills', 'rent/mortgage', 'expense', 2),
      makeCategory('c3', 'Income', 'salary', 'income', 3),
    ];
    const txs: Transaction[] = [
      makeTx('1', '2026-01-05', -120, 'food', 'groceries'),
      makeTx('2', '2026-01-12', -80, 'Food', 'groceries'),
      makeTx('3', '2026-02-01', -750, 'bills', 'rent/mortgage'),
      makeTx('3_ref', '2026-02-03', 50, 'bills', 'rent/mortgage', { refund_of_tx_id: '3' }),
      makeTx('4', '2026-01-28', 2200, 'income', 'salary'),
      makeTx('5', '2026-01-29', -999, 'food', 'groceries', { exclude_from_stats: 1 }),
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

describe('computeFireMetrics & Multi-Tier FIRE + Honest Projection', () => {
  it('computes €1,400 @ 3% = €560,000 Regular FU, Lean/Coast/Fat tiers, Milestones, and Pace', () => {
    const snapshots = [
      makeSnapshot('2025-12', { override_income: 5000, override_expenses: 1000 }),
      makeSnapshot('2026-01', { override_income: 5000, override_expenses: 1000 }),
      makeSnapshot('2026-02', { override_income: 5000, override_expenses: 1000 }),
      makeSnapshot('2026-03', { override_income: 5000, override_expenses: 1000 }),
      makeSnapshot('2026-12', { override_income: 5000, override_expenses: 1000 }),
    ];
    const wealth = buildSimpleWealth([
      { ym: '2025-12', liquidity: 10000 },
      { ym: '2026-01', liquidity: 21980.25 },
      { ym: '2026-02', liquidity: 22980.25 },
      { ym: '2026-03', liquidity: 23980.25 },
      { ym: '2026-12', liquidity: 33980.25 },
    ]);
    const timeline = buildNetWorthTimeline(snapshots, [], wealth);

    const fire = computeFireMetrics({
      currentNw: 33980.25,
      monthlyTarget: 1400,
      desiredWr: 0.03,
      timeline,
      asOfYearMonth: '2026-12',
      annualRealReturn: 0.05,
      yearsToRetirement: 20,
    });

    expect(fire.yearlyTarget).toBe(16800);
    expect(fire.fuNumber).toBe(560000);
    expect(fire.tiers.lean.fuNumber).toBeCloseTo(420000, 2);
    expect(fire.tiers.regular.fuNumber).toBeCloseTo(560000, 2);
    expect(fire.tiers.fat.fuNumber).toBeCloseTo(840000, 2);
    expect(fire.tiers.coast.coastNumber).toBeCloseTo(
      560000 / Math.pow(1.05, 20),
      2,
    );
    expect(fire.tiers.coast.isCoastReached).toBe(false);

    // Milestones: 10% = 56,000 is next milestone
    expect(fire.milestones).toHaveLength(5);
    expect(fire.nextMilestone?.thresholdPct).toBe(10);
    expect(fire.nextMilestone?.targetAmount).toBe(56000);
    expect(fire.nextMilestone?.isReached).toBe(false);

    // On pace vs 12M ago (2025-12 = 10000, 2026-12 = 33980.25)
    expect(fire.onPaceVs12mAgo.nw12mAgo).toBe(10000);
    expect(fire.onPaceVs12mAgo.delta12m).toBeCloseTo(23980.25, 2);
    expect(fire.onPaceVs12mAgo.status).toBe('behind'); // avg momChange = (11980.25+1000+1000+10000)/4 = 5995.06 * 12

    // Honest Compound Projection for 5, 10, 20, 30 years
    expect(fire.compoundProjection).toHaveLength(4);
    expect(fire.compoundProjection.map((h) => h.years)).toEqual([5, 10, 20, 30]);
    expect(fire.compoundProjection[0].projectedNetWorth).toBeGreaterThan(33980.25);
  });

  it('computes honest compound projection with 0% and 5% real return accurately', () => {
    const zeroReturn = computeCompoundProjection({
      currentNw: 10000,
      avgMonthlySavings: 1000,
      annualRealReturn: 0,
      horizons: [5, 10],
    });
    expect(zeroReturn[0].projectedNetWorth).toBeCloseTo(10000 + 60 * 1000, 6);
    expect(zeroReturn[0].totalGrowth).toBeCloseTo(0, 6);

    const fivePct = computeCompoundProjection({
      currentNw: 10000,
      avgMonthlySavings: 1000,
      annualRealReturn: 0.05,
      horizons: [10],
    });
    expect(fivePct[0].totalContributions).toBe(120000);
    expect(fivePct[0].totalGrowth).toBeGreaterThan(0);
    expect(fivePct[0].projectedNetWorth).toBeCloseTo(
      10000 + fivePct[0].totalContributions + fivePct[0].totalGrowth,
      6,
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
    expect(reached.nextMilestone).toBeNull();
  });

  it('falls back currentNw to timeline end, guards annualRealReturn <= -1, and returns nextMilestone: null when fuNumber <= 0', () => {
    const snapshots = [
      makeSnapshot('2026-01', { override_income: 3000, override_expenses: 1000 }),
      makeSnapshot('2026-02', { override_income: 3000, override_expenses: 1000 }),
    ];
    const wealth = buildSimpleWealth([
      { ym: '2026-01', liquidity: 20000 },
      { ym: '2026-02', liquidity: 25000 },
    ]);
    const timeline = buildNetWorthTimeline(snapshots, [], wealth);

    const fromTimeline = computeFireMetrics({
      timeline,
      monthlyTarget: 1000,
      desiredWr: 0.04,
      annualRealReturn: -1.0,
      yearsToRetirement: 20,
    });
    expect(fromTimeline.currentNw).toBe(25000);
    expect(fromTimeline.tiers.coast.coastNumber).toBe(0);
    expect(Number.isFinite(fromTimeline.tiers.coast.coastNumber)).toBe(true);

    const zeroWr = computeFireMetrics({
      currentNw: 100000,
      monthlyTarget: 2000,
      desiredWr: 0,
    });
    expect(zeroWr.fuNumber).toBe(0);
    expect(zeroWr.nextMilestone).toBeNull();
  });

  it('uses latest timeline month in computeRunwayAndProjection even when net worth is negative', () => {
    const snapshots = [
      makeSnapshot('2026-01', { override_income: 2000, override_expenses: 1000 }),
      makeSnapshot('2026-02', { override_income: 2000, override_expenses: 1000 }),
    ];
    const wealth = buildSimpleWealth([
      { ym: '2026-01', liquidity: 3000 },
      { ym: '2026-02', liquidity: 1000, liability: 5000 }, // NW = -4000
    ]);
    const timeline = buildNetWorthTimeline(snapshots, [], wealth);

    const runway = computeRunwayAndProjection(timeline);
    expect(runway.asOfYearMonth).toBe('2026-02');
    expect(runway.currentNetWorth).toBe(-4000);
  });

  it('filterEffectiveTimeline caps future empty snapshots and computeNetWorthGrowthProjection12m projects growth', () => {
    const snapshots = [
      makeSnapshot('2026-10', { override_income: 3000, override_expenses: 1500 }),
      makeSnapshot('2026-11', { override_income: 3000, override_expenses: 1500 }),
      makeSnapshot('2027-03'), // future empty snapshot stub
    ];
    const wealth = buildSimpleWealth([
      { ym: '2026-10', liquidity: 30000 },
      { ym: '2026-11', liquidity: 32913 },
    ]);
    const raw = buildNetWorthTimeline(snapshots, [], wealth);
    const effective = filterEffectiveTimeline(raw, '2026-12');

    expect(effective.map((p) => p.yearMonth)).toEqual(['2026-10', '2026-11']);
    expect(effective[effective.length - 1].totalNetWorth).toBe(32913);

    const proj = computeNetWorthGrowthProjection12m(effective);
    expect(proj).toHaveLength(12);
    expect(proj[0].yearMonth).toBe('2026-12');
    expect(proj[0].projectedNetWorth).toBeGreaterThan(32913);
    expect(proj[11].projectedNetWorth).toBeGreaterThan(proj[0].projectedNetWorth);

    // FIRE still projects when avgMonthlyNwChange <= 0 using compound growth
    const fire = computeFireMetrics({
      currentNw: 32913,
      monthlyTarget: 1400,
      desiredWr: 0.03,
      avgMonthlySavings: 1000,
      annualRealReturn: 0.05,
    });
    expect(fire.monthsLeft).not.toBeNull();
    expect(fire.monthsLeft!).toBeGreaterThan(0);
  });

  it('includes archived accounts/holdings in buildNetWorthTimeline and compares onPaceVs12mAgo against expected trajectory', () => {
    const snapshots = [
      makeSnapshot('2025-01', { override_income: 3000, override_expenses: 2000 }),
      makeSnapshot('2026-01', { override_income: 3000, override_expenses: 2000 }),
    ];
    const archivedAcc = {
      id: 'a-arch',
      name: 'Old Bank',
      group_type: 'cash_liquidity' as const,
      is_liability: 0,
      country_code: 'IT',
      currency: 'EUR',
      metadata_json: '{}',
      sort_order: 0,
      is_archived: 1,
      updated_at_ms: 1,
      deleted_at_ms: null,
    };
    const timeline = buildNetWorthTimeline(snapshots, [], {
      accounts: [archivedAcc],
      holdings: [],
      accountSnapshots: [
        { id: '2025-01:a-arch', year_month: '2025-01', account_id: 'a-arch', balance: 5000, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-01:a-arch', year_month: '2026-01', account_id: 'a-arch', balance: 25000, updated_at_ms: 1, deleted_at_ms: null },
      ],
      holdingSnapshots: [],
    });
    expect(timeline[0].totalNetWorth).toBe(5000);
    expect(timeline[1].totalNetWorth).toBe(25000);

    // 12M delta = 20000 vs expected with effective monthly rate r_m = (1.05)^(1/12) - 1:
    // 5000 * (1.05 - 1) + 1000 * ((1.05 - 1) / r_m) ≈ 250 + 12272.58 = 12522.58 -> ahead
    const fire = computeFireMetrics({
      timeline,
      monthlyTarget: 1400,
      desiredWr: 0.03,
      annualRealReturn: 0.05,
      asOfYearMonth: '2026-01',
    });
    expect(fire.onPaceVs12mAgo.status).toBe('ahead');
    expect(fire.onPaceVs12mAgo.expectedDelta12m).toBeCloseTo(12522.58, 1);
  });

  it('returns empty/zero results when asOfYearMonth precedes timeline start (never jumps to future)', () => {
    const snapshots = [
      makeSnapshot('2026-06', { override_income: 4000, override_expenses: 2000 }),
      makeSnapshot('2026-07', { override_income: 4000, override_expenses: 2000 }),
    ];
    const wealth = buildSimpleWealth([
      { ym: '2026-06', liquidity: 50000 },
      { ym: '2026-07', liquidity: 60000 },
    ]);
    const timeline = buildNetWorthTimeline(snapshots, [], wealth);

    const runway = computeRunwayAndProjection(timeline, { asOfYearMonth: '2025-12' });
    expect(runway.asOfYearMonth).toBeNull();
    expect(runway.currentNetWorth).toBe(0);
    expect(runway.projection12m).toEqual([]);

    const growth = computeNetWorthGrowthProjection12m(timeline, { asOfYearMonth: '2025-12' });
    expect(growth).toEqual([]);

    const fire = computeFireMetrics({
      timeline,
      asOfYearMonth: '2025-12',
      monthlyTarget: 1500,
      desiredWr: 0.04,
    });
    expect(fire.currentNw).toBe(0);
    expect(fire.avgMonthlySavings).toBe(0);
    expect(fire.onPaceVs12mAgo.status).toBe('insufficient_data');
  });

  it('unifies avgMonthlySavings across active cashflow months and achieves exact Coast FIRE convergence with effective monthly rate', () => {
    // 2 active cashflow months (+2000 savings each) + 2 empty months (0/0) -> avgMonthlySavings = 2000 (not 1000)
    const snapshots = [
      makeSnapshot('2026-01', { override_income: 3000, override_expenses: 1000 }),
      makeSnapshot('2026-02', { override_income: 0, override_expenses: 0 }),
      makeSnapshot('2026-03', { override_income: 3000, override_expenses: 1000 }),
      makeSnapshot('2026-04', { override_income: 0, override_expenses: 0 }),
    ];
    const wealth = buildSimpleWealth([
      { ym: '2026-01', liquidity: 10000 },
      { ym: '2026-02', liquidity: 10000 },
      { ym: '2026-03', liquidity: 12000 },
      { ym: '2026-04', liquidity: 12000 },
    ]);
    const timeline = buildNetWorthTimeline(snapshots, [], wealth);

    const fire = computeFireMetrics({
      timeline,
      monthlyTarget: 1000,
      desiredWr: 0.04,
      annualRealReturn: 0.05,
    });
    expect(fire.avgMonthlySavings).toBe(2000);

    // Exact Coast FIRE net worth with avgMonthlySavings = 0 reaches fuNumber in exact yearsToRetirement * 12 months
    const yearsToRetirement = 20;
    const annualRealReturn = 0.05;
    const fuNumber = (1400 * 12) / 0.03; // 560,000
    const exactCoastNw = fuNumber / Math.pow(1 + annualRealReturn, yearsToRetirement);

    const coastFire = computeFireMetrics({
      currentNw: exactCoastNw,
      monthlyTarget: 1400,
      desiredWr: 0.03,
      avgMonthlySavings: 0,
      annualRealReturn,
      yearsToRetirement,
      asOfYearMonth: '2026-01',
    });
    expect(coastFire.tiers.coast.isCoastReached).toBe(true);
    expect(coastFire.monthsLeft).toBe(yearsToRetirement * 12);

    // annualRealReturn <= -1 collapses NW cleanly without NaN
    const collapse = computeCompoundProjection({
      currentNw: 50000,
      avgMonthlySavings: 0,
      annualRealReturn: -1,
      horizons: [5],
    });
    expect(collapse[0].projectedNetWorth).toBe(0);
    expect(Number.isFinite(collapse[0].totalGrowth)).toBe(true);
  });

  it('uses symmetric +/-2% band for onPaceVs12mAgo when expectedDelta12m <= 0 and clamps negative NW outputs at 0', () => {
    const snapshots = [
      makeSnapshot('2025-01', { override_income: 1000, override_expenses: 2000 }), // savings -1000
      makeSnapshot('2026-01', { override_income: 1000, override_expenses: 2000 }),
    ];
    // Expected 12m delta at 0% return and -1000/mo savings = -12,000; tol = 240
    const buildForEnd = (endNw: number) =>
      computeFireMetrics({
        timeline: buildNetWorthTimeline(
          snapshots,
          [],
          buildSimpleWealth([
            { ym: '2025-01', liquidity: 20000 },
            { ym: '2026-01', liquidity: endNw },
          ]),
        ),
        monthlyTarget: 1000,
        desiredWr: 0.04,
        annualRealReturn: 0,
        asOfYearMonth: '2026-01',
      });

    // delta = -10,000 > -11,760 -> ahead (lost less than expected!)
    expect(buildForEnd(10000).onPaceVs12mAgo.status).toBe('ahead');
    // delta = -12,100 in [-12,240, -11,760] -> on_pace
    expect(buildForEnd(7900).onPaceVs12mAgo.status).toBe('on_pace');
    // delta = -14,000 < -12,240 -> behind
    expect(buildForEnd(6000).onPaceVs12mAgo.status).toBe('behind');

    // Negative net worth clamps runwayMonths, currentSafeAllowance, and yearsOfExpenses at >= 0
    const negTimeline = buildNetWorthTimeline(
      [makeSnapshot('2026-01', { override_income: 1000, override_expenses: 2000 })],
      [],
      buildSimpleWealth([{ ym: '2026-01', liquidity: 1000, liability: 10000 }]),
    );
    const negRunway = computeRunwayAndProjection(negTimeline);
    expect(negRunway.runwayMonths).toBe(0);

    const negFire = computeFireMetrics({
      currentNw: -9000,
      monthlyTarget: 1500,
      desiredWr: 0.04,
    });
    expect(negFire.currentSafeAllowance).toEqual({ yearly: 0, monthly: 0, daily: 0 });
    expect(negFire.yearsOfExpenses).toBe(0);
    expect(negFire.currentWr).toBeNull();
  });

  it('deduplicates snapshots, enforces strict calendar 12M window, accepts precomputed ledger, and hardens settings & date helpers', () => {
    // Duplicate year_month keeps latest updated_at_ms
    const dupTimeline = buildNetWorthTimeline(
      [
        makeSnapshot('2026-01', { override_income: 1000, updated_at_ms: 100 }),
        makeSnapshot('2026-01', { override_income: 3500, updated_at_ms: 200 }),
      ],
      [],
    );
    expect(dupTimeline).toHaveLength(1);
    expect(dupTimeline[0].income).toBe(3500);

    // Gap in 12 months -> movingAvg12m stays null
    const gappedSnaps: MonthlySnapshot[] = [];
    for (let m = 1; m <= 12; m++) {
      if (m === 6) continue; // skip June
      gappedSnaps.push(makeSnapshot(`2025-${String(m).padStart(2, '0')}`, { override_expenses: 500 }));
    }
    gappedSnaps.push(makeSnapshot('2026-01', { override_expenses: 500 }));
    const gappedTimeline = buildNetWorthTimeline(gappedSnaps, []);
    expect(gappedTimeline[gappedTimeline.length - 1].movingAvg12m).toBeNull();

    // parseAnalyticsSettings trims strings, rejects whitespace-only, clamps negative values
    const parsed = parseAnalyticsSettings({
      currency_symbol: '   ',
      fire_monthly_target_allowance: '-500',
      fire_desired_wr: ' -0.05 ',
      runway_burn_window_months: '  ',
    });
    expect(parsed.currencySymbol).toBe('€');
    expect(parsed.fireMonthlyTarget).toBe(0);
    expect(parsed.fireDesiredWr).toBe(0);
    expect(parsed.runwayBurnWindowMonths).toBe(18);

    // addMonthsToYearMonth validates inputs and truncates fractional deltaMonths
    expect(addMonthsToYearMonth('2026-13', 1)).toBe('2026-13');
    expect(addMonthsToYearMonth('2026-00', 1)).toBe('2026-00');
    expect(addMonthsToYearMonth('2026-01', Number.NaN)).toBe('2026-01');
    expect(addMonthsToYearMonth('2026-01', 2.9)).toBe('2026-03');

    // Precomputed ledger works in computeExpensesBreakdown & buildMonthlyRecapMatrix
    const txs = [makeTx('t1', '2026-01-10', -120, 'Food', 'groceries')];
    const directBreakdown = computeExpensesBreakdown(txs, '2026-01');
    const cachedBreakdown = computeExpensesBreakdown([], '2026-01', {
      ledger: {
        leafEntries: [
          {
            tx: txs[0],
            kind: 'expense',
            yearMonth: '2026-01',
            day: 10,
            grossAmount: 120,
            refundedAmount: 0,
            netAmount: 120,
          },
        ],
        refundTotalByExpenseId: new Map(),
        monthlyTotals: new Map([['2026-01', { income: 0, expenses: 120 }]]),
      },
    });
    expect(cachedBreakdown).toEqual(directBreakdown);

    const cachedRecap = buildMonthlyRecapMatrix([], [], {
      year: '2026',
      ledger: {
        leafEntries: [
          {
            tx: txs[0],
            kind: 'expense',
            yearMonth: '2026-01',
            day: 10,
            grossAmount: 120,
            refundedAmount: 0,
            netAmount: 120,
          },
        ],
        refundTotalByExpenseId: new Map(),
        monthlyTotals: new Map([['2026-01', { income: 0, expenses: 120 }]]),
      },
    });
    expect(cachedRecap.cells['Food']['2026-01']).toBe(120);
  });
});
