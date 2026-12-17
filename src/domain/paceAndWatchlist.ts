/**
 * Pure TypeScript Spending Pace & Categories Watchlist (`src/domain/paceAndWatchlist.ts`).
 *
 * Implements Hydrogen Plan §4.4:
 * - Spending Pace: Day-by-day (1..31) cumulative expense curve for active month vs
 *   trailing 3-month average daily cumulative curve, projected month-end spend, % vs 3-mo avg.
 * - Categories Watchlist: For each watchlisted `CategoryBudget`, trailing 6/12-month
 *   sparkline series, current period spend, % vs previous period, and budget progress.
 */

import type { CategoryBudget, Transaction } from '../types/models';
import { addMonthsToYearMonth } from './analytics';
import { normalizeLedger, type NormalizedLedger } from './ledger';

export interface SpendingPaceDayPoint {
  day: number; // 1..31
  currentCumulative: number | null; // null for future days beyond asOfDay
  threeMonthAvgCumulative: number;
}

export interface SpendingPaceResult {
  activeYearMonth: string;
  asOfDay: number;
  daysInMonth: number;
  daysRemaining: number;
  currentSpentToDate: number;
  threeMonthAvgAtSameDay: number;
  threeMonthAvgTotal: number;
  projectedMonthEndSpend: number;
  pctVsThreeMonthAvg: number | null; // null if 3-mo avg at same day is 0
  trailingMonthsUsed: string[];
  curve: SpendingPaceDayPoint[];
}

export interface SpendingPaceOptions {
  asOfDay?: number;
  ledger?: NormalizedLedger;
}

export interface WatchlistCategoryItem {
  budget: CategoryBudget;
  primaryCategory: string;
  sparklineMonths: string[];
  sparklineValues: number[];
  currentPeriodSpend: number;
  previousPeriodSpend: number;
  pctVsPreviousPeriod: number | null;
  monthlyBudget: number | null;
  budgetRatio: number | null; // spent / monthly_budget
  budgetProgressPct: number | null; // (spent / monthly_budget) * 100
}

export interface CategoriesWatchlistOptions {
  activeYearMonth: string;
  trailingMonths?: 6 | 12;
  ledger?: NormalizedLedger;
}

export function getDaysInYearMonth(yearMonth: string): number {
  const parts = yearMonth.split('-');
  if (parts.length !== 2) return 30;
  const yStr = parts[0].trim();
  const mStr = parts[1].trim();
  if (!yStr || !mStr) return 30;
  const year = Number(yStr);
  const month = Number(mStr);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return 30;
  }
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Computes day-by-day cumulative spending pace for `activeYearMonth` vs
 * the trailing 3 months (`t-1`, `t-2`, `t-3`).
 */
export function computeSpendingPace(
  transactions: readonly Transaction[],
  activeYearMonth: string,
  options?: SpendingPaceOptions,
): SpendingPaceResult {
  const ledger = options?.ledger ?? normalizeLedger(transactions);
  const daysInMonth = getDaysInYearMonth(activeYearMonth);
  const rawAsOf =
    options?.asOfDay !== undefined && Number.isFinite(options.asOfDay)
      ? options.asOfDay
      : daysInMonth;
  const asOfDay = Math.max(1, Math.min(daysInMonth, Math.floor(rawAsOf)));
  const daysRemaining = Math.max(0, daysInMonth - asOfDay);

  const trailingMonths = [
    addMonthsToYearMonth(activeYearMonth, -3),
    addMonthsToYearMonth(activeYearMonth, -2),
    addMonthsToYearMonth(activeYearMonth, -1),
  ];
  const trailingSet = new Set(trailingMonths);
  const trailingMonthDays = new Map<string, number>();

  // Daily non-cumulative arrays indexed 1..31
  const currentDaily = new Float64Array(32);
  const trailingDaily = new Map<string, Float64Array>();
  for (const ym of trailingMonths) {
    trailingDaily.set(ym, new Float64Array(32));
    trailingMonthDays.set(ym, getDaysInYearMonth(ym));
  }

  for (let i = 0; i < ledger.leafEntries.length; i++) {
    const entry = ledger.leafEntries[i];
    if (entry.kind !== 'expense' || entry.netAmount <= 0) continue;

    if (entry.yearMonth === activeYearMonth) {
      const clampedDay =
        entry.day >= 1 ? Math.min(daysInMonth, entry.day) : 1;
      currentDaily[clampedDay] += entry.netAmount;
    } else if (trailingSet.has(entry.yearMonth)) {
      const monthDays = trailingMonthDays.get(entry.yearMonth) ?? 31;
      const clampedDay =
        entry.day >= 1 ? Math.min(monthDays, entry.day) : 1;
      trailingDaily.get(entry.yearMonth)![clampedDay] += entry.netAmount;
    }
  }

  // Convert to cumulative curves
  const currentCum = new Float64Array(32);
  for (let d = 1; d <= 31; d++) {
    currentCum[d] = currentCum[d - 1] + currentDaily[d];
  }

  const trailingCumArrays: Float64Array[] = [];
  const trailingMonthsUsed: string[] = [];
  for (const ym of trailingMonths) {
    const raw = trailingDaily.get(ym)!;
    const cum = new Float64Array(32);
    for (let d = 1; d <= 31; d++) {
      cum[d] = cum[d - 1] + raw[d];
    }
    trailingCumArrays.push(cum);
    if (cum[31] > 0) {
      trailingMonthsUsed.push(ym);
    }
  }

  const divisor = Math.max(1, trailingMonthsUsed.length);

  const curve: SpendingPaceDayPoint[] = [];
  for (let d = 1; d <= 31; d++) {
    const avgCum =
      (trailingCumArrays[0][d] +
        trailingCumArrays[1][d] +
        trailingCumArrays[2][d]) /
      divisor;
    curve.push({
      day: d,
      currentCumulative: d <= asOfDay ? currentCum[d] : null,
      threeMonthAvgCumulative: avgCum,
    });
  }

  const currentSpentToDate = currentCum[asOfDay];
  const threeMonthAvgAtSameDay = curve[asOfDay - 1].threeMonthAvgCumulative;
  const threeMonthAvgAtMonthEnd = curve[daysInMonth - 1].threeMonthAvgCumulative;
  const threeMonthAvgTotal = curve[30].threeMonthAvgCumulative;
  const expectedRemainingSpend = Math.max(
    0,
    threeMonthAvgAtMonthEnd - threeMonthAvgAtSameDay,
  );
  let projectedMonthEndSpend: number;
  if (daysRemaining === 0) {
    projectedMonthEndSpend = currentSpentToDate;
  } else if (trailingMonthsUsed.length > 0 && threeMonthAvgAtMonthEnd > 0) {
    projectedMonthEndSpend = currentSpentToDate + expectedRemainingSpend;
  } else {
    projectedMonthEndSpend =
      asOfDay > 0 ? (currentSpentToDate / asOfDay) * daysInMonth : currentSpentToDate;
  }

  const pctVsThreeMonthAvg =
    threeMonthAvgAtSameDay > 0
      ? ((currentSpentToDate - threeMonthAvgAtSameDay) / threeMonthAvgAtSameDay) * 100
      : null;

  return {
    activeYearMonth,
    asOfDay,
    daysInMonth,
    daysRemaining,
    currentSpentToDate,
    threeMonthAvgAtSameDay,
    threeMonthAvgTotal,
    projectedMonthEndSpend,
    pctVsThreeMonthAvg,
    trailingMonthsUsed,
    curve,
  };
}

