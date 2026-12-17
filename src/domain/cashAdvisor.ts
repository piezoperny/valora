/**
 * Pure TypeScript Cash & Invest Advisor (`src/domain/cashAdvisor.ts`).
 *
 * Compares liquid available cash (Checking + Savings + Cash on hand minus Credit Card balance)
 * against a target emergency runway (`targetRunwayMonths * avgMonthlyExpense`) plus an
 * optional one-off extra cash reserve, producing an actionable investable surplus or shortfall.
 */

import type {
  Account,
  AccountSnapshot,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import { addMonthsToYearMonth, getCurrentYearMonth } from './analytics';
import { normalizeLedger, type NormalizedLedger } from './ledger';
import { computeWealthSnapshot } from './wealth';

export const CASH_ADVISOR_SETTING_KEY = 'cash_advisor_config_json';
export const CASH_ADVISOR_ROUNDING_STEP = 500;

export type CashAdvisorExpenseWindow = 6 | 12;

export type CashAdvisorStatus =
  | 'ready_to_invest'
  | 'on_target'
  | 'build_cushion'
  | 'insufficient_data';

export interface CashAdvisorConfig {
  targetRunwayMonths: number;
  expenseWindowMonths: CashAdvisorExpenseWindow;
  manualMonthlyExpense: number | null;
  extraCashReserve: number;
}

export const DEFAULT_CASH_ADVISOR_CONFIG: Readonly<CashAdvisorConfig> = {
  targetRunwayMonths: 9,
  expenseWindowMonths: 12,
  manualMonthlyExpense: null,
  extraCashReserve: 0,
};

export interface CashAdvisorInput {
  transactions: readonly Transaction[];
  accounts: readonly Account[];
  accountSnapshots: readonly AccountSnapshot[];
  monthlySnapshots?: readonly MonthlySnapshot[];
  config?: Partial<CashAdvisorConfig>;
  asOfYearMonth?: string;
  ledger?: NormalizedLedger;
}

export interface CashAdvisorResult {
  asOfYearMonth: string;
  config: CashAdvisorConfig;
  grossLiquidity: number;
  creditCardBalance: number;
  availableCash: number;
  hasLiquidityData: boolean;
  computedAvgMonthlyExpense: number;
  expenseMonthsUsed: number;
  usedCurrentMonthFallback: boolean;
  isManualExpenseOverride: boolean;
  effectiveMonthlyExpense: number;
  emergencyFundTarget: number;
  extraCashReserve: number;
  totalCashTarget: number;
  currentRunwayMonths: number | null;
  runwayAfterReserveMonths: number | null;
  deltaAmount: number;
  investableSurplus: number;
  cushionShortfall: number;
  /** Magnitude rounded to nearest €500 when |deltaAmount| >= 500, else 0 */
  recommendedActionAmount: number;
  coverageRatio: number | null;
  coveragePct: number | null;
  status: CashAdvisorStatus;
}

function clampRunwayMonths(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(1, Math.min(36, num));
  return Math.round(clamped * 2) / 2;
}

function parseExpenseWindow(
  value: unknown,
  fallback: CashAdvisorExpenseWindow,
): CashAdvisorExpenseWindow {
  return Number(value) === 6 ? 6 : Number(value) === 12 ? 12 : fallback;
}

function parseOptionalPositiveNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

function parseNonNegativeNumber(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 100) / 100;
}

export function normalizeCashAdvisorConfig(
  partial?: Partial<CashAdvisorConfig> | null,
): CashAdvisorConfig {
  return {
    targetRunwayMonths: clampRunwayMonths(
      partial?.targetRunwayMonths,
      DEFAULT_CASH_ADVISOR_CONFIG.targetRunwayMonths,
    ),
    expenseWindowMonths: parseExpenseWindow(
      partial?.expenseWindowMonths,
      DEFAULT_CASH_ADVISOR_CONFIG.expenseWindowMonths,
    ),
    manualMonthlyExpense: parseOptionalPositiveNumber(
      partial?.manualMonthlyExpense,
    ),
    extraCashReserve: parseNonNegativeNumber(
      partial?.extraCashReserve,
      DEFAULT_CASH_ADVISOR_CONFIG.extraCashReserve,
    ),
  };
}

export function parseCashAdvisorConfig(raw?: string): CashAdvisorConfig {
  if (!raw) return { ...DEFAULT_CASH_ADVISOR_CONFIG };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_CASH_ADVISOR_CONFIG };
    }
    return normalizeCashAdvisorConfig(parsed as Partial<CashAdvisorConfig>);
  } catch {
    return { ...DEFAULT_CASH_ADVISOR_CONFIG };
  }
}

export function serializeCashAdvisorConfig(
  config: Partial<CashAdvisorConfig>,
): string {
  return JSON.stringify(normalizeCashAdvisorConfig(config));
}

const LIQUID_ACCOUNT_GROUPS = new Set([
  'cash_liquidity',
  'cash_on_hand',
  'savings',
]);

