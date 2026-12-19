import { describe, expect, it } from 'vitest';
import {
  buildMonthlyRecapMatrix,
  buildNetWorthTimeline,
  computeExpensesBreakdown,
} from '../../src/domain/analytics';
import { normalizeLedger } from '../../src/domain/ledger';
import {
  computeCategoriesWatchlist,
  computeSpendingPace,
} from '../../src/domain/paceAndWatchlist';
import {
  computeCreditUtilization,
  computeWealthSnapshot,
} from '../../src/domain/wealth';
import { computeCashAdvisor } from '../../src/domain/cashAdvisor';
import {
  buildQuickAddMemory,
  rankQuickAddSuggestions,
} from '../../src/domain/quickAddMemory';
import { prepareMonthlyCheckIn } from '../../src/domain/monthlyCheckIn';
import { computeRecapDigest } from '../../src/domain/recapDigest';
import {
  buildMoneyFlowSankey,
  computePeriodEtfFlow,
  computeSankeyLayout,
} from '../../src/domain/sankey';
import { buildRealisticDataset } from '../fixtures/realisticDataset';

describe('realistic 12-month dataset invariants', () => {
  it('keeps Spending Pace projection below 3-mo avg when spending is below pace with front-loaded Day-1 bills', () => {
    const data = buildRealisticDataset();
    const pace = computeSpendingPace(data.transactions, data.activeYearMonth, {
      asOfDay: data.asOfDay,
    });

    // Day 17: 715 (Day-1 bills) + 40 (split) + 45 (dining) + 40 (net shopping after refund) = 840
    expect(pace.currentSpentToDate).toBe(840);
    // Sep/Oct/Nov average by Day 17 = 980; full month = 1230
    expect(pace.threeMonthAvgAtSameDay).toBeCloseTo(980, 5);
    expect(pace.threeMonthAvgTotal).toBeCloseTo(1230, 5);
    expect(pace.pctVsThreeMonthAvg).toBeLessThan(0);

    // Core real-world invariant: spending below 3-mo avg must project below 3-mo avg total
    expect(pace.projectedMonthEndSpend).toBeCloseTo(1090, 5);
    expect(pace.projectedMonthEndSpend).toBeLessThan(pace.threeMonthAvgTotal);
    expect(pace.projectedMonthEndSpend).toBeGreaterThanOrEqual(
      pace.currentSpentToDate,
    );
  });

  it('never double-counts split parents, nets refunds, and ignores excluded/deleted transactions', () => {
    const data = buildRealisticDataset();
    const ledger = normalizeLedger(data.transactions);

    // 2026-12 expenses should sum to exactly 840 across breakdown and ledger
    const breakdown = computeExpensesBreakdown(
      data.transactions,
      { yearMonth: '2026-12' },
      { ledger },
    );
    expect(breakdown.totalExpenses).toBeCloseTo(840, 5);

    const byCat = new Map(
      breakdown.categories.map((r) => [r.primaryCategory.toLowerCase(), r.amount]),
    );
    expect(byCat.get('housing')).toBeCloseTo(715, 5);
    expect(byCat.get('food')).toBeCloseTo(25, 5);
    expect(byCat.get('household')).toBeCloseTo(15, 5);
    expect(byCat.get('dining out')).toBeCloseTo(45, 5);
    expect(byCat.get('shopping')).toBeCloseTo(40, 5); // 80 - 40 refund
    expect(byCat.has('split')).toBe(false);
    expect(byCat.has('transfer')).toBe(false);
  });

  it('produces consistent watchlist budgets, monthly recap totals, wealth snapshot, and credit utilization', () => {
    const data = buildRealisticDataset();
    const ledger = normalizeLedger(data.transactions);

    const watchlist = computeCategoriesWatchlist(
      data.transactions,
      data.categoryBudgets,
      {
        activeYearMonth: data.activeYearMonth,
        trailingMonths: 12,
        ledger,
      },
    );
    expect(watchlist).toHaveLength(3); // Transport is not watchlisted
    const food = watchlist.find((w) => w.primaryCategory === 'Food')!;
    expect(food.currentPeriodSpend).toBe(25);
    expect(food.sparklineValues).toHaveLength(12);

    const recap = buildMonthlyRecapMatrix(data.transactions, data.categories, {
      year: '2026',
      ledger,
    });
    expect(recap.months).toHaveLength(12);
    expect(recap.cells['Salary']?.['2026-12']).toBeCloseTo(600, 5);
    expect(recap.cells['Housing']?.['2026-12']).toBeCloseTo(715, 5);
    expect(recap.cells['Shopping']?.['2026-12']).toBeCloseTo(40, 5);

    const wealth = computeWealthSnapshot({
      yearMonth: '2026-12',
      accounts: data.accounts,
      accountSnapshots: data.accountSnapshots,
      holdings: data.holdings,
      holdingSnapshots: data.holdingSnapshots,
    });
    // Assets = checking (3200 + 11*150 = 4850) + savings (12000 + 11*500 = 17500)
    //        + VWCE (144 shares * 136.5 = 19656) = 42006
    // Liabilities = credit card (450 + (11%3)*50 = 550)
    expect(wealth.totalAssets).toBeCloseTo(42006, 5);
    expect(wealth.totalLiabilities).toBeCloseTo(550, 5);
    expect(wealth.totalNetWorth).toBeCloseTo(
      wealth.totalAssets - wealth.totalLiabilities,
      5,
    );

    const credit = computeCreditUtilization(
      data.accounts,
      data.accountSnapshots,
      '2026-12',
    );
    expect(credit.totalBalance).toBeCloseTo(550, 5);
    expect(credit.totalCreditLimit).toBeCloseTo(3000, 5);
    expect(credit.aggregateUtilization).toBeCloseTo(550 / 3000, 5);

    const timeline = buildNetWorthTimeline(
      data.monthlySnapshots,
      data.transactions,
      {
        accounts: data.accounts,
        accountSnapshots: data.accountSnapshots,
        holdings: data.holdings,
        holdingSnapshots: data.holdingSnapshots,
      },
    );
    expect(timeline).toHaveLength(12);
    expect(timeline[11].netWorth).toBeCloseTo(wealth.totalNetWorth, 5);
    expect(timeline[11].income).toBeCloseTo(600, 5);
    expect(timeline[11].expenses).toBeCloseTo(840, 5);
  });

  it('computes Cash & Invest Advisor runway and investable surplus accurately on the 12-month dataset', () => {
    const data = buildRealisticDataset();
    const ledger = normalizeLedger(data.transactions);

    const advisor = computeCashAdvisor({
      transactions: data.transactions,
      accounts: data.accounts,
      accountSnapshots: data.accountSnapshots,
      monthlySnapshots: data.monthlySnapshots,
      asOfYearMonth: data.activeYearMonth,
      config: { targetRunwayMonths: 9, expenseWindowMonths: 12 },
      ledger,
    });

    // Checking (4850) + Savings (17500) - Credit Card (550) = 21800
    expect(advisor.grossLiquidity).toBeCloseTo(22350, 5);
    expect(advisor.creditCardBalance).toBeCloseTo(550, 5);
    expect(advisor.availableCash).toBeCloseTo(21800, 5);
    // Completed 11 months (2026-01..2026-11) exclude partial 2026-12
    expect(advisor.expenseMonthsUsed).toBe(11);
    expect(advisor.usedCurrentMonthFallback).toBe(false);
    expect(advisor.status).toBe('ready_to_invest');
    expect(advisor.currentRunwayMonths).toBeGreaterThan(15);
    expect(advisor.investableSurplus).toBeCloseTo(
      advisor.availableCash - advisor.totalCashTarget,
      5,
    );
  });

  it('validates Quick-Add Memory, Monthly Check-In, Recap Digest, and Money Flow Sankey on the 12-month dataset', () => {
    const data = buildRealisticDataset();
    const ledger = normalizeLedger(data.transactions);

    // Phase 2: Quick-Add Memory ignores deleted & split_parent rows and ranks frequent payees
    const memory = buildQuickAddMemory(data.transactions, data.categories);
    expect(memory.length).toBeGreaterThan(0);
    expect(memory.some((m) => m.normalizedNote.includes('deleted'))).toBe(false);
    const topSuggestions = rankQuickAddSuggestions(memory, '', { limit: 5 });
    expect(topSuggestions.length).toBeLessThanOrEqual(5);

    // Phase 3: Monthly Check-In sees all active entities recorded for 2026-12 and carried for 2027-01
    const decCheckIn = prepareMonthlyCheckIn({
      targetYearMonth: '2026-12',
      accounts: data.accounts,
      holdings: data.holdings,
      accountSnapshots: data.accountSnapshots,
      holdingSnapshots: data.holdingSnapshots,
      holdingTrades: data.holdingTrades,
    });
    expect(decCheckIn.totalCount).toBe(4); // 3 accounts + 1 holding
    expect(decCheckIn.isComplete).toBe(true);

    const janCheckIn = prepareMonthlyCheckIn({
      targetYearMonth: '2027-01',
      accounts: data.accounts,
      holdings: data.holdings,
      accountSnapshots: data.accountSnapshots,
      holdingSnapshots: data.holdingSnapshots,
      holdingTrades: data.holdingTrades,
    });
    expect(janCheckIn.isComplete).toBe(false);
    expect(janCheckIn.carriedCount).toBe(4);

    // Phase 4: Recap Digest matches ledger expenses (840 in 2026-12) and Saved + Grown === deltaNetWorth
    const recap = computeRecapDigest({
      granularity: 'month',
      period: '2026-12',
      transactions: data.transactions,
      monthlySnapshots: data.monthlySnapshots,
      accounts: data.accounts,
      holdings: data.holdings,
      accountSnapshots: data.accountSnapshots,
      holdingSnapshots: data.holdingSnapshots,
      holdingTrades: data.holdingTrades,
      ledger,
      currentYearMonth: '2026-12',
    });
    expect(recap.expenses).toBeCloseTo(840, 5);
    expect(recap.isInProgress).toBe(true);
    expect(recap.wealth.hasWealthData).toBe(true);
    expect(recap.wealth.saved + recap.wealth.grown).toBeCloseTo(
      recap.wealth.deltaNetWorth,
      2,
    );

    // Phase 5: Sankey handles partial deficit month (2026-12: income 600 < expenses 840)
    // AND full-year 2026 surplus with exact flow conservation & collision-free layout
    const decBreakdown = computeExpensesBreakdown(data.transactions, '2026-12', { ledger });
    const decSankey = buildMoneyFlowSankey({
      income: 600,
      expenses: 840,
      categories: decBreakdown.categories,
    });
    expect(decSankey.mode).toBe('deficit');
    expect(
      decSankey.nodes.find((n) => n.id === 'from_savings')?.amount,
    ).toBeCloseTo(240, 5);

    const yearBreakdown = computeExpensesBreakdown(data.transactions, '2026', { ledger });
    let yearIncome = 0;
    let yearExpenses = 0;
    for (const [ym, cf] of ledger.monthlyTotals.entries()) {
      if (ym.startsWith('2026-')) {
        yearIncome += cf.income;
        yearExpenses += cf.expenses;
      }
    }
    const yearEtfFlow = computePeriodEtfFlow({
      period: '2026',
      holdingTrades: data.holdingTrades,
      monthlySnapshots: data.monthlySnapshots,
      accounts: data.accounts,
      holdings: data.holdings,
      accountSnapshots: data.accountSnapshots,
      holdingSnapshots: data.holdingSnapshots,
      toYearMonth: '2026-12',
    });
    expect(yearEtfFlow.boughtAmount).toBeGreaterThan(0);

    const yearSankey = buildMoneyFlowSankey({
      income: yearIncome,
      expenses: yearExpenses,
      investedAmount: yearEtfFlow.boughtAmount,
      soldAmount: yearEtfFlow.soldAmount,
      categories: yearBreakdown.categories,
    });
    expect(yearSankey.mode).toBe('surplus');
    expect(yearSankey.investedFromSavings).toBeGreaterThan(0);
    expect(yearSankey.investedFromSavings + yearSankey.keptInCash).toBeCloseTo(
      yearSankey.netSavings + yearSankey.cashFromSales,
      2,
    );
    const yearLayout = computeSankeyLayout(yearSankey, { minLabelGap: 22 });
    const col2 = yearLayout.nodes.filter((n) => n.column === 2);
    for (let i = 1; i < col2.length; i++) {
      expect(col2[i].labelY - col2[i - 1].labelY).toBeGreaterThanOrEqual(21.9);
    }
  });
});
