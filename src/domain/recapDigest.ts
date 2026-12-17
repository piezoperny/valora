/**
 * Pure TypeScript Monthly & Annual Recap Digest engine (`src/domain/recapDigest.ts`).
 *
 * Computes deterministic, scannable financial callouts for a selected Month (`YYYY-MM`)
 * or Year (`YYYY`):
 * - Cashflow & Savings Rate vs. trailing baseline
 * - Top 3 notable category spikes & drops (filtering noise < €25 or < 20%)
 * - Wealth Delta (`Saved` vs. `Market / Asset Growth` via `computeNetWorthDrivers`)
 * - Top 3 Expense Categories by share
 */

import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import { getCurrentYearMonth } from './analytics';
import { computeNetWorthDrivers } from './drivers';
import {
  normalizeLedger,
  type NormalizedLedger,
} from './ledger';

export type RecapGranularity = 'month' | 'year';

export const RECAP_ANOMALY_MIN_DELTA = 25;
export const RECAP_ANOMALY_MIN_PCT = 20;

export interface RecapAvailablePeriods {
  months: string[]; // ascending 'YYYY-MM'
  years: string[]; // ascending 'YYYY'
  latestMonth: string | null;
  latestYear: string | null;
}

export interface RecapCategoryAnomaly {
  primaryCategory: string;
  currentAmount: number;
  baselineAmount: number;
  deltaAmount: number; // positive = spike, negative = drop
  deltaPct: number | null; // null if baselineAmount === 0
  direction: 'spike' | 'drop';
}

export interface RecapTopCategory {
  primaryCategory: string;
  amount: number;
  sharePct: number; // 0..100
  transactionCount: number;
}

export interface RecapWealthDelta {
  hasWealthData: boolean;
  deltaNetWorth: number;
  saved: number;
  grown: number;
}

export interface RecapDigestInput {
  granularity: RecapGranularity;
  period: string; // 'YYYY-MM' or 'YYYY'
  transactions: readonly Transaction[];
  monthlySnapshots?: readonly MonthlySnapshot[];
  accounts?: readonly Account[];
  holdings?: readonly Holding[];
  accountSnapshots?: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  holdingTrades?: readonly HoldingTrade[];
  ledger?: NormalizedLedger;
  currentYearMonth?: string;
}

export interface RecapDigestResult {
  granularity: RecapGranularity;
  period: string;
  isInProgress: boolean;
  hasCashflowData: boolean;
  income: number;
  expenses: number;
  netSavings: number;
  savingsRatePct: number | null;
  baselineLabel: string | null;
  baselineMonthsUsed: number;
  baselineAvgExpenses: number | null;
  baselineSavingsRatePct: number | null;
  expensesDeltaPct: number | null;
  savingsRateDeltaPp: number | null;
  anomalies: RecapCategoryAnomaly[];
  topCategories: RecapTopCategory[];
  wealth: RecapWealthDelta;
}

/**
 * Extracts sorted ascending available months and years that have active ledger activity
 * (falling back to monthlySnapshots if no transactions exist).
 */
export function getAvailableRecapPeriods(
  transactions: readonly Transaction[],
  monthlySnapshots: readonly MonthlySnapshot[] = [],
  ledger?: NormalizedLedger,
): RecapAvailablePeriods {
  const resolved = ledger ?? normalizeLedger(transactions);
  const monthSet = new Set<string>();
  const yearSet = new Set<string>();

  for (const entry of resolved.leafEntries) {
    if (entry.yearMonth.length === 7) {
      monthSet.add(entry.yearMonth);
      yearSet.add(entry.yearMonth.slice(0, 4));
    }
  }

  if (monthSet.size === 0) {
    for (const s of monthlySnapshots) {
      if (s.deleted_at_ms !== null) continue;
      if (s.year_month.length === 7) {
        monthSet.add(s.year_month);
        yearSet.add(s.year_month.slice(0, 4));
      }
    }
  }

  const months = Array.from(monthSet).sort((a, b) => a.localeCompare(b));
  const years = Array.from(yearSet).sort((a, b) => a.localeCompare(b));

  return {
    months,
    years,
    latestMonth: months.length > 0 ? months[months.length - 1] : null,
    latestYear: years.length > 0 ? years[years.length - 1] : null,
  };
}

/**
 * Computes the Monthly or Annual Recap Digest for `input.period`.
 */