export function computeCashAdvisor(input: CashAdvisorInput): CashAdvisorResult {
  const asOfYearMonth = input.asOfYearMonth ?? getCurrentYearMonth();
  const config = normalizeCashAdvisorConfig(input.config);
  const ledger = input.ledger ?? normalizeLedger(input.transactions);

  // 1. Compute available liquid cash minus credit card balances as of `asOfYearMonth`
  const cappedAccSnaps = input.accountSnapshots.filter(
    (s) => s.deleted_at_ms === null && s.year_month <= asOfYearMonth,
  );
  const wealth = computeWealthSnapshot({
    accounts: input.accounts,
    holdings: [],
    accountSnapshots: cappedAccSnaps,
    holdingSnapshots: [],
    activeAtYearMonth: asOfYearMonth,
  });

  const grossLiquidity = Math.max(0, wealth.totalLiquidity);
  let creditCardBalance = 0;
  let hasLiquidityData = false;

  for (let i = 0; i < wealth.accountItems.length; i++) {
    const item = wealth.accountItems[i];
    if (
      !item.isLiability &&
      LIQUID_ACCOUNT_GROUPS.has(item.account.group_type) &&
      item.yearMonth !== null
    ) {
      hasLiquidityData = true;
    }
    if (item.account.group_type === 'credit_card' && item.balance > 0) {
      creditCardBalance += item.balance;
    }
  }

  const availableCash = Math.max(0, grossLiquidity - creditCardBalance);

  // 2. Compute average monthly expense over completed trailing months (honoring snapshot overrides)
  const monthlyExpenseTotals = new Map<string, number>();
  for (let i = 0; i < ledger.leafEntries.length; i++) {
    const entry = ledger.leafEntries[i];
    if (entry.kind !== 'expense' || entry.netAmount <= 0) continue;
    monthlyExpenseTotals.set(
      entry.yearMonth,
      (monthlyExpenseTotals.get(entry.yearMonth) ?? 0) + entry.netAmount,
    );
  }

  if (input.monthlySnapshots && input.monthlySnapshots.length > 0) {
    const latestOverrideByMonth = new Map<string, MonthlySnapshot>();
    for (let i = 0; i < input.monthlySnapshots.length; i++) {
      const snap = input.monthlySnapshots[i];
      if (snap.deleted_at_ms !== null) continue;
      const existing = latestOverrideByMonth.get(snap.year_month);
      if (!existing || snap.updated_at_ms >= existing.updated_at_ms) {
        latestOverrideByMonth.set(snap.year_month, snap);
      }
    }
    for (const [ym, snap] of latestOverrideByMonth.entries()) {
      if (
        snap.override_expenses !== null &&
        Number.isFinite(snap.override_expenses) &&
        snap.override_expenses >= 0
      ) {
        monthlyExpenseTotals.set(ym, snap.override_expenses);
      }
    }
  }

  // Trailing completed calendar months strictly before `asOfYearMonth`
  const completedExpenses: number[] = [];
  for (let offset = 1; offset <= config.expenseWindowMonths; offset++) {
    const ym = addMonthsToYearMonth(asOfYearMonth, -offset);
    const val = monthlyExpenseTotals.get(ym) ?? 0;
    if (val > 0) {
      completedExpenses.push(val);
    }
  }

  let computedAvgMonthlyExpense = 0;
  let expenseMonthsUsed = completedExpenses.length;
  let usedCurrentMonthFallback = false;

  if (completedExpenses.length > 0) {
    computedAvgMonthlyExpense =
      completedExpenses.reduce((sum, v) => sum + v, 0) /
      completedExpenses.length;
  } else {
    const currentMonthExpense = monthlyExpenseTotals.get(asOfYearMonth) ?? 0;
    if (currentMonthExpense > 0) {
      computedAvgMonthlyExpense = currentMonthExpense;
      expenseMonthsUsed = 1;
      usedCurrentMonthFallback = true;
    }
  }

  const isManualExpenseOverride =
    config.manualMonthlyExpense !== null && config.manualMonthlyExpense > 0;
  const effectiveMonthlyExpense = isManualExpenseOverride
    ? (config.manualMonthlyExpense as number)
    : computedAvgMonthlyExpense;

  // 3. Runway, target, surplus/shortfall, and verdict
  const emergencyFundTarget =
    effectiveMonthlyExpense > 0
      ? config.targetRunwayMonths * effectiveMonthlyExpense
      : 0;
  const extraCashReserve = config.extraCashReserve;
  const totalCashTarget = emergencyFundTarget + extraCashReserve;

  const currentRunwayMonths =
    effectiveMonthlyExpense > 0
      ? availableCash / effectiveMonthlyExpense
      : null;
  const runwayAfterReserveMonths =
    effectiveMonthlyExpense > 0
      ? Math.max(0, availableCash - extraCashReserve) / effectiveMonthlyExpense
      : null;

  const deltaAmount = availableCash - totalCashTarget;
  const investableSurplus = Math.max(0, deltaAmount);
  const cushionShortfall = Math.max(0, -deltaAmount);
  const coverageRatio =
    totalCashTarget > 0 ? availableCash / totalCashTarget : null;
  const coveragePct = coverageRatio !== null ? coverageRatio * 100 : null;

  let status: CashAdvisorStatus;
  let recommendedActionAmount = 0;

  if (effectiveMonthlyExpense <= 0 && extraCashReserve <= 0) {
    status = 'insufficient_data';
  } else if (Math.abs(deltaAmount) < CASH_ADVISOR_ROUNDING_STEP) {
    status = 'on_target';
    recommendedActionAmount = 0;
  } else {
    recommendedActionAmount =
      Math.round(Math.abs(deltaAmount) / CASH_ADVISOR_ROUNDING_STEP) *
      CASH_ADVISOR_ROUNDING_STEP;
    status = deltaAmount > 0 ? 'ready_to_invest' : 'build_cushion';
  }

  return {
    asOfYearMonth,
    config,
    grossLiquidity,
    creditCardBalance,
    availableCash,
    hasLiquidityData,
    computedAvgMonthlyExpense,
    expenseMonthsUsed,
    usedCurrentMonthFallback,
    isManualExpenseOverride,
    effectiveMonthlyExpense,
    emergencyFundTarget,
    extraCashReserve,
    totalCashTarget,
    currentRunwayMonths,
    runwayAfterReserveMonths,
    deltaAmount,
    investableSurplus,
    cushionShortfall,
    recommendedActionAmount,
    coverageRatio,
    coveragePct,
    status,
  };
}
