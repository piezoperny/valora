/**
 * Pure TypeScript Financial Analytics Engine for Valora.
 *
 * Implements:
 * - Net Worth Timeline (snapshots + transactions + overrides, MoM/YoY, Stocks vs Liquidity, 12M Moving Avg)
 * - Runway & Burn Rate (12M Moving Avg, 18M non-zero burn avg, runway months, 1Y no-income projection)
 * - Expenses Breakdown (Primary + Secondary categories for YYYY-MM, YYYY, or ALL)
 * - Monthly Category Recap Matrix (Category x Month abs(SUMIFS) grid)
 * - FIRE Calculator (FU Number, FI%, Months Left, FIRE Date, Safe Allowance, Current WR, Years of Expenses)
 */

import type {
  Category,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import { DEFAULT_FINANCIAL_SETTINGS } from '../types/models';

// ============================================================================
// Exported Types & Interfaces
// ============================================================================

export interface NetWorthTimelinePoint {
  yearMonth: string; // 'YYYY-MM'
  totalLiquidity: number;
  totalStocks: number;
  totalNetWorth: number;
  netWorth: number; // alias of totalNetWorth
  stocksPct: number; // 0..100
  liquidityPct: number; // 0..100
  income: number; // positive magnitude
  expenses: number; // positive magnitude
  savings: number; // income - expenses
  savingsRatePct: number; // 0..100 (0 when income <= 0)
  momChange: number | null;
  momChangePct: number | null;
  yoyChange: number | null;
  yoyChangePct: number | null;
  movingAvg12m: number | null;
  isOverrideIncome: boolean;
  isOverrideExpenses: boolean;
}

export interface RunwayProjectionPoint {
  yearMonth: string; // 'YYYY-MM'
  projectedNetWorth: number;
}

export interface RunwayAndBurnMetrics {
  asOfYearMonth: string | null;
  currentNetWorth: number;
  movingAvg12m: number | null;
  avgBurn18m: number;
  burnWindowUsed: number; // actual count of non-zero months averaged (<= window)
  runwayMonths: number | null; // null if avgBurn18m <= 0
  projection12m: RunwayProjectionPoint[];
}

export type BreakdownPeriod = 'ALL' | `${number}` | `${number}-${string}`;

export type ExpensesBreakdownFilter =
  | string
  | {
      yearMonth?: string;
      year?: string;
      mode?: 'ALL' | string;
    };

export interface SecondaryCategoryBreakdown {
  name: string; // empty string if unspecified
  amount: number; // positive magnitude
  percentageOfPrimary: number; // 0..100
  percentageOfTotal: number; // 0..100
  transactionCount: number;
}

export interface PrimaryCategoryBreakdown {
  primaryCategory: string;
  amount: number; // positive magnitude
  percentage: number; // 0..100
  transactionCount: number;
  subcategories: SecondaryCategoryBreakdown[];
}

export interface ExpensesBreakdownResult {
  period: string;
  totalExpenses: number;
  transactionCount: number;
  categories: PrimaryCategoryBreakdown[];
}

export interface MonthlyRecapMatrix {
  months: string[]; // sorted 'YYYY-MM'
  categories: string[]; // sorted primary category names
  /** cells[category][yearMonth] = abs(SUMIFS) */
  cells: Record<string, Record<string, number>>;
  totalByCategory: Record<string, number>;
  totalByMonth: Record<string, number>;
  grandTotal: number;
}

export interface FireSafeAllowance {
  yearly: number;
  monthly: number;
  daily: number;
}

export interface FireCalculatorInput {
  currentNw?: number;
  currentNetWorth?: number;
  monthlyTarget?: number;
  monthlyTargetAllowance?: number;
  desiredWr?: number; // decimal, e.g. 0.03 for 3%
  timeline?: NetWorthTimelinePoint[];
  avgMonthlySavings?: number;
  asOfYearMonth?: string;
  trailingMonths?: number; // default 12
}

export interface FireMetrics {
  currentNw: number;
  monthlyTarget: number;
  yearlyTarget: number;
  desiredWr: number; // decimal, e.g. 0.03
  fuNumber: number;
  fiProgressPct: number; // 0..100+
  remainingToFi: number;
  avgMonthlyNwChange: number;
  monthsLeft: number | null; // null if not progressing toward FI
  fireDate: string | null; // 'YYYY-MM'
  currentSafeAllowance: FireSafeAllowance;
  yearlySafeAllowance: number;
  monthlySafeAllowance: number;
  dailySafeAllowance: number;
  currentWr: number | null; // decimal, yearlyTarget / currentNw
  yearsOfExpenses: number | null; // currentNw / yearlyTarget
}

export interface AnalyticsSettings {
  currencySymbol: string;
  fireMonthlyTarget: number;
  fireDesiredWr: number;
  runwayBurnWindowMonths: number;
}

// ============================================================================
// Helpers
// ============================================================================

export function parseAnalyticsSettings(
  settings?: Record<string, string>,
): AnalyticsSettings {
  const s = settings ?? {};
  const parseNum = (val: string | undefined, fallback: number): number => {
    if (val === undefined || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };

  return {
    currencySymbol:
      s.currency_symbol || DEFAULT_FINANCIAL_SETTINGS.currency_symbol,
    fireMonthlyTarget: parseNum(
      s.fire_monthly_target_allowance,
      Number(DEFAULT_FINANCIAL_SETTINGS.fire_monthly_target_allowance),
    ),
    fireDesiredWr: parseNum(
      s.fire_desired_wr,
      Number(DEFAULT_FINANCIAL_SETTINGS.fire_desired_wr),
    ),
    runwayBurnWindowMonths: Math.max(
      1,
      Math.round(
        parseNum(
          s.runway_burn_window_months,
          Number(DEFAULT_FINANCIAL_SETTINGS.runway_burn_window_months),
        ),
      ),
    ),
  };
}

/** Adds `deltaMonths` to a `'YYYY-MM'` string and returns `'YYYY-MM'`. */
export function addMonthsToYearMonth(
  yearMonth: string,
  deltaMonths: number,
): string {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isFinite(year) || !Number.isFinite(month)) {
    return yearMonth;
  }
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  const newYear = Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12 + 12) % 12 + 1;
  return `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}`;
}

