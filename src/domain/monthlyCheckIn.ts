/**
 * Pure TypeScript Guided Monthly Check-In preparation & live preview engine
 * (`src/domain/monthlyCheckIn.ts`).
 *
 * - Identifies active accounts and holdings for a target `'YYYY-MM'` month
 *   (excluding soft-deleted, archived, or retired/not-yet-active entities).
 * - Classifies each row as `'recorded'`, `'carried'`, or `'missing'` and
 *   prepares initial draft values (using trade-derived shares for trade-tracked holdings).
 * - Computes live Net Worth, Liquid Cash, Investments, Other Assets, Liabilities,
 *   and Month-over-Month delta as the user edits expression-capable fields.
 */

import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
} from '../types/models';
import { LIABILITY_GROUP_TYPES } from '../types/models';
import { evaluateAmountExpression } from './amountExpression';
import { addMonthsToYearMonth } from './analytics';
import { getHoldingSharesAtMonth } from './portfolio';
import {
  computeWealthSnapshot,
  isEntityActiveInMonth,
} from './wealth';

export type CheckInRowStatus = 'recorded' | 'carried' | 'missing';

export interface AccountCheckInItem {
  account: Account;
  status: CheckInRowStatus;
  sourceYearMonth: string | null;
  draftBalance: number | null;
}

export interface HoldingCheckInItem {
  holding: Holding;
  status: CheckInRowStatus;
  sourceYearMonth: string | null;
  isTradeTracked: boolean;
  effectiveShares: number;
  draftUnitPrice: number | null;
}

export interface MonthlyCheckInChecklist {
  targetYearMonth: string;
  accounts: AccountCheckInItem[];
  holdings: HoldingCheckInItem[];
  recordedCount: number;
  carriedCount: number;
  missingCount: number;
  totalCount: number;
  isComplete: boolean;
  priorYearMonth: string | null;
  priorNetWorth: number | null;
}

export interface PrepareMonthlyCheckInInput {
  targetYearMonth: string;
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades?: readonly HoldingTrade[];
}

export interface CheckInLiveTotals {
  liquidCash: number;
  investments: number;
  otherAssets: number;
  liabilities: number;
  netWorth: number;
  priorNetWorth: number | null;
  momDelta: number | null;
  momDeltaPct: number | null;
}

const LIQUID_GROUPS = new Set(['cash_liquidity', 'savings', 'cash_on_hand']);

function parseManualPriceFromMetadata(metadataJson: string): number | null {
  try {
    const parsed = JSON.parse(metadataJson || '{}') as Record<string, unknown>;
    const val = Number(parsed.manualUnitPrice);
    if (Number.isFinite(val) && val > 0) return val;
  } catch {
    // ignore invalid JSON
  }
  return null;
}

/**
 * Parses a check-in numeric or arithmetic expression draft (e.g. `"1200+450"`).
 * Returns `null` if blank or invalid.
 */
export function parseCheckInAmountDraft(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const expr = evaluateAmountExpression(trimmed);
  if (expr.value !== null && Number.isFinite(expr.value)) {
    return expr.value;
  }
  const direct = Number(trimmed.replace(',', '.'));
  return Number.isFinite(direct) ? direct : null;
}

/**
 * Prepares the full Monthly Check-In checklist for `targetYearMonth`.
 */
