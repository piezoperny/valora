/**
 * Pure TypeScript Cashflow Ledger Normalizer (`src/domain/ledger.ts`).
 *
 * Implements Hydrogen Plan §4.1:
 * - Splits: `type === 'split_parent'` rows are never double-counted; analytics sum leaf rows.
 * - Refund Linking: deposit `R` with `refund_of_tx_id = E.id` reduces net expense in `E`'s
 *   category/period by `|R.amount|` (floored at 0 per tx) and is NOT counted as gross income.
 * - Exclusions: `exclude_from_stats === 1` rows are excluded from all stats analytics.
 * - Single-pass Map indexing so 10,000+ transactions process in < 10ms.
 */

import type { Transaction } from '../types/models';

export interface NormalizedLedgerEntry {
  tx: Transaction;
  kind: 'expense' | 'income';
  yearMonth: string; // 'YYYY-MM'
  day: number; // 1..31 (0 if invalid date)
  grossAmount: number; // positive magnitude
  refundedAmount: number; // positive magnitude
  netAmount: number; // Math.max(0, grossAmount - refundedAmount) for expenses; grossAmount for income
}

export interface SplitGroup {
  parent: Transaction;
  children: Transaction[];
  childrenSum: number;
  remainder: number;
  isBalanced: boolean;
}

export interface MonthlyCashflowTotals {
  income: number;
  expenses: number;
}

export interface NormalizedLedger {
  /** Leaf transactions eligible for stats (excludes deleted, split_parent, exclude_from_stats, and refund deposits). */
  leafEntries: NormalizedLedgerEntry[];
  /** Total non-deleted, non-excluded refund amount per original expense tx ID. */
  refundTotalByExpenseId: Map<string, number>;
  /** Pre-aggregated monthly income & net expenses (excludes exclude_from_stats === 1). */
  monthlyTotals: Map<string, MonthlyCashflowTotals>;
}

const EPSILON = 1e-6;

function parseDayFromIsoDate(date: string): number {
  if (date.length < 10) return 0;
  const d1 = date.charCodeAt(8) - 48;
  const d2 = date.charCodeAt(9) - 48;
  if (d1 < 0 || d1 > 9 || d2 < 0 || d2 > 9) return 0;
  const d = d1 * 10 + d2;
  return d >= 1 && d <= 31 ? d : 0;
}

function isDepositLike(tx: Transaction): boolean {
  return tx.type === 'deposit' || (tx.type !== 'withdrawal' && tx.amount > 0);
}

function parseYearMonthKey(date: string): number {
  if (date.length < 7 || date.charCodeAt(4) !== 45) return -1;
  const y0 = date.charCodeAt(0) - 48;
  const y1 = date.charCodeAt(1) - 48;
  const y2 = date.charCodeAt(2) - 48;
  const y3 = date.charCodeAt(3) - 48;
  const m1 = date.charCodeAt(5) - 48;
  const m2 = date.charCodeAt(6) - 48;
  if (
    y0 < 0 || y0 > 9 ||
    y1 < 0 || y1 > 9 ||
    y2 < 0 || y2 > 9 ||
    y3 < 0 || y3 > 9 ||
    m1 < 0 || m1 > 9 ||
    m2 < 0 || m2 > 9
  ) {
    return -1;
  }
  const year = y0 * 1000 + y1 * 100 + y2 * 10 + y3;
  const month = m1 * 10 + m2;
  if (month < 1 || month > 12) return -1;
  return year * 12 + (month - 1);
}

/**
 * Normalizes raw `Transaction[]` into leaf cashflow entries with refund netting,
 * split parent deduplication, and stats exclusion filtering in O(N) time.
 */