function getPreviousYearMonth(yearMonth: string): string {
  return addMonthsToYearMonth(yearMonth, -12);
}

// ============================================================================
// 1. Net Worth Timeline
// ============================================================================

/**
 * Builds a chronologically sorted Net Worth Timeline by merging `monthly_snapshots`
 * with monthly `transactions` sums (`income`, `expenses`, `savings`, `savingsRatePct`),
 * honoring `override_income` / `override_expenses` when present.
 */
export function buildNetWorthTimeline(
  snapshots: readonly MonthlySnapshot[],
  transactions: readonly Transaction[],
): NetWorthTimelinePoint[] {
  const activeSnapshots = snapshots
    .filter((s) => s.deleted_at_ms === null)
    .slice()
    .sort((a, b) => a.year_month.localeCompare(b.year_month));

  // Group active transactions by YYYY-MM
  const txByMonth = new Map<string, { income: number; expenses: number }>();
  for (const tx of transactions) {
    if (tx.deleted_at_ms !== null) continue;
    const ym = tx.date.slice(0, 7);
    let bucket = txByMonth.get(ym);
    if (!bucket) {
      bucket = { income: 0, expenses: 0 };
      txByMonth.set(ym, bucket);
    }
    if (tx.type === 'deposit' || tx.amount > 0) {
      bucket.income += Math.abs(tx.amount);
    } else if (tx.type === 'withdrawal' || tx.amount < 0) {
      bucket.expenses += Math.abs(tx.amount);
    }
  }

  const snapshotByMonth = new Map<string, MonthlySnapshot>();
  for (const snap of activeSnapshots) {
    snapshotByMonth.set(snap.year_month, snap);
  }

  const points: NetWorthTimelinePoint[] = [];

  for (let i = 0; i < activeSnapshots.length; i++) {
    const snap = activeSnapshots[i];
    const txSums = txByMonth.get(snap.year_month) ?? { income: 0, expenses: 0 };

    const isOverrideIncome = snap.override_income !== null;
    const isOverrideExpenses = snap.override_expenses !== null;

    const income = isOverrideIncome
      ? Math.max(0, snap.override_income as number)
      : txSums.income;
    const expenses = isOverrideExpenses
      ? Math.abs(snap.override_expenses as number)
      : txSums.expenses;

    const savings = income - expenses;
    const savingsRatePct = income > 0 ? (savings / income) * 100 : 0;

    const totalStocks = snap.total_stocks;
    const totalLiquidity = snap.total_liquidity;
    const totalNetWorth = snap.total_net_worth;

    const stocksPct =
      totalNetWorth > 0 ? (totalStocks / totalNetWorth) * 100 : 0;
    const liquidityPct =
      totalNetWorth > 0 ? (totalLiquidity / totalNetWorth) * 100 : 0;

    // MoM change
    const prev = i > 0 ? points[i - 1] : null;
    const momChange = prev !== null ? totalNetWorth - prev.totalNetWorth : null;
    const momChangePct =
      prev !== null && prev.totalNetWorth !== 0 && momChange !== null
        ? (momChange / Math.abs(prev.totalNetWorth)) * 100
        : null;

    // YoY change (lookup exact YYYY-MM 12 months prior)
    const prevYearYm = getPreviousYearMonth(snap.year_month);
    const prevYearSnap = snapshotByMonth.get(prevYearYm) ?? null;
    const yoyChange =
      prevYearSnap !== null
        ? totalNetWorth - prevYearSnap.total_net_worth
        : null;
    const yoyChangePct =
      prevYearSnap !== null &&
      prevYearSnap.total_net_worth !== 0 &&
      yoyChange !== null
        ? (yoyChange / Math.abs(prevYearSnap.total_net_worth)) * 100
        : null;

    // 12-month trailing moving average of expenses (matching `over time` col F)
    let movingAvg12m: number | null = null;
    if (i >= 11) {
      let sum12 = expenses;
      for (let k = i - 11; k < i; k++) {
        sum12 += points[k].expenses;
      }
      movingAvg12m = sum12 / 12;
    }

    points.push({
      yearMonth: snap.year_month,
      totalLiquidity,
      totalStocks,
      totalNetWorth,
      netWorth: totalNetWorth,
      stocksPct,
      liquidityPct,
      income,
      expenses,
      savings,
      savingsRatePct,
      momChange,
      momChangePct,
      yoyChange,
      yoyChangePct,
      movingAvg12m,
      isOverrideIncome,
      isOverrideExpenses,
    });
  }

  return points;
}