export function prepareMonthlyCheckIn(
  input: PrepareMonthlyCheckInInput,
): MonthlyCheckInChecklist {
  const {
    targetYearMonth,
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots,
    holdingTrades = [],
  } = input;

  const activeTrades = holdingTrades.filter((t) => t.deleted_at_ms === null);
  const tradeTrackedHoldingIds = new Set<string>(
    activeTrades.map((t) => t.holding_id),
  );

  // Index active snapshots by entity ID -> sorted descending by year_month
  const accSnapsById = new Map<string, AccountSnapshot[]>();
  for (const s of accountSnapshots) {
    if (s.deleted_at_ms !== null) continue;
    const list = accSnapsById.get(s.account_id);
    if (list) list.push(s);
    else accSnapsById.set(s.account_id, [s]);
  }
  for (const list of accSnapsById.values()) {
    list.sort((a, b) => b.year_month.localeCompare(a.year_month));
  }

  const holdSnapsById = new Map<string, HoldingSnapshot[]>();
  for (const s of holdingSnapshots) {
    if (s.deleted_at_ms !== null) continue;
    const list = holdSnapsById.get(s.holding_id);
    if (list) list.push(s);
    else holdSnapsById.set(s.holding_id, [s]);
  }
  for (const list of holdSnapsById.values()) {
    list.sort((a, b) => b.year_month.localeCompare(a.year_month));
  }

  const activeAccounts = accounts
    .filter((a) => {
      if (a.deleted_at_ms !== null || a.is_archived !== 0) return false;
      return isEntityActiveInMonth(a.metadata_json, targetYearMonth);
    })
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  const activeHoldings = holdings
    .filter((h) => {
      if (h.deleted_at_ms !== null || h.is_archived !== 0) return false;
      return isEntityActiveInMonth(h.metadata_json, targetYearMonth);
    })
    .sort(
      (a, b) => a.sort_order - b.sort_order || a.symbol.localeCompare(b.symbol),
    );

  const accountItems: AccountCheckInItem[] = activeAccounts.map((account) => {
    const snaps = accSnapsById.get(account.id) ?? [];
    const exact = snaps.find((s) => s.year_month === targetYearMonth);
    if (exact) {
      return {
        account,
        status: 'recorded',
        sourceYearMonth: exact.year_month,
        draftBalance: exact.balance,
      };
    }
    const prior = snaps.find((s) => s.year_month < targetYearMonth);
    if (prior) {
      return {
        account,
        status: 'carried',
        sourceYearMonth: prior.year_month,
        draftBalance: prior.balance,
      };
    }
    return {
      account,
      status: 'missing',
      sourceYearMonth: null,
      draftBalance: null,
    };
  });

  const holdingItems: HoldingCheckInItem[] = activeHoldings.map((holding) => {
    const snaps = holdSnapsById.get(holding.id) ?? [];
    const isTradeTracked = tradeTrackedHoldingIds.has(holding.id);
    const exact = snaps.find((s) => s.year_month === targetYearMonth);
    const prior = snaps.find((s) => s.year_month < targetYearMonth);

    const effectiveShares = isTradeTracked
      ? getHoldingSharesAtMonth(
          holding.id,
          targetYearMonth,
          activeTrades,
          holdingSnapshots,
        )
      : (exact?.shares ?? prior?.shares ?? 0);

    if (exact && exact.unit_price > 0) {
      return {
        holding,
        status: 'recorded',
        sourceYearMonth: exact.year_month,
        isTradeTracked,
        effectiveShares,
        draftUnitPrice: exact.unit_price,
      };
    }

    if (prior && prior.unit_price > 0) {
      return {
        holding,
        status: 'carried',
        sourceYearMonth: prior.year_month,
        isTradeTracked,
        effectiveShares,
        draftUnitPrice: prior.unit_price,
      };
    }

    const manualFallback = parseManualPriceFromMetadata(holding.metadata_json);
    if (manualFallback !== null) {
      return {
        holding,
        status: 'carried',
        sourceYearMonth: null,
        isTradeTracked,
        effectiveShares,
        draftUnitPrice: manualFallback,
      };
    }

    return {
      holding,
      status: 'missing',
      sourceYearMonth: null,
      isTradeTracked,
      effectiveShares,
      draftUnitPrice: null,
    };
  });

  let recordedCount = 0;
  let carriedCount = 0;
  let missingCount = 0;

  for (const item of accountItems) {
    if (item.status === 'recorded') recordedCount += 1;
    else if (item.status === 'carried') carriedCount += 1;
    else missingCount += 1;
  }
  for (const item of holdingItems) {
    if (item.status === 'recorded') recordedCount += 1;
    else if (item.status === 'carried') carriedCount += 1;
    else missingCount += 1;
  }

  const totalCount = accountItems.length + holdingItems.length;
  const isComplete = totalCount > 0 && recordedCount === totalCount;

  // Compute prior month baseline Net Worth for MoM delta preview
  const prevYm = addMonthsToYearMonth(targetYearMonth, -1);
  const hasPriorData =
    accountSnapshots.some(
      (s) => s.deleted_at_ms === null && s.year_month === prevYm,
    ) ||
    holdingSnapshots.some(
      (s) => s.deleted_at_ms === null && s.year_month === prevYm,
    );

  let priorYearMonth: string | null = null;
  let priorNetWorth: number | null = null;
  if (hasPriorData) {
    priorYearMonth = prevYm;
    const wealth = computeWealthSnapshot({
      yearMonth: prevYm,
      accounts,
      holdings,
      accountSnapshots,
      holdingSnapshots,
      includeArchived: true,
    });
    priorNetWorth = wealth.totalNetWorth;
  }

  return {
    targetYearMonth,
    accounts: accountItems,
    holdings: holdingItems,
    recordedCount,
    carriedCount,
    missingCount,
    totalCount,
    isComplete,
    priorYearMonth,
    priorNetWorth,
  };
}

/**
 * Computes live Net Worth, Liquid Cash, Investments, Other Assets, Liabilities,
 * and MoM delta from the user's current check-in draft strings (supports expressions).
 */
export function computeCheckInLiveTotals(params: {
  checklist: MonthlyCheckInChecklist;
  accountDrafts: Record<string, string>;
  holdingDrafts: Record<string, { shares: string; unitPrice: string }>;
}): CheckInLiveTotals {
  const { checklist, accountDrafts, holdingDrafts } = params;

  let liquidCash = 0;
  let otherAssets = 0;
  let liabilities = 0;
  let investments = 0;

  for (const item of checklist.accounts) {
    const val = parseCheckInAmountDraft(accountDrafts[item.account.id]);
    if (val === null) continue;
    const isLiability =
      item.account.is_liability === 1 ||
      LIABILITY_GROUP_TYPES.has(item.account.group_type);
    if (isLiability) {
      liabilities += Math.abs(val);
    } else if (LIQUID_GROUPS.has(item.account.group_type)) {
      liquidCash += val;
    } else {
      otherAssets += val;
    }
  }

  for (const item of checklist.holdings) {
    const draft = holdingDrafts[item.holding.id];
    const shares = item.isTradeTracked
      ? item.effectiveShares
      : (parseCheckInAmountDraft(draft?.shares) ?? 0);
    const price = parseCheckInAmountDraft(draft?.unitPrice) ?? 0;
    if (shares > 0 && price > 0) {
      investments += shares * price;
    }
  }

  const netWorth = liquidCash + investments + otherAssets - liabilities;
  const priorNetWorth = checklist.priorNetWorth;
  const momDelta = priorNetWorth !== null ? netWorth - priorNetWorth : null;
  const momDeltaPct =
    priorNetWorth !== null && Math.abs(priorNetWorth) > 1e-6 && momDelta !== null
      ? (momDelta / Math.abs(priorNetWorth)) * 100
      : null;

  return {
    liquidCash,
    investments,
    otherAssets,
    liabilities,
    netWorth,
    priorNetWorth,
    momDelta,
    momDeltaPct,
  };
}