export function normalizeLedger(
  transactions: readonly Transaction[],
): NormalizedLedger {
  const len = transactions.length;
  const refundTotalByExpenseId = new Map<string, number>();
  let suppressedSplitParentIds: Set<string> | null = null;
  let activeSplitParentIds: Set<string> | null = null;
  let refundCandidates: Transaction[] | null = null;

  // Pass 1: Collect split_parent states and candidate refund deposits (zero hash lookups on normal rows)
  for (let i = 0; i < len; i++) {
    const tx = transactions[i];
    if (tx.type === 'split_parent') {
      if (tx.deleted_at_ms !== null || tx.exclude_from_stats === 1) {
        if (suppressedSplitParentIds === null) {
          suppressedSplitParentIds = new Set<string>();
        }
        suppressedSplitParentIds.add(tx.id);
      } else {
        if (activeSplitParentIds === null) {
          activeSplitParentIds = new Set<string>();
        }
        activeSplitParentIds.add(tx.id);
      }
      continue;
    }
    if (tx.refund_of_tx_id !== null) {
      if (
        tx.deleted_at_ms === null &&
        tx.exclude_from_stats !== 1 &&
        Number.isFinite(tx.amount) &&
        isDepositLike(tx)
      ) {
        if (refundCandidates === null) {
          refundCandidates = [];
        }
        refundCandidates.push(tx);
      }
    }
  }

  let validRefundCandidates: Transaction[] | null = null;
  let refundTargets: Set<string> | null = null;
  let hasSplitParentRefundTarget = false;

  if (refundCandidates !== null) {
    for (let i = 0; i < refundCandidates.length; i++) {
      const r = refundCandidates[i];
      if (
        suppressedSplitParentIds !== null &&
        r.parent_tx_id !== null &&
        suppressedSplitParentIds.has(r.parent_tx_id)
      ) {
        continue;
      }
      if (r.amount === 0) continue;
      if (validRefundCandidates === null) {
        validRefundCandidates = [];
        refundTargets = new Set<string>();
      }
      validRefundCandidates.push(r);
      const targetId = r.refund_of_tx_id!;
      refundTargets!.add(targetId);
      if (
        !hasSplitParentRefundTarget &&
        activeSplitParentIds !== null &&
        activeSplitParentIds.has(targetId)
      ) {
        hasSplitParentRefundTarget = true;
      }
    }
  }

  const leafEntries: NormalizedLedgerEntry[] = new Array(len);
  let leafCount = 0;
  const monthlyTotals = new Map<string, MonthlyCashflowTotals>();

  // 64-slot direct-mapped cache keyed by integer year*12+(month-1) to avoid
  // per-row `slice(0, 7)` allocations and `Map.get(string)` on interleaved months.
  const CACHE_SIZE = 64;
  const CACHE_MASK = 63;
  const cacheKeys = new Int32Array(CACHE_SIZE).fill(-1);
  const cacheYms: string[] = new Array(CACHE_SIZE);
  const cacheBuckets: MonthlyCashflowTotals[] = new Array(CACHE_SIZE);

  type RefundTargetRef = {
    entry: NormalizedLedgerEntry;
    bucket: MonthlyCashflowTotals;
  };
  let expenseTargetsById: Map<string, RefundTargetRef> | null = null;
  let splitChildrenByParentId: Map<string, RefundTargetRef[]> | null = null;

  // Pass 2: Build normalized leaf entries & monthly cashflow totals, capturing only refund targets
  for (let i = 0; i < len; i++) {
    const tx = transactions[i];
    if (tx.deleted_at_ms !== null) continue;
    if (tx.type === 'split_parent') continue;
    if (tx.exclude_from_stats === 1) continue;
    if (!Number.isFinite(tx.amount)) continue;
    if (
      suppressedSplitParentIds !== null &&
      tx.parent_tx_id !== null &&
      suppressedSplitParentIds.has(tx.parent_tx_id)
    ) {
      continue;
    }

    const txType = tx.type;
    const deposit = txType === 'deposit' || (txType !== 'withdrawal' && tx.amount > 0);
    // Defer linked refund deposits to the O(R) post-pass so we know whether their target is active
    if (tx.refund_of_tx_id !== null && deposit) {
      continue;
    }

    const withdrawal =
      !deposit && (txType === 'withdrawal' || tx.amount < 0);
    if (!deposit && !withdrawal) continue;

    const day = parseDayFromIsoDate(tx.date);
    const grossAmount = tx.amount < 0 ? -tx.amount : tx.amount;

    const ymKey = parseYearMonthKey(tx.date);
    let yearMonth: string;
    let bucket: MonthlyCashflowTotals;

    if (ymKey >= 0) {
      const slot = ymKey & CACHE_MASK;
      if (cacheKeys[slot] === ymKey) {
        yearMonth = cacheYms[slot];
        bucket = cacheBuckets[slot];
      } else {
        yearMonth = tx.date.slice(0, 7);
        let existing = monthlyTotals.get(yearMonth);
        if (!existing) {
          existing = { income: 0, expenses: 0 };
          monthlyTotals.set(yearMonth, existing);
        }
        bucket = existing;
        cacheKeys[slot] = ymKey;
        cacheYms[slot] = yearMonth;
        cacheBuckets[slot] = bucket;
      }
    } else {
      yearMonth = tx.date.slice(0, 7);
      let existing = monthlyTotals.get(yearMonth);
      if (!existing) {
        existing = { income: 0, expenses: 0 };
        monthlyTotals.set(yearMonth, existing);
      }
      bucket = existing;
    }

    if (deposit) {
      leafEntries[leafCount++] = {
        tx,
        kind: 'income',
        yearMonth,
        day,
        grossAmount,
        refundedAmount: 0,
        netAmount: grossAmount,
      };
      bucket.income += grossAmount;
    } else {
      const entry: NormalizedLedgerEntry = {
        tx,
        kind: 'expense',
        yearMonth,
        day,
        grossAmount,
        refundedAmount: 0,
        netAmount: grossAmount,
      };
      leafEntries[leafCount++] = entry;
      bucket.expenses += grossAmount;

      if (refundTargets !== null) {
        if (refundTargets.has(tx.id)) {
          if (expenseTargetsById === null) {
            expenseTargetsById = new Map();
          }
          expenseTargetsById.set(tx.id, { entry, bucket });
        }
        if (
          hasSplitParentRefundTarget &&
          tx.parent_tx_id !== null &&
          refundTargets.has(tx.parent_tx_id)
        ) {
          if (splitChildrenByParentId === null) {
            splitChildrenByParentId = new Map();
          }
          let list = splitChildrenByParentId.get(tx.parent_tx_id);
          if (!list) {
            list = [];
            splitChildrenByParentId.set(tx.parent_tx_id, list);
          }
          list.push({ entry, bucket });
        }
      }
    }
  }

  // Post-pass (O(R) over refund candidates only): apply direct & pro-rata split_parent refunds,
  // and preserve orphaned refunds (deleted/excluded/missing target) as unlinked income.
  if (validRefundCandidates !== null) {
    const touchedTargets: RefundTargetRef[] = [];

    const emitOrphanedRefund = (r: Transaction, refundAmt: number) => {
      const day = parseDayFromIsoDate(r.date);
      const yearMonth = r.date.slice(0, 7);
      let bucket = monthlyTotals.get(yearMonth);
      if (!bucket) {
        bucket = { income: 0, expenses: 0 };
        monthlyTotals.set(yearMonth, bucket);
      }
      leafEntries[leafCount++] = {
        tx: r,
        kind: 'income',
        yearMonth,
        day,
        grossAmount: refundAmt,
        refundedAmount: 0,
        netAmount: refundAmt,
      };
      bucket.income += refundAmt;
    };

    for (let i = 0; i < validRefundCandidates.length; i++) {
      const r = validRefundCandidates[i];
      const refundAmt = r.amount < 0 ? -r.amount : r.amount;
      const targetId = r.refund_of_tx_id!;

      const directTarget = expenseTargetsById?.get(targetId);
      if (directTarget !== undefined) {
        const prev = refundTotalByExpenseId.get(targetId) ?? 0;
        if (prev === 0) {
          touchedTargets.push(directTarget);
        }
        refundTotalByExpenseId.set(targetId, prev + refundAmt);
      } else if (
        hasSplitParentRefundTarget &&
        activeSplitParentIds!.has(targetId)
      ) {
        const children = splitChildrenByParentId?.get(targetId);
        let totalChildGross = 0;
        if (children) {
          for (let c = 0; c < children.length; c++) {
            totalChildGross += children[c].entry.grossAmount;
          }
        }
        if (children && children.length > 0 && totalChildGross > 0) {
          for (let c = 0; c < children.length; c++) {
            const child = children[c];
            const share = refundAmt * (child.entry.grossAmount / totalChildGross);
            const childId = child.entry.tx.id;
            const prev = refundTotalByExpenseId.get(childId) ?? 0;
            if (prev === 0) {
              touchedTargets.push(child);
            }
            refundTotalByExpenseId.set(childId, prev + share);
          }
        } else {
          emitOrphanedRefund(r, refundAmt);
        }
      } else {
        emitOrphanedRefund(r, refundAmt);
      }
    }

    for (let i = 0; i < touchedTargets.length; i++) {
      const target = touchedTargets[i];
      const totalRefunded = refundTotalByExpenseId.get(target.entry.tx.id) ?? 0;
      const newNet =
        target.entry.grossAmount > totalRefunded
          ? target.entry.grossAmount - totalRefunded
          : 0;
      const delta = target.entry.netAmount - newNet;
      target.entry.refundedAmount = totalRefunded;
      target.entry.netAmount = newNet;
      target.bucket.expenses -= delta;
      if (target.bucket.expenses < 0) {
        target.bucket.expenses = 0;
      }
    }
  }

  leafEntries.length = leafCount;

  return {
    leafEntries,
    refundTotalByExpenseId,
    monthlyTotals,
  };
}