/**
 * Computes sparklines, period-over-period % delta, and budget progress
 * for all watchlisted `CategoryBudget` entries.
 */
export function computeCategoriesWatchlist(
  transactions: readonly Transaction[],
  categoryBudgets: readonly CategoryBudget[],
  options: CategoriesWatchlistOptions,
): WatchlistCategoryItem[] {
  const { activeYearMonth, trailingMonths = 6 } = options;
  const ledger = options.ledger ?? normalizeLedger(transactions);

  const watchlisted = categoryBudgets
    .filter((b) => b.deleted_at_ms === null && b.is_watchlisted === 1)
    .slice()
    .sort(
      (a, b) =>
        a.sort_order - b.sort_order ||
        a.primary_category.localeCompare(b.primary_category),
    );

  if (watchlisted.length === 0) return [];

  const sparklineMonths: string[] = [];
  for (let i = trailingMonths - 1; i >= 0; i--) {
    sparklineMonths.push(addMonthsToYearMonth(activeYearMonth, -i));
  }
  const previousYearMonth = addMonthsToYearMonth(activeYearMonth, -1);

  const relevantMonths = new Set<string>([...sparklineMonths, previousYearMonth]);

  // Index net expenses: Map<lowerPrimaryCategory, Map<yearMonth, number>>
  const spendByCatMonth = new Map<string, Map<string, number>>();
  for (let i = 0; i < ledger.leafEntries.length; i++) {
    const entry = ledger.leafEntries[i];
    if (entry.kind !== 'expense' || entry.netAmount <= 0) continue;
    if (!relevantMonths.has(entry.yearMonth)) continue;

    const catKey = (entry.tx.primary_category.trim() || 'uncategorized').toLowerCase();
    let monthMap = spendByCatMonth.get(catKey);
    if (!monthMap) {
      monthMap = new Map();
      spendByCatMonth.set(catKey, monthMap);
    }
    monthMap.set(entry.yearMonth, (monthMap.get(entry.yearMonth) ?? 0) + entry.netAmount);
  }

  return watchlisted.map((budget) => {
    const catKey = budget.primary_category.trim().toLowerCase();
    const monthMap = spendByCatMonth.get(catKey);

    const sparklineValues = sparklineMonths.map((ym) => monthMap?.get(ym) ?? 0);
    const currentPeriodSpend = monthMap?.get(activeYearMonth) ?? 0;
    const previousPeriodSpend = monthMap?.get(previousYearMonth) ?? 0;

    const pctVsPreviousPeriod =
      previousPeriodSpend > 0
        ? ((currentPeriodSpend - previousPeriodSpend) / previousPeriodSpend) * 100
        : null;

    const monthlyBudget =
      budget.monthly_budget !== null && Number.isFinite(budget.monthly_budget)
        ? budget.monthly_budget
        : null;

    const budgetRatio =
      monthlyBudget !== null && monthlyBudget > 0
        ? currentPeriodSpend / monthlyBudget
        : null;

    const budgetProgressPct = budgetRatio !== null ? budgetRatio * 100 : null;

    return {
      budget,
      primaryCategory: budget.primary_category,
      sparklineMonths,
      sparklineValues,
      currentPeriodSpend,
      previousPeriodSpend,
      pctVsPreviousPeriod,
      monthlyBudget,
      budgetRatio,
      budgetProgressPct,
    };
  });
}