export const computeNetWorthTimeline = buildNetWorthTimeline;

// ============================================================================
// 2. Runway & Burn Rate + 12-Month No-Income Projection
// ============================================================================

/**
 * Computes 12-month moving average expenses, 18-month non-zero average monthly burn,
 * runway in months, and 12-month future no-income Net Worth projection (`over time` sheet).
 */
export function computeRunwayAndProjection(
  timeline: readonly NetWorthTimelinePoint[],
  optionsOrWindow?:
    | number
    | {
        asOfYearMonth?: string;
        burnWindowMonths?: number;
      },
): RunwayAndBurnMetrics {
  const options =
    typeof optionsOrWindow === 'number'
      ? { burnWindowMonths: optionsOrWindow }
      : optionsOrWindow;
  const burnWindow = Math.max(1, options?.burnWindowMonths ?? 18);

  if (timeline.length === 0) {
    return {
      asOfYearMonth: null,
      currentNetWorth: 0,
      movingAvg12m: null,
      avgBurn18m: 0,
      burnWindowUsed: 0,
      runwayMonths: null,
      projection12m: [],
    };
  }

  let asOfIndex = timeline.length - 1;
  if (options?.asOfYearMonth) {
    const idx = timeline.findIndex(
      (p) => p.yearMonth === options.asOfYearMonth,
    );
    if (idx !== -1) {
      asOfIndex = idx;
    } else {
      // Find latest point <= asOfYearMonth
      const fallbackIdx = timeline.reduce(
        (best, p, i) => (p.yearMonth <= options.asOfYearMonth! ? i : best),
        -1,
      );
      if (fallbackIdx !== -1) {
        asOfIndex = fallbackIdx;
      }
    }
  } else {
    // Default to the latest month with non-zero Net Worth if trailing months are empty
    for (let i = timeline.length - 1; i >= 0; i--) {
      if (timeline[i].totalNetWorth > 0) {
        asOfIndex = i;
        break;
      }
    }
  }

  const asOfPoint = timeline[asOfIndex];
  const sliceUpToAsOf = timeline.slice(0, asOfIndex + 1);

  // Last N non-zero expense months up to asOf
  const nonZeroExpenses: number[] = [];
  for (let i = sliceUpToAsOf.length - 1; i >= 0; i--) {
    if (sliceUpToAsOf[i].expenses > 0) {
      nonZeroExpenses.push(sliceUpToAsOf[i].expenses);
      if (nonZeroExpenses.length >= burnWindow) break;
    }
  }

  const burnWindowUsed = nonZeroExpenses.length;
  const avgBurn18m =
    burnWindowUsed > 0
      ? nonZeroExpenses.reduce((acc, v) => acc + v, 0) / burnWindowUsed
      : 0;

  const currentNetWorth = asOfPoint.totalNetWorth;
  const runwayMonths = avgBurn18m > 0 ? currentNetWorth / avgBurn18m : null;

  const projection12m: RunwayProjectionPoint[] = [];
  for (let m = 1; m <= 12; m++) {
    projection12m.push({
      yearMonth: addMonthsToYearMonth(asOfPoint.yearMonth, m),
      projectedNetWorth: currentNetWorth - m * avgBurn18m,
    });
  }

  return {
    asOfYearMonth: asOfPoint.yearMonth,
    currentNetWorth,
    movingAvg12m: asOfPoint.movingAvg12m,
    avgBurn18m,
    burnWindowUsed,
    runwayMonths,
    projection12m,
  };
}