export function computeRecapDigest(input: RecapDigestInput): RecapDigestResult {
  const {
    granularity,
    period,
    transactions,
    monthlySnapshots = [],
    accounts = [],
    holdings = [],
    accountSnapshots = [],
    holdingSnapshots = [],
    holdingTrades = [],
  } = input;

  const resolvedCurrentYm = input.currentYearMonth ?? getCurrentYearMonth();
  const isInProgress =
    granularity === 'month'
      ? period === resolvedCurrentYm
      : period === resolvedCurrentYm.slice(0, 4);

  const ledger = input.ledger ?? normalizeLedger(transactions);
  const monthlyCashflow = ledger.monthlyTotals;

  // Build per-month primary expense totals
  const catByMonth = new Map<string, Map<string, { amount: number; count: number }>>();
  for (const entry of ledger.leafEntries) {
    if (entry.kind !== 'expense') continue;
    const ym = entry.yearMonth;
    const cat = entry.tx.primary_category || 'Other';
    let monthMap = catByMonth.get(ym);
    if (!monthMap) {
      monthMap = new Map();
      catByMonth.set(ym, monthMap);
    }
    const prev = monthMap.get(cat);
    if (prev) {
      prev.amount += entry.netAmount;
      prev.count += 1;
    } else {
      monthMap.set(cat, { amount: entry.netAmount, count: 1 });
    }
  }

  let income = 0;
  let expenses = 0;
  const currentCatTotals = new Map<string, { amount: number; count: number }>();

  let baselineLabel: string | null = null;
  let baselineMonthsUsed = 0;
  let baselineAvgExpenses: number | null = null;
  let baselineSavingsRatePct: number | null = null;
  const baselineCatAvg = new Map<string, number>();

  if (granularity === 'month') {
    const cf = monthlyCashflow.get(period);
    income = cf?.income ?? 0;
    expenses = cf?.expenses ?? 0;

    const curMonthCats = catByMonth.get(period);
    if (curMonthCats) {
      for (const [cat, stats] of curMonthCats.entries()) {
        currentCatTotals.set(cat, { ...stats });
      }
    }

    // Trailing up to 12 prior active cashflow months
    const priorActiveMonths = Array.from(monthlyCashflow.entries())
      .filter(
        ([ym, v]) => ym < period && (v.income > 0 || v.expenses > 0),
      )
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12);

    baselineMonthsUsed = priorActiveMonths.length;
    if (baselineMonthsUsed > 0) {
      baselineLabel = `vs ${baselineMonthsUsed}-mo avg`;
      let sumInc = 0;
      let sumExp = 0;
      const catSums = new Map<string, number>();

      for (const [ym, v] of priorActiveMonths) {
        sumInc += v.income;
        sumExp += v.expenses;
        const mCats = catByMonth.get(ym);
        if (mCats) {
          for (const [cat, stats] of mCats.entries()) {
            catSums.set(cat, (catSums.get(cat) ?? 0) + stats.amount);
          }
        }
      }

      baselineAvgExpenses = sumExp / baselineMonthsUsed;
      baselineSavingsRatePct =
        sumInc > 0 ? ((sumInc - sumExp) / sumInc) * 100 : null;

      for (const [cat, total] of catSums.entries()) {
        baselineCatAvg.set(cat, total / baselineMonthsUsed);
      }
    }
  } else {
    // Annual mode (`YYYY`)
    const yearPrefix = `${period}-`;
    for (const [ym, v] of monthlyCashflow.entries()) {
      if (!ym.startsWith(yearPrefix)) continue;
      income += v.income;
      expenses += v.expenses;
      const mCats = catByMonth.get(ym);
      if (mCats) {
        for (const [cat, stats] of mCats.entries()) {
          const prev = currentCatTotals.get(cat);
          if (prev) {
            prev.amount += stats.amount;
            prev.count += stats.count;
          } else {
            currentCatTotals.set(cat, { ...stats });
          }
        }
      }
    }

    const priorYearNum = Number(period) - 1;
    if (Number.isInteger(priorYearNum) && priorYearNum > 1900) {
      const priorYear = String(priorYearNum);
      const priorPrefix = `${priorYear}-`;
      let priorInc = 0;
      let priorExp = 0;
      let priorActiveCount = 0;

      for (const [ym, v] of monthlyCashflow.entries()) {
        if (!ym.startsWith(priorPrefix)) continue;
        if (v.income > 0 || v.expenses > 0) {
          priorActiveCount += 1;
          priorInc += v.income;
          priorExp += v.expenses;
          const mCats = catByMonth.get(ym);
          if (mCats) {
            for (const [cat, stats] of mCats.entries()) {
              baselineCatAvg.set(
                cat,
                (baselineCatAvg.get(cat) ?? 0) + stats.amount,
              );
            }
          }
        }
      }

      baselineMonthsUsed = priorActiveCount;
      if (priorActiveCount > 0) {
        baselineLabel = `vs ${priorYear}`;
        baselineAvgExpenses = priorExp;
        baselineSavingsRatePct =
          priorInc > 0 ? ((priorInc - priorExp) / priorInc) * 100 : null;
      }
    }
  }

  const hasCashflowData = income > 0 || expenses > 0;
  const netSavings = income - expenses;
  const savingsRatePct = income > 0 ? (netSavings / income) * 100 : null;

  const expensesDeltaPct =
    baselineAvgExpenses !== null && baselineAvgExpenses > 0
      ? ((expenses - baselineAvgExpenses) / baselineAvgExpenses) * 100
      : null;

  const savingsRateDeltaPp =
    savingsRatePct !== null && baselineSavingsRatePct !== null
      ? savingsRatePct - baselineSavingsRatePct
      : null;

  // Compute Top 3 Notable Category Spikes & Drops
  const anomalies: RecapCategoryAnomaly[] = [];
  if (baselineMonthsUsed > 0) {
    const allCats = new Set<string>([
      ...currentCatTotals.keys(),
      ...baselineCatAvg.keys(),
    ]);
    for (const cat of allCats) {
      const currentAmount = currentCatTotals.get(cat)?.amount ?? 0;
      const baselineAmount = baselineCatAvg.get(cat) ?? 0;
      const deltaAmount = currentAmount - baselineAmount;
      if (Math.abs(deltaAmount) < RECAP_ANOMALY_MIN_DELTA) continue;

      const deltaPct =
        baselineAmount > 0 ? (deltaAmount / baselineAmount) * 100 : null;
      if (deltaPct !== null && Math.abs(deltaPct) < RECAP_ANOMALY_MIN_PCT) {
        continue;
      }

      anomalies.push({
        primaryCategory: cat,
        currentAmount,
        baselineAmount,
        deltaAmount,
        deltaPct,
        direction: deltaAmount >= 0 ? 'spike' : 'drop',
      });
    }
    anomalies.sort((a, b) => Math.abs(b.deltaAmount) - Math.abs(a.deltaAmount));
  }

  // Top 3 Expense Categories
  const topCategories: RecapTopCategory[] = Array.from(currentCatTotals.entries())
    .filter(([, stats]) => stats.amount > 0)
    .sort(([, a], [, b]) => b.amount - a.amount)
    .slice(0, 3)
    .map(([primaryCategory, stats]) => ({
      primaryCategory,
      amount: stats.amount,
      sharePct: expenses > 0 ? (stats.amount / expenses) * 100 : 0,
      transactionCount: stats.count,
    }));

  // Wealth Delta (Saved vs. Grown)
  let wealth: RecapWealthDelta = {
    hasWealthData: false,
    deltaNetWorth: 0,
    saved: 0,
    grown: 0,
  };

  if (
    monthlySnapshots.length > 0 ||
    accountSnapshots.length > 0 ||
    holdingSnapshots.length > 0
  ) {
    const drivers = computeNetWorthDrivers({
      monthlySnapshots,
      accounts,
      holdings,
      accountSnapshots,
      holdingSnapshots,
      holdingTrades,
      granularity: granularity === 'month' ? 'monthly' : 'yearly',
      toYearMonth: resolvedCurrentYm,
    });
    const matched = drivers.periods.find((p) => p.period === period);
    if (matched) {
      wealth = {
        hasWealthData: true,
        deltaNetWorth: matched.deltaNetWorth,
        saved: matched.saved,
        grown: matched.grown,
      };
    }
  }

  return {
    granularity,
    period,
    isInProgress,
    hasCashflowData,
    income,
    expenses,
    netSavings,
    savingsRatePct,
    baselineLabel,
    baselineMonthsUsed,
    baselineAvgExpenses,
    baselineSavingsRatePct,
    expensesDeltaPct,
    savingsRateDeltaPp,
    anomalies: anomalies.slice(0, 3),
    topCategories,
    wealth,
  };
}