/**
 * Convenience helper returning monthly `{ income, expenses }` totals
 * with splits, refund linking, and exclusions applied.
 */
export function getMonthlyCashflowMap(
  transactions: readonly Transaction[],
): Map<string, MonthlyCashflowTotals> {
  return normalizeLedger(transactions).monthlyTotals;
}

/**
 * Pairs `split_parent` transactions with their active child transactions (`parent_tx_id`).
 */
export function pairSplitTransactions(
  transactions: readonly Transaction[],
): SplitGroup[] {
  const parents: Transaction[] = [];
  const childrenByParentId = new Map<string, Transaction[]>();

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (tx.deleted_at_ms !== null) continue;
    if (tx.type === 'split_parent') {
      parents.push(tx);
    } else if (tx.parent_tx_id !== null) {
      let list = childrenByParentId.get(tx.parent_tx_id);
      if (!list) {
        list = [];
        childrenByParentId.set(tx.parent_tx_id, list);
      }
      list.push(tx);
    }
  }

  return parents.map((parent) => {
    const children = childrenByParentId.get(parent.id) ?? [];
    let childrenSum = 0;
    for (let i = 0; i < children.length; i++) {
      childrenSum += children[i].amount;
    }
    const remainder = parent.amount - childrenSum;
    return {
      parent,
      children,
      childrenSum,
      remainder,
      isBalanced: Math.abs(remainder) <= EPSILON,
    };
  });
}

/**
 * Returns all active refund deposit transactions linked to `expenseTxId`.
 * By default excludes `exclude_from_stats === 1` rows to match `normalizeLedger`.
 */
export function getRefundsForTransaction(
  transactions: readonly Transaction[],
  expenseTxId: string,
  includeExcluded = false,
): Transaction[] {
  const refunds: Transaction[] = [];
  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (
      tx.deleted_at_ms === null &&
      (includeExcluded || tx.exclude_from_stats !== 1) &&
      tx.refund_of_tx_id === expenseTxId &&
      Number.isFinite(tx.amount) &&
      isDepositLike(tx)
    ) {
      refunds.push(tx);
    }
  }
  return refunds;
}