export const computeRunwayAndBurn = computeRunwayAndProjection;

// ============================================================================
// 3. Expenses Breakdown
// ============================================================================

/**
 * Aggregates withdrawal transactions by Primary + Secondary category and percentages
 * for a given `'YYYY-MM'`, whole year `'YYYY'`, or `'ALL'`.
 */
export function computeExpensesBreakdown(
  transactions: readonly Transaction[],
  periodOrFilter: ExpensesBreakdownFilter = 'ALL',
): ExpensesBreakdownResult {
  let rawPeriod = 'ALL';
  if (typeof periodOrFilter === 'string') {
    rawPeriod = periodOrFilter;
  } else if (periodOrFilter && typeof periodOrFilter === 'object') {
    if (periodOrFilter.mode?.toUpperCase() === 'ALL') {
      rawPeriod = 'ALL';
    } else if (periodOrFilter.yearMonth) {
      rawPeriod = periodOrFilter.yearMonth;
    } else if (periodOrFilter.year) {
      rawPeriod = periodOrFilter.year;
    }
  }
  const normalizedPeriod =
    rawPeriod.trim().toUpperCase() === 'ALL' ? 'ALL' : rawPeriod.trim();

  const matchesPeriod = (date: string): boolean => {
    if (normalizedPeriod === 'ALL') return true;
    if (/^\d{4}$/.test(normalizedPeriod)) {
      return date.startsWith(`${normalizedPeriod}-`);
    }
    if (/^\d{4}-\d{2}$/.test(normalizedPeriod)) {
      return date.startsWith(`${normalizedPeriod}-`);
    }
    return date.startsWith(normalizedPeriod);
  };

  interface SecondaryBucket {
    displayName: string;
    amount: number;
    count: number;
  }
  interface PrimaryBucket {
    displayName: string;
    amount: number;
    count: number;
    secondaries: Map<string, SecondaryBucket>;
  }

  const primaryMap = new Map<string, PrimaryBucket>();
  let totalExpenses = 0;
  let totalCount = 0;

  for (const tx of transactions) {
    if (tx.deleted_at_ms !== null) continue;
    if (tx.type !== 'withdrawal' && tx.amount >= 0) continue;
    if (!matchesPeriod(tx.date)) continue;

    const magnitude = Math.abs(tx.amount);
    if (magnitude === 0) continue;

    const rawPrimary = tx.primary_category.trim() || 'uncategorized';
    const primaryKey = rawPrimary.toLowerCase();
    const rawSecondary = tx.secondary_category.trim();
    const secondaryKey = rawSecondary.toLowerCase();

    totalExpenses += magnitude;
    totalCount += 1;

    let pBucket = primaryMap.get(primaryKey);
    if (!pBucket) {
      pBucket = {
        displayName: rawPrimary,
        amount: 0,
        count: 0,
        secondaries: new Map(),
      };
      primaryMap.set(primaryKey, pBucket);
    }
    pBucket.amount += magnitude;
    pBucket.count += 1;

    let sBucket = pBucket.secondaries.get(secondaryKey);
    if (!sBucket) {
      sBucket = {
        displayName: rawSecondary,
        amount: 0,
        count: 0,
      };
      pBucket.secondaries.set(secondaryKey, sBucket);
    }
    sBucket.amount += magnitude;
    sBucket.count += 1;
  }

  const categories: PrimaryCategoryBreakdown[] = [];
  for (const pBucket of primaryMap.values()) {
    const subcategories: SecondaryCategoryBreakdown[] = [];
    for (const sBucket of pBucket.secondaries.values()) {
      subcategories.push({
        name: sBucket.displayName,
        amount: sBucket.amount,
        percentageOfPrimary:
          pBucket.amount > 0 ? (sBucket.amount / pBucket.amount) * 100 : 0,
        percentageOfTotal:
          totalExpenses > 0 ? (sBucket.amount / totalExpenses) * 100 : 0,
        transactionCount: sBucket.count,
      });
    }
    subcategories.sort((a, b) => b.amount - a.amount);

    categories.push({
      primaryCategory: pBucket.displayName,
      amount: pBucket.amount,
      percentage: totalExpenses > 0 ? (pBucket.amount / totalExpenses) * 100 : 0,
      transactionCount: pBucket.count,
      subcategories,
    });
  }

  categories.sort((a, b) => b.amount - a.amount);

  return {
    period: normalizedPeriod,
    totalExpenses,
    transactionCount: totalCount,
    categories,
  };
}

