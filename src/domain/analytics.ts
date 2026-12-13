/**
 * Pure TypeScript Financial Analytics Engine for Valora (`src/domain/analytics.ts`).
 *
 * Implements Hydrogen Plan §4:
 * - Net Worth Timeline (multi-asset wealth via `wealth.ts` + cashflow via `ledger.ts` + overrides)
 * - Runway & Burn Rate (12M Moving Avg, 18M non-zero burn avg, runway months, 1Y no-income projection)
 * - Expenses Breakdown (routed through `ledger.ts`: splits, refund linking, exclusions)
 * - Monthly Category Recap Matrix (routed through `ledger.ts`)
 * - Multi-Tier FIRE Calculator (Lean 0.75x, Regular 1.0x, Coast, Fat 1.5x),
 *   Next Milestone (10/25/50/75/100%), On Pace vs 12M Ago, and Honest Compound Projection (5/10/20/30y)
 */

import type {
  Account,
  AccountSnapshot,
  Category,
  Holding,
  HoldingSnapshot,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import { DEFAULT_FINANCIAL_SETTINGS } from '../types/models';
import { getMonthlyCashflowMap, normalizeLedger, type NormalizedLedger } from './ledger';
import { computeWealthSnapshot } from './wealth';

// ============================================================================
// Exported Types & Interfaces
// ============================================================================

export interface WealthTimelineInputs {
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
}

export interface NetWorthTimelinePoint {
  yearMonth: string; // 'YYYY-MM'
  totalLiquidity: number;
  totalStocks: number;
  totalOtherAssets: number;
  totalLiabilities: number;
  totalAssets: number;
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
      ledger?: NormalizedLedger;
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

export interface FireTierSummary {
  tier: 'lean' | 'regular' | 'fat';
  label: string;
  multiplier: number;
  fuNumber: number;
  progressPct: number;
  remaining: number;
  monthsLeft: number | null;
  fireDate: string | null;
}

export interface CoastFireSummary {
  tier: 'coast';
  label: string;
  yearsToRetirement: number;
  annualRealReturn: number;
  coastNumber: number;
  isCoastReached: boolean;
  progressPct: number;
  remaining: number;
}

export type FireMilestoneThreshold = 10 | 25 | 50 | 75 | 100;

export interface FireMilestone {
  thresholdPct: FireMilestoneThreshold;
  targetAmount: number;
  remainingAmount: number;
  isReached: boolean;
  projectedYearMonth: string | null;
  projectedLabel: string | null; // e.g. 'Mar 2029'
}

export interface OnPaceStatus {
  status: 'ahead' | 'on_pace' | 'behind' | 'insufficient_data';
  currentNw: number;
  nw12mAgo: number | null;
  delta12m: number | null;
  expectedDelta12m: number | null;
}

export interface CompoundProjectionHorizon {
  years: number;
  months: number;
  projectedNetWorth: number;
  totalContributions: number;
  totalGrowth: number;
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
  annualRealReturn?: number; // default 0.05 (5%)
  yearsToRetirement?: number; // default 20 (for Coast FIRE)
  leanMultiplier?: number; // default 0.75
  fatMultiplier?: number; // default 1.5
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
  avgMonthlySavings: number;
  monthsLeft: number | null; // null if not progressing toward FI
  fireDate: string | null; // 'YYYY-MM'
  currentSafeAllowance: FireSafeAllowance;
  yearlySafeAllowance: number;
  monthlySafeAllowance: number;
  dailySafeAllowance: number;
  currentWr: number | null; // decimal, yearlyTarget / currentNw
  yearsOfExpenses: number | null; // currentNw / yearlyTarget
  // v2 Multi-tier FIRE, Milestones, Pace & Honest Compound Projection
  tiers: {
    lean: FireTierSummary;
    regular: FireTierSummary;
    coast: CoastFireSummary;
    fat: FireTierSummary;
  };
  milestones: FireMilestone[];
  nextMilestone: FireMilestone | null;
  onPaceVs12mAgo: OnPaceStatus;
  annualRealReturn: number;
  compoundProjection: CompoundProjectionHorizon[];
}

export interface AnalyticsSettings {
  currencySymbol: string;
  fireMonthlyTarget: number;
  fireDesiredWr: number;
  runwayBurnWindowMonths: number;
}

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

// ============================================================================
// Helpers
// ============================================================================

export function parseAnalyticsSettings(
  settings?: Record<string, string>,
): AnalyticsSettings {
  const s = settings ?? {};
  const parseNum = (val: string | undefined, fallback: number): number => {
    if (val === undefined) return fallback;
    const trimmed = val.trim();
    if (trimmed === '') return fallback;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : fallback;
  };

  const trimmedCurrency = s.currency_symbol?.trim();
  return {
    currencySymbol:
      trimmedCurrency || DEFAULT_FINANCIAL_SETTINGS.currency_symbol,
    fireMonthlyTarget: Math.max(
      0,
      parseNum(
        s.fire_monthly_target_allowance,
        Number(DEFAULT_FINANCIAL_SETTINGS.fire_monthly_target_allowance),
      ),
    ),
    fireDesiredWr: Math.max(
      0,
      parseNum(
        s.fire_desired_wr,
        Number(DEFAULT_FINANCIAL_SETTINGS.fire_desired_wr),
      ),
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
  const parts = yearMonth.split('-');
  if (parts.length !== 2) return yearMonth;
  const yStr = parts[0].trim();
  const mStr = parts[1].trim();
  if (!yStr || !mStr) return yearMonth;
  const year = Number(yStr);
  const month = Number(mStr);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isFinite(deltaMonths)
  ) {
    return yearMonth;
  }
  const totalMonths = year * 12 + (month - 1) + Math.trunc(deltaMonths);
  const newYear = Math.floor(totalMonths / 12);
  const newMonth = ((totalMonths % 12) + 12) % 12 + 1;
  return `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}`;
}

export function getCurrentYearMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Resolves the index in `timeline` for `asOfYearMonth`:
 * - Exact match if present
 * - Otherwise the latest point with `yearMonth <= asOfYearMonth`
 * - Otherwise `-1` (when `timeline` is empty or `asOfYearMonth < timeline[0].yearMonth`).
 */
function resolveAsOfIndex(
  timeline: readonly NetWorthTimelinePoint[],
  asOfYearMonth?: string,
): number {
  if (timeline.length === 0) return -1;
  if (!asOfYearMonth) return timeline.length - 1;
  let best = -1;
  for (let i = 0; i < timeline.length; i++) {
    const ym = timeline[i].yearMonth;
    if (ym === asOfYearMonth) return i;
    if (ym < asOfYearMonth && (best === -1 || ym >= timeline[best].yearMonth)) {
      best = i;
    }
  }
  return best;
}

/**
 * Shared trailing average monthly savings estimator across a timeline window:
 * averages `savings` across active cashflow months (`income > 0 || expenses > 0 || savings !== 0`),
 * falling back to average Net Worth `momChange` when no cashflow months exist.
 */
function computeTrailingAvgMonthlySavings(
  windowSlice: readonly NetWorthTimelinePoint[],
): number {
  if (windowSlice.length === 0) return 0;
  const cashflowMonths = windowSlice.filter(
    (p) => p.income > 0 || p.expenses > 0 || p.savings !== 0,
  );
  if (cashflowMonths.length > 0) {
    return (
      cashflowMonths.reduce((acc, p) => acc + p.savings, 0) /
      cashflowMonths.length
    );
  }
  const changes = windowSlice
    .map((p) => p.momChange)
    .filter((v): v is number => v !== null);
  if (changes.length > 0) {
    return changes.reduce((acc, v) => acc + v, 0) / changes.length;
  }
  return 0;
}

/**
 * Converts an annual effective real return rate into the equivalent monthly
 * effective compounding rate `(1 + r)^(1/12) - 1`, clamping `r <= -1` to `-1`.
 */
function toEffectiveMonthlyRate(annualRealReturn: number): number {
  if (!Number.isFinite(annualRealReturn)) return 0;
  if (annualRealReturn <= -1) return -1;
  return Math.pow(1 + annualRealReturn, 1 / 12) - 1;
}

/**
 * Caps a timeline at `maxYearMonth` (defaulting to the current local month)
 * and trims trailing completely-empty snapshot stubs (0 assets, 0 liabilities, 0 NW)
 * when earlier non-empty snapshots exist.
 */
export function filterEffectiveTimeline(
  timeline: readonly NetWorthTimelinePoint[],
  maxYearMonth: string = getCurrentYearMonth(),
): NetWorthTimelinePoint[] {
  const capped = timeline.filter((pt) => pt.yearMonth <= maxYearMonth);
  const hasAnyWealth = capped.some(
    (pt) =>
      pt.totalAssets !== 0 ||
      pt.totalLiabilities !== 0 ||
      pt.totalNetWorth !== 0,
  );
  if (!hasAnyWealth) return capped;

  let end = capped.length;
  while (
    end > 1 &&
    capped[end - 1].totalAssets === 0 &&
    capped[end - 1].totalLiabilities === 0 &&
    capped[end - 1].totalNetWorth === 0
  ) {
    end--;
  }
  return capped.slice(0, end);
}

export function formatYearMonthLabel(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  const m = Number(mStr);
  if (!Number.isInteger(m) || m < 1 || m > 12) return yearMonth;
  return `${MONTH_ABBR[m - 1]} ${yStr}`;
}

function getPreviousYearMonth(yearMonth: string): string {
  return addMonthsToYearMonth(yearMonth, -12);
}

// ============================================================================
// 1. Net Worth Timeline
// ============================================================================

/**
 * Builds a chronologically sorted Net Worth Timeline by computing monthly multi-asset
 * wealth from `wealthInputs` (via `wealth.ts`) and monthly cashflow from `transactions`
 * (via `ledger.ts`), honoring `override_income` / `override_expenses` when present.
 */
export function buildNetWorthTimeline(
  snapshots: readonly MonthlySnapshot[],
  transactions: readonly Transaction[],
  wealthInputs?: WealthTimelineInputs,
): NetWorthTimelinePoint[] {
  // Deduplicate active snapshots by year_month (latest updated_at_ms wins)
  const snapshotByMonth = new Map<string, MonthlySnapshot>();
  for (let i = 0; i < snapshots.length; i++) {
    const s = snapshots[i];
    if (s.deleted_at_ms !== null) continue;
    const existing = snapshotByMonth.get(s.year_month);
    if (!existing || s.updated_at_ms >= existing.updated_at_ms) {
      snapshotByMonth.set(s.year_month, s);
    }
  }
  const activeSnapshots = Array.from(snapshotByMonth.values()).sort((a, b) =>
    a.year_month.localeCompare(b.year_month),
  );

  // Pre-index wealth snapshots by year_month to avoid O(M * S) rescans
  const accSnapsByMonth = new Map<string, AccountSnapshot[]>();
  const holdSnapsByMonth = new Map<string, HoldingSnapshot[]>();
  if (wealthInputs) {
    for (let i = 0; i < wealthInputs.accountSnapshots.length; i++) {
      const s = wealthInputs.accountSnapshots[i];
      if (s.deleted_at_ms !== null) continue;
      let list = accSnapsByMonth.get(s.year_month);
      if (!list) {
        list = [];
        accSnapsByMonth.set(s.year_month, list);
      }
      list.push(s);
    }
    for (let i = 0; i < wealthInputs.holdingSnapshots.length; i++) {
      const s = wealthInputs.holdingSnapshots[i];
      if (s.deleted_at_ms !== null) continue;
      let list = holdSnapsByMonth.get(s.year_month);
      if (!list) {
        list = [];
        holdSnapsByMonth.set(s.year_month, list);
      }
      list.push(s);
    }
  }

  const txByMonth = getMonthlyCashflowMap(transactions);

  const points: NetWorthTimelinePoint[] = [];
  const pointByMonth = new Map<string, NetWorthTimelinePoint>();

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

    let totalLiquidity = 0;
    let totalStocks = 0;
    let totalOtherAssets = 0;
    let totalLiabilities = 0;
    let totalAssets = 0;
    let totalNetWorth = 0;

    if (wealthInputs) {
      const w = computeWealthSnapshot({
        accounts: wealthInputs.accounts,
        holdings: wealthInputs.holdings,
        accountSnapshots: accSnapsByMonth.get(snap.year_month) ?? [],
        holdingSnapshots: holdSnapsByMonth.get(snap.year_month) ?? [],
        yearMonth: snap.year_month,
        includeArchived: true,
      });
      totalLiquidity = w.totalLiquidity;
      totalStocks = w.totalHoldings;
      totalOtherAssets = w.totalOtherAssets;
      totalLiabilities = w.totalLiabilities;
      totalAssets = w.totalAssets;
      totalNetWorth = w.totalNetWorth;
    }

    const weightDenominator = totalAssets > 0 ? totalAssets : totalNetWorth;
    const stocksPct =
      weightDenominator > 0 ? (totalStocks / weightDenominator) * 100 : 0;
    const liquidityPct =
      weightDenominator > 0 ? (totalLiquidity / weightDenominator) * 100 : 0;

    // Strict calendar MoM change (lookup exact YYYY-MM 1 month prior)
    const prevMonthYm = addMonthsToYearMonth(snap.year_month, -1);
    const prev = pointByMonth.get(prevMonthYm) ?? null;
    const momChange = prev !== null ? totalNetWorth - prev.totalNetWorth : null;
    const momChangePct =
      prev !== null && prev.totalNetWorth !== 0 && momChange !== null
        ? (momChange / Math.abs(prev.totalNetWorth)) * 100
        : null;

    // YoY change (lookup exact YYYY-MM 12 months prior)
    const prevYearYm = getPreviousYearMonth(snap.year_month);
    const prevYearPoint = pointByMonth.get(prevYearYm) ?? null;
    const yoyChange =
      prevYearPoint !== null
        ? totalNetWorth - prevYearPoint.totalNetWorth
        : null;
    const yoyChangePct =
      prevYearPoint !== null &&
      prevYearPoint.totalNetWorth !== 0 &&
      yoyChange !== null
        ? (yoyChange / Math.abs(prevYearPoint.totalNetWorth)) * 100
        : null;

    // 12-month trailing calendar moving average of expenses (requires all 12 calendar months)
    let movingAvg12m: number | null = null;
    if (points.length >= 11) {
      let sum12 = expenses;
      let complete = true;
      for (let offset = 1; offset <= 11; offset++) {
        const priorPt = pointByMonth.get(
          addMonthsToYearMonth(snap.year_month, -offset),
        );
        if (!priorPt) {
          complete = false;
          break;
        }
        sum12 += priorPt.expenses;
      }
      if (complete) {
        movingAvg12m = sum12 / 12;
      }
    }

    const pt: NetWorthTimelinePoint = {
      yearMonth: snap.year_month,
      totalLiquidity,
      totalStocks,
      totalOtherAssets,
      totalLiabilities,
      totalAssets,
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
    };

    points.push(pt);
    pointByMonth.set(snap.year_month, pt);
  }

  return points;
}

export const computeNetWorthTimeline = buildNetWorthTimeline;

// ============================================================================
// 2. Runway & Burn Rate + 12-Month No-Income Projection
// ============================================================================

/**
 * Computes 12-month moving average expenses, 18-month non-zero average monthly burn,
 * runway in months, and 12-month future no-income Net Worth projection.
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

  const asOfIndex = resolveAsOfIndex(timeline, options?.asOfYearMonth);
  if (asOfIndex === -1) {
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

  const asOfPoint = timeline[asOfIndex];
  const sliceUpToAsOf = timeline.slice(0, asOfIndex + 1);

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
  const runwayMonths =
    avgBurn18m > 0 ? Math.max(0, currentNetWorth / avgBurn18m) : null;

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

/**
 * Projects Net Worth 12 months forward from the latest valid timeline point
 * using trailing average monthly savings and effective monthly compounding `(1 + r)^(1/12) - 1`.
 */
export function computeNetWorthGrowthProjection12m(
  timeline: readonly NetWorthTimelinePoint[],
  options?: {
    asOfYearMonth?: string;
    annualRealReturn?: number;
    trailingMonths?: number;
  },
): RunwayProjectionPoint[] {
  const asOfIndex = resolveAsOfIndex(timeline, options?.asOfYearMonth);
  if (asOfIndex === -1) return [];

  const annualRealReturn = options?.annualRealReturn ?? 0.05;
  const trailingMonths = Math.max(1, options?.trailingMonths ?? 12);

  const asOfPoint = timeline[asOfIndex];
  const windowSlice = timeline.slice(
    Math.max(0, asOfIndex - trailingMonths + 1),
    asOfIndex + 1,
  );

  const avgMonthlySavings = computeTrailingAvgMonthlySavings(windowSlice);
  const monthlyRate = toEffectiveMonthlyRate(annualRealReturn);

  let nw = asOfPoint.totalNetWorth;
  const projection12m: RunwayProjectionPoint[] = [];
  for (let m = 1; m <= 12; m++) {
    nw = nw * (1 + monthlyRate) + avgMonthlySavings;
    projection12m.push({
      yearMonth: addMonthsToYearMonth(asOfPoint.yearMonth, m),
      projectedNetWorth: nw,
    });
  }

  return projection12m;
}

// ============================================================================
// 3. Expenses Breakdown (routed through ledger.ts)
// ============================================================================

/**
 * Aggregates net withdrawal expenses by Primary + Secondary category and percentages
 * for a given `'YYYY-MM'`, whole year `'YYYY'`, or `'ALL'`.
 * Honors split_parent deduplication, refund_of_tx_id netting, and exclude_from_stats.
 */
export function computeExpensesBreakdown(
  transactions: readonly Transaction[],
  periodOrFilter: ExpensesBreakdownFilter = 'ALL',
  options?: { ledger?: NormalizedLedger },
): ExpensesBreakdownResult {
  let rawPeriod = 'ALL';
  let filterLedger: NormalizedLedger | undefined;
  if (typeof periodOrFilter === 'string') {
    rawPeriod = periodOrFilter;
  } else if (periodOrFilter && typeof periodOrFilter === 'object') {
    filterLedger = periodOrFilter.ledger;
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

  const ledger = options?.ledger ?? filterLedger ?? normalizeLedger(transactions);
  const primaryMap = new Map<string, PrimaryBucket>();
  let totalExpenses = 0;
  let totalCount = 0;

  for (let i = 0; i < ledger.leafEntries.length; i++) {
    const entry = ledger.leafEntries[i];
    if (entry.kind !== 'expense') continue;
    if (!matchesPeriod(entry.tx.date)) continue;

    const magnitude = entry.netAmount;
    if (magnitude <= 0) continue;

    const rawPrimary = entry.tx.primary_category.trim() || 'uncategorized';
    const primaryKey = rawPrimary.toLowerCase();
    const rawSecondary = entry.tx.secondary_category.trim();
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
// 4. Monthly Category Recap Matrix (routed through ledger.ts)
// ============================================================================

/**
 * Builds a `Category × Month` 2D grid (`abs(SUMIFS)`), routed through `ledger.ts`
 * so split parents, refund linking, and stats exclusions are respected.
 */
export function buildMonthlyRecapMatrix(
  transactions: readonly Transaction[],
  categories: readonly Category[] = [],
  options?: { year?: string; ledger?: NormalizedLedger },
): MonthlyRecapMatrix {
  const yearFilter = options?.year?.trim();

  const categoryKeyToName = new Map<string, string>();
  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i];
    if (cat.deleted_at_ms !== null || cat.is_archived !== 0) continue;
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

  const ledger = options?.ledger ?? normalizeLedger(transactions);
  const signedSums = new Map<string, Map<string, number>>();

  for (let i = 0; i < ledger.leafEntries.length; i++) {
    const entry = ledger.leafEntries[i];
    const ym = entry.yearMonth;
    if (yearFilter && !ym.startsWith(`${yearFilter}-`)) continue;

    monthSet.add(ym);
    const rawCat = entry.tx.primary_category.trim() || 'uncategorized';
    const catKey = rawCat.toLowerCase();
    if (!categoryKeyToName.has(catKey)) {
      categoryKeyToName.set(catKey, rawCat);
    }

    let monthMap = signedSums.get(catKey);
    if (!monthMap) {
      monthMap = new Map();
      signedSums.set(catKey, monthMap);
    }
    const signedAmt = entry.kind === 'income' ? entry.netAmount : -entry.netAmount;
    monthMap.set(ym, (monthMap.get(ym) ?? 0) + signedAmt);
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
// 5. Multi-Tier FIRE & Honest Compound Projection
// ============================================================================

export function computeCompoundProjection(input: {
  currentNw: number;
  avgMonthlySavings: number;
  annualRealReturn?: number;
  horizons?: readonly number[];
}): CompoundProjectionHorizon[] {
  const {
    currentNw,
    avgMonthlySavings,
    annualRealReturn = 0.05,
    horizons = [5, 10, 20, 30],
  } = input;

  const monthlyRate = toEffectiveMonthlyRate(annualRealReturn);

  return horizons.map((years) => {
    const months = Math.max(0, Math.round(years * 12));
    let projectedNetWorth: number;
    if (months === 0) {
      projectedNetWorth = currentNw;
    } else if (monthlyRate <= -1) {
      projectedNetWorth = avgMonthlySavings;
    } else if (Math.abs(monthlyRate) < 1e-12) {
      projectedNetWorth = currentNw + avgMonthlySavings * months;
    } else {
      const compoundFactor = Math.pow(1 + monthlyRate, months);
      projectedNetWorth =
        currentNw * compoundFactor +
        avgMonthlySavings * ((compoundFactor - 1) / monthlyRate);
    }
    const totalContributions = avgMonthlySavings * months;
    const totalGrowth = projectedNetWorth - currentNw - totalContributions;

    return {
      years,
      months,
      projectedNetWorth,
      totalContributions,
      totalGrowth,
    };
  });
}

function estimateMonthsToTarget(params: {
  currentNw: number;
  targetAmount: number;
  avgMonthlySavings: number;
  annualRealReturn: number;
}): number | null {
  const {
    currentNw,
    targetAmount,
    avgMonthlySavings,
    annualRealReturn,
  } = params;
  if (targetAmount <= 0) return null;
  if (currentNw >= targetAmount) return 0;
  const monthlyRate = toEffectiveMonthlyRate(annualRealReturn);
  const monthlyContribution = avgMonthlySavings;
  if (monthlyRate <= -1) {
    return monthlyContribution >= targetAmount ? 1 : null;
  }
  const tolerance = 1e-9 * Math.max(1, targetAmount);
  if ((currentNw > 0 && monthlyRate > 0) || monthlyContribution > 0) {
    let nw = currentNw;
    for (let m = 1; m <= 1200; m++) {
      const next = nw * (1 + monthlyRate) + monthlyContribution;
      if (next >= targetAmount - tolerance) return m;
      if (next <= nw && monthlyContribution <= 0) return null;
      nw = next;
    }
  }
  return null;
}

function buildFireTierSummary(params: {
  tier: 'lean' | 'regular' | 'fat';
  label: string;
  multiplier: number;
  baseFuNumber: number;
  currentNw: number;
  avgMonthlySavings: number;
  annualRealReturn: number;
  baseYearMonth: string;
}): FireTierSummary {
  const fuNumber = params.baseFuNumber * params.multiplier;
  const progressPct = fuNumber > 0 ? (params.currentNw / fuNumber) * 100 : 0;
  const remaining = Math.max(0, fuNumber - params.currentNw);

  const monthsLeft = estimateMonthsToTarget({
    currentNw: params.currentNw,
    targetAmount: fuNumber,
    avgMonthlySavings: params.avgMonthlySavings,
    annualRealReturn: params.annualRealReturn,
  });

  const fireDate =
    monthsLeft !== null
      ? addMonthsToYearMonth(params.baseYearMonth, monthsLeft)
      : null;

  return {
    tier: params.tier,
    label: params.label,
    multiplier: params.multiplier,
    fuNumber,
    progressPct,
    remaining,
    monthsLeft,
    fireDate,
  };
}

/**
 * Computes Multi-Tier FIRE (`Lean`, `Regular`, `Coast`, `Fat`),
 * milestone thresholds (`10%`, `25%`, `50%`, `75%`, `100%`),
 * `On pace vs 12M ago` status, and Honest Compound Projection (`5/10/20/30` years).
 */
export function computeFireMetrics(input: FireCalculatorInput): FireMetrics {
  let resolvedCurrentNw = input.currentNw ?? input.currentNetWorth;
  const monthlyTarget =
    input.monthlyTarget ??
    input.monthlyTargetAllowance ??
    Number(DEFAULT_FINANCIAL_SETTINGS.fire_monthly_target_allowance);
  const desiredWr =
    input.desiredWr ?? Number(DEFAULT_FINANCIAL_SETTINGS.fire_desired_wr);
  const trailingMonths = Math.max(1, input.trailingMonths ?? 12);
  const annualRealReturn = input.annualRealReturn ?? 0.05;
  const yearsToRetirement = Math.max(0, input.yearsToRetirement ?? 20);
  const leanMultiplier = input.leanMultiplier ?? 0.75;
  const fatMultiplier = input.fatMultiplier ?? 1.5;

  const yearlyTarget = monthlyTarget * 12;
  const fuNumber = desiredWr > 0 ? yearlyTarget / desiredWr : 0;

  let avgMonthlyNwChange = input.avgMonthlySavings ?? 0;
  let avgMonthlySavings = input.avgMonthlySavings ?? 0;
  let anchorYearMonth = input.asOfYearMonth ?? null;
  let nw12mAgo: number | null = null;

  if (input.timeline && input.timeline.length > 0) {
    const timeline = input.timeline;
    const effectiveEndIdx = resolveAsOfIndex(
      timeline,
      anchorYearMonth ?? undefined,
    );

    if (effectiveEndIdx >= 0) {
      anchorYearMonth = timeline[effectiveEndIdx].yearMonth;
      if (resolvedCurrentNw === undefined) {
        resolvedCurrentNw = timeline[effectiveEndIdx].totalNetWorth;
      }

      const windowSlice = timeline.slice(
        Math.max(0, effectiveEndIdx - trailingMonths + 1),
        effectiveEndIdx + 1,
      );

      if (input.avgMonthlySavings === undefined && windowSlice.length > 0) {
        avgMonthlySavings = computeTrailingAvgMonthlySavings(windowSlice);
      }

      const changes = windowSlice
        .map((p) => p.momChange)
        .filter((v): v is number => v !== null);

      if (changes.length > 0) {
        avgMonthlyNwChange =
          changes.reduce((acc, v) => acc + v, 0) / changes.length;
      } else if (windowSlice.length > 0) {
        avgMonthlyNwChange = avgMonthlySavings;
      }

      const target12mYm = addMonthsToYearMonth(anchorYearMonth, -12);
      const point12m = timeline.find((p) => p.yearMonth === target12mYm);
      if (point12m) {
        nw12mAgo = point12m.totalNetWorth;
      }
    }
  }

  const currentNw = resolvedCurrentNw ?? 0;
  const fiProgressPct = fuNumber > 0 ? (currentNw / fuNumber) * 100 : 0;
  const remainingToFi = Math.max(0, fuNumber - currentNw);

  const baseYm = anchorYearMonth ?? getCurrentYearMonth();

  const regularTier = buildFireTierSummary({
    tier: 'regular',
    label: 'Regular FIRE',
    multiplier: 1.0,
    baseFuNumber: fuNumber,
    currentNw,
    avgMonthlySavings,
    annualRealReturn,
    baseYearMonth: baseYm,
  });

  const leanTier = buildFireTierSummary({
    tier: 'lean',
    label: 'Lean FIRE',
    multiplier: leanMultiplier,
    baseFuNumber: fuNumber,
    currentNw,
    avgMonthlySavings,
    annualRealReturn,
    baseYearMonth: baseYm,
  });

  const fatTier = buildFireTierSummary({
    tier: 'fat',
    label: 'Fat FIRE',
    multiplier: fatMultiplier,
    baseFuNumber: fuNumber,
    currentNw,
    avgMonthlySavings,
    annualRealReturn,
    baseYearMonth: baseYm,
  });

  const coastNumber =
    fuNumber > 0 && annualRealReturn > -1
      ? fuNumber / Math.pow(1 + annualRealReturn, yearsToRetirement)
      : 0;
  const coastTier: CoastFireSummary = {
    tier: 'coast',
    label: 'Coast FIRE',
    yearsToRetirement,
    annualRealReturn,
    coastNumber,
    isCoastReached: coastNumber > 0 && currentNw >= coastNumber,
    progressPct: coastNumber > 0 ? (currentNw / coastNumber) * 100 : 0,
    remaining: Math.max(0, coastNumber - currentNw),
  };

  const thresholds: readonly FireMilestoneThreshold[] = [10, 25, 50, 75, 100];
  const milestones: FireMilestone[] = thresholds.map((thresholdPct) => {
    const targetAmount = fuNumber * (thresholdPct / 100);
    const remainingAmount = Math.max(0, targetAmount - currentNw);
    const isReached = fuNumber > 0 && currentNw >= targetAmount;

    let projectedYearMonth: string | null = null;
    if (fuNumber > 0) {
      if (isReached) {
        projectedYearMonth = baseYm;
      } else {
        const m = estimateMonthsToTarget({
          currentNw,
          targetAmount,
          avgMonthlySavings,
          annualRealReturn,
        });
        if (m !== null) {
          projectedYearMonth = addMonthsToYearMonth(baseYm, m);
        }
      }
    }

    return {
      thresholdPct,
      targetAmount,
      remainingAmount,
      isReached,
      projectedYearMonth,
      projectedLabel: projectedYearMonth
        ? formatYearMonthLabel(projectedYearMonth)
        : null,
    };
  });

  const nextMilestone =
    fuNumber > 0 ? (milestones.find((m) => !m.isReached) ?? null) : null;

  let onPaceVs12mAgo: OnPaceStatus;
  if (nw12mAgo === null) {
    onPaceVs12mAgo = {
      status: 'insufficient_data',
      currentNw,
      nw12mAgo: null,
      delta12m: null,
      expectedDelta12m: null,
    };
  } else {
    const delta12m = currentNw - nw12mAgo;
    const monthlyRate = toEffectiveMonthlyRate(annualRealReturn);
    let expectedEndNw = nw12mAgo;
    for (let m = 0; m < 12; m++) {
      expectedEndNw = expectedEndNw * (1 + monthlyRate) + avgMonthlySavings;
    }
    const expectedDelta12m = expectedEndNw - nw12mAgo;
    const tol = Math.abs(expectedDelta12m) * 0.02;
    let status: OnPaceStatus['status'] = 'on_pace';
    if (delta12m > expectedDelta12m + tol) {
      status = 'ahead';
    } else if (delta12m < expectedDelta12m - tol) {
      status = 'behind';
    }
    onPaceVs12mAgo = {
      status,
      currentNw,
      nw12mAgo,
      delta12m,
      expectedDelta12m,
    };
  }

  const compoundProjection = computeCompoundProjection({
    currentNw,
    avgMonthlySavings,
    annualRealReturn,
    horizons: [5, 10, 20, 30],
  });

  const nonNegativeNw = Math.max(0, currentNw);
  const yearlyAllowance = nonNegativeNw * Math.max(0, desiredWr);
  const monthlyAllowance = yearlyAllowance / 12;
  const dailyAllowance = yearlyAllowance / 365;
  const currentSafeAllowance: FireSafeAllowance = {
    yearly: yearlyAllowance,
    monthly: monthlyAllowance,
    daily: dailyAllowance,
  };

  const currentWr = currentNw > 0 ? yearlyTarget / currentNw : null;
  const yearsOfExpenses =
    yearlyTarget > 0 ? Math.max(0, currentNw / yearlyTarget) : null;

  return {
    currentNw,
    monthlyTarget,
    yearlyTarget,
    desiredWr,
    fuNumber,
    fiProgressPct,
    remainingToFi,
    avgMonthlyNwChange,
    avgMonthlySavings,
    monthsLeft: regularTier.monthsLeft,
    fireDate: regularTier.fireDate,
    currentSafeAllowance,
    yearlySafeAllowance: yearlyAllowance,
    monthlySafeAllowance: monthlyAllowance,
    dailySafeAllowance: dailyAllowance,
    currentWr,
    yearsOfExpenses,
    tiers: {
      lean: leanTier,
      regular: regularTier,
      coast: coastTier,
      fat: fatTier,
    },
    milestones,
    nextMilestone,
    onPaceVs12mAgo,
    annualRealReturn,
    compoundProjection,
  };
}