// ============================================================================
// 4. Monthly Category Recap Matrix
// ============================================================================

/**
 * Builds a `Category × Month` 2D grid matching the `monthly recap` sheet:
 * `abs(SUMIFS(transactions.amount, year, month, primary_category))`.
 */
export function buildMonthlyRecapMatrix(
  transactions: readonly Transaction[],
  categories: readonly Category[] = [],
  options?: { year?: string },
): MonthlyRecapMatrix {
  const yearFilter = options?.year?.trim();

  // Collect canonical primary category names (preserving first-seen casing)
  const categoryKeyToName = new Map<string, string>();
  const activeCategories = categories
    .filter((c) => c.deleted_at_ms === null && c.is_archived === 0)
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order);

  for (const cat of activeCategories) {
    const name = cat.primary_name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!categoryKeyToName.has(key)) {
      categoryKeyToName.set(key, name);
    }
  }

  const monthSet = new Set<string>();
  if (yearFilter && /^\d{4}$/.test(yearFilter)) {
    for (let m = 1; m <= 12; m++) {
      monthSet.add(`${yearFilter}-${String(m).padStart(2, '0')}`);
    }
  }

  // Accumulate signed sums per (categoryKey, yearMonth), then take abs() at the end
  const signedSums = new Map<string, Map<string, number>>();

  for (const tx of transactions) {
    if (tx.deleted_at_ms !== null) continue;
    const ym = tx.date.slice(0, 7);
    if (yearFilter && !ym.startsWith(`${yearFilter}-`)) continue;

    monthSet.add(ym);
    const rawCat = tx.primary_category.trim() || 'uncategorized';
    const catKey = rawCat.toLowerCase();
    if (!categoryKeyToName.has(catKey)) {
      categoryKeyToName.set(catKey, rawCat);
    }

    let monthMap = signedSums.get(catKey);
    if (!monthMap) {
      monthMap = new Map();
      signedSums.set(catKey, monthMap);
    }
    monthMap.set(ym, (monthMap.get(ym) ?? 0) + tx.amount);
  }

  const months = Array.from(monthSet).sort((a, b) => a.localeCompare(b));
  const categoryEntries = Array.from(categoryKeyToName.entries()).sort(
    ([, nameA], [, nameB]) => nameA.localeCompare(nameB),
  );
  const categoryNames = categoryEntries.map(([, name]) => name);

  const cells: Record<string, Record<string, number>> = {};
  const totalByCategory: Record<string, number> = {};
  const totalByMonth: Record<string, number> = {};

  for (const m of months) {
    totalByMonth[m] = 0;
  }

  let grandTotal = 0;

  for (const [catKey, catName] of categoryEntries) {
    const row: Record<string, number> = {};
    let rowSum = 0;
    const monthMap = signedSums.get(catKey);

    for (const m of months) {
      const val = Math.abs(monthMap?.get(m) ?? 0);
      row[m] = val;
      rowSum += val;
      totalByMonth[m] += val;
      grandTotal += val;
    }

    cells[catName] = row;
    totalByCategory[catName] = rowSum;
  }

  return {
    months,
    categories: categoryNames,
    cells,
    totalByCategory,
    totalByMonth,
    grandTotal,
  };
}

export const computeMonthlyCategoryRecap = buildMonthlyRecapMatrix;

// ============================================================================
// 5. FIRE Calculator
// ============================================================================

/**
 * Computes FIRE (Financial Independence, Retire Early) metrics matching `FIRE (IDEAL)`
 * FIRE & Safe Withdrawal Rate calculation.
 */
export function computeFireMetrics(input: FireCalculatorInput): FireMetrics {
  const currentNw = input.currentNw ?? input.currentNetWorth ?? 0;
  const monthlyTarget =
    input.monthlyTarget ??
    input.monthlyTargetAllowance ??
    Number(DEFAULT_FINANCIAL_SETTINGS.fire_monthly_target_allowance);
  const desiredWr =
    input.desiredWr ?? Number(DEFAULT_FINANCIAL_SETTINGS.fire_desired_wr);
  const trailingMonths = Math.max(1, input.trailingMonths ?? 12);

  const yearlyTarget = monthlyTarget * 12;
  const fuNumber = desiredWr > 0 ? yearlyTarget / desiredWr : 0;
  const fiProgressPct = fuNumber > 0 ? (currentNw / fuNumber) * 100 : 0;
  const remainingToFi = Math.max(0, fuNumber - currentNw);

  // Trailing average monthly NW change (or savings / avgMonthlySavings fallback)
  let avgMonthlyNwChange = input.avgMonthlySavings ?? 0;
  let anchorYearMonth = input.asOfYearMonth ?? null;

  if (input.timeline && input.timeline.length > 0) {
    const timeline = input.timeline;
    const endIdx = anchorYearMonth
      ? timeline.findIndex((p) => p.yearMonth === anchorYearMonth)
      : timeline.length - 1;
    const effectiveEndIdx = endIdx >= 0 ? endIdx : timeline.length - 1;
    anchorYearMonth = timeline[effectiveEndIdx].yearMonth;

    const windowSlice = timeline.slice(
      Math.max(0, effectiveEndIdx - trailingMonths + 1),
      effectiveEndIdx + 1,
    );
    const changes = windowSlice
      .map((p) => p.momChange)
      .filter((v): v is number => v !== null);

    if (changes.length > 0) {
      avgMonthlyNwChange =
        changes.reduce((acc, v) => acc + v, 0) / changes.length;
    } else if (windowSlice.length > 0) {
      avgMonthlyNwChange =
        windowSlice.reduce((acc, p) => acc + p.savings, 0) /
        windowSlice.length;
    }
  }

  let monthsLeft: number | null = null;
  if (fuNumber > 0) {
    if (currentNw >= fuNumber) {
      monthsLeft = 0;
    } else if (avgMonthlyNwChange > 0) {
      monthsLeft = Math.ceil((fuNumber - currentNw) / avgMonthlyNwChange);
    }
  }

  let fireDate: string | null = null;
  if (monthsLeft !== null) {
    const baseYm =
      anchorYearMonth ?? new Date().toISOString().slice(0, 7);
    fireDate = addMonthsToYearMonth(baseYm, monthsLeft);
  }

  const yearlyAllowance = currentNw * desiredWr;
  const monthlyAllowance = yearlyAllowance / 12;
  const dailyAllowance = yearlyAllowance / 365;
  const currentSafeAllowance: FireSafeAllowance = {
    yearly: yearlyAllowance,
    monthly: monthlyAllowance,
    daily: dailyAllowance,
  };

  const currentWr = currentNw > 0 ? yearlyTarget / currentNw : null;
  const yearsOfExpenses = yearlyTarget > 0 ? currentNw / yearlyTarget : null;

  return {
    currentNw,
    monthlyTarget,
    yearlyTarget,
    desiredWr,
    fuNumber,
    fiProgressPct,
    remainingToFi,
    avgMonthlyNwChange,
    monthsLeft,
    fireDate,
    currentSafeAllowance,
    yearlySafeAllowance: yearlyAllowance,
    monthlySafeAllowance: monthlyAllowance,
    dailySafeAllowance: dailyAllowance,
    currentWr,
    yearsOfExpenses,
  };
}
