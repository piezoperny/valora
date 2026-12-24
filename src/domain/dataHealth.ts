import type {
  Account,
  AccountMetadata,
  AccountSnapshot,
  Category,
  Holding,
  HoldingMetadata,
  HoldingSnapshot,
  Transaction,
} from '../types/models';

export interface DataHealthInput {
  transactions: readonly Transaction[];
  categories: readonly Category[];
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  currentYearMonth: string;
  nowMs?: number;
  oldTrashDays?: number;
}

export interface MismatchedSplitIssue {
  parent: Transaction;
  childCount: number;
  childrenSum: number;
  delta: number;
}

export interface StaleSnapshotEntity {
  kind: 'account' | 'holding';
  id: string;
  name: string;
  latestYearMonth: string | null;
}

export interface DataHealthReport {
  status: 'healthy' | 'attention';
  totalIssueCount: number;
  uncategorizedOrOrphan: Transaction[];
  mismatchedSplits: MismatchedSplitIssue[];
  orphanRefunds: Transaction[];
  potentialDuplicates: Transaction[];
  duplicateGroupCount: number;
  staleSnapshots: StaleSnapshotEntity[];
  oldTrashedTransactions: Transaction[];
  oldTrashDays: number;
  currentYearMonth: string;
}

const MS_PER_DAY = 86_400_000;

function parseLifecycleMeta(
  metadataJson: string,
): { activeFromYm?: string; retiredAfterYm?: string } {
  if (!metadataJson) return {};
  try {
    const parsed = JSON.parse(metadataJson) as AccountMetadata & HoldingMetadata;
    return {
      activeFromYm:
        typeof parsed.activeFromYm === 'string' ? parsed.activeFromYm : undefined,
      retiredAfterYm:
        typeof parsed.retiredAfterYm === 'string'
          ? parsed.retiredAfterYm
          : undefined,
    };
  } catch {
    return {};
  }
}

function isEntityActiveForMonth(
  isArchived: number,
  deletedAtMs: number | null,
  metadataJson: string,
  yearMonth: string,
): boolean {
  if (deletedAtMs !== null || isArchived === 1) return false;
  const meta = parseLifecycleMeta(metadataJson);
  if (meta.activeFromYm && meta.activeFromYm > yearMonth) return false;
  if (meta.retiredAfterYm && meta.retiredAfterYm < yearMonth) return false;
  return true;
}

export function getCurrentLocalYearMonth(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function computeDataHealthReport(
  input: DataHealthInput,
): DataHealthReport {
  const nowMs = input.nowMs ?? Date.now();
  const oldTrashDays = Math.max(1, input.oldTrashDays ?? 30);
  const oldTrashCutoffMs = nowMs - oldTrashDays * MS_PER_DAY;
  const currentYearMonth = input.currentYearMonth;

  const activeCategoryIds = new Set<string>();
  const activePrimaryNames = new Set<string>();
  for (const cat of input.categories) {
    if (cat.deleted_at_ms !== null) continue;
    activeCategoryIds.add(cat.id);
    activePrimaryNames.add(cat.primary_name.trim().toLowerCase());
  }

  const activeTxById = new Map<string, Transaction>();
  const activeTxs: Transaction[] = [];
  const oldTrashedTransactions: Transaction[] = [];

  for (const tx of input.transactions) {
    if (tx.deleted_at_ms !== null) {
      if (tx.deleted_at_ms <= oldTrashCutoffMs) {
        oldTrashedTransactions.push(tx);
      }
      continue;
    }
    activeTxById.set(tx.id, tx);
    activeTxs.push(tx);
  }

  // 1. Uncategorized or orphan-category transactions
  const uncategorizedOrOrphan: Transaction[] = [];
  // 2. Split children grouped by parent_tx_id
  const childrenByParentId = new Map<string, Transaction[]>();
  // 3. Orphan refunds
  const orphanRefunds: Transaction[] = [];
  // 4. Potential duplicates (non-split-parent, non-split-child)
  const dupBuckets = new Map<string, Transaction[]>();

  for (const tx of activeTxs) {
    if (tx.parent_tx_id) {
      const list = childrenByParentId.get(tx.parent_tx_id) ?? [];
      list.push(tx);
      childrenByParentId.set(tx.parent_tx_id, list);
    }

    if (tx.type !== 'split_parent') {
      const primaryTrimmed = tx.primary_category.trim();
      const hasValidPrimary =
        primaryTrimmed.length > 0 &&
        activePrimaryNames.has(primaryTrimmed.toLowerCase());
      const hasMissingCategoryId =
        tx.category_id !== null && !activeCategoryIds.has(tx.category_id);

      const isOrphanCategory =
        tx.exclude_from_stats !== 1 &&
        ((hasMissingCategoryId && !hasValidPrimary) ||
          (!hasValidPrimary && activePrimaryNames.size > 0));

      if (primaryTrimmed.length === 0 || isOrphanCategory) {
        uncategorizedOrOrphan.push(tx);
      }
    }

    if (tx.refund_of_tx_id) {
      const target = activeTxById.get(tx.refund_of_tx_id);
      if (!target || target.type === 'deposit') {
        orphanRefunds.push(tx);
      }
    }

    if (tx.type !== 'split_parent' && tx.parent_tx_id === null) {
      const cents = Math.round(tx.amount * 100);
      const key = `${tx.date}::${cents}::${tx.primary_category.trim().toLowerCase()}`;
      const bucket = dupBuckets.get(key) ?? [];
      bucket.push(tx);
      dupBuckets.set(key, bucket);
    }
  }

  // Evaluate mismatched split parents
  const mismatchedSplits: MismatchedSplitIssue[] = [];
  for (const tx of activeTxs) {
    if (tx.type !== 'split_parent') continue;
    const children = childrenByParentId.get(tx.id) ?? [];
    const childrenSum = children.reduce((acc, c) => acc + c.amount, 0);
    const delta = Math.round((childrenSum - tx.amount) * 100) / 100;
    if (children.length < 2 || Math.abs(delta) > 0.015) {
      mismatchedSplits.push({
        parent: tx,
        childCount: children.length,
        childrenSum: Math.round(childrenSum * 100) / 100,
        delta,
      });
    }
  }

  // Flatten potential duplicates
  const potentialDuplicates: Transaction[] = [];
  let duplicateGroupCount = 0;
  for (const bucket of dupBuckets.values()) {
    if (bucket.length >= 2) {
      duplicateGroupCount += 1;
      for (const tx of bucket) {
        potentialDuplicates.push(tx);
      }
    }
  }

  // 5. Stale / missing current-month snapshots
  const latestAccSnapById = new Map<string, string>();
  const hasCurrentAccSnap = new Set<string>();
  for (const snap of input.accountSnapshots) {
    if (snap.deleted_at_ms !== null) continue;
    if (snap.year_month === currentYearMonth) {
      hasCurrentAccSnap.add(snap.account_id);
    }
    const prev = latestAccSnapById.get(snap.account_id);
    if (!prev || snap.year_month > prev) {
      latestAccSnapById.set(snap.account_id, snap.year_month);
    }
  }

  const latestHoldSnapById = new Map<string, string>();
  const hasCurrentHoldSnap = new Set<string>();
  for (const snap of input.holdingSnapshots) {
    if (snap.deleted_at_ms !== null) continue;
    if (snap.year_month === currentYearMonth) {
      hasCurrentHoldSnap.add(snap.holding_id);
    }
    const prev = latestHoldSnapById.get(snap.holding_id);
    if (!prev || snap.year_month > prev) {
      latestHoldSnapById.set(snap.holding_id, snap.year_month);
    }
  }

  const staleSnapshots: StaleSnapshotEntity[] = [];
  for (const acc of input.accounts) {
    if (
      !isEntityActiveForMonth(
        acc.is_archived,
        acc.deleted_at_ms,
        acc.metadata_json,
        currentYearMonth,
      )
    ) {
      continue;
    }
    if (!hasCurrentAccSnap.has(acc.id)) {
      staleSnapshots.push({
        kind: 'account',
        id: acc.id,
        name: acc.name,
        latestYearMonth: latestAccSnapById.get(acc.id) ?? null,
      });
    }
  }

  for (const h of input.holdings) {
    if (
      !isEntityActiveForMonth(
        h.is_archived,
        h.deleted_at_ms,
        h.metadata_json,
        currentYearMonth,
      )
    ) {
      continue;
    }
    if (!hasCurrentHoldSnap.has(h.id)) {
      staleSnapshots.push({
        kind: 'holding',
        id: h.id,
        name: h.name || h.symbol,
        latestYearMonth: latestHoldSnapById.get(h.id) ?? null,
      });
    }
  }

  // Deterministic descending date sort for transaction lists
  const byDateDesc = (a: Transaction, b: Transaction) =>
    b.date.localeCompare(a.date) || b.updated_at_ms - a.updated_at_ms;
  uncategorizedOrOrphan.sort(byDateDesc);
  orphanRefunds.sort(byDateDesc);
  potentialDuplicates.sort(byDateDesc);
  oldTrashedTransactions.sort(byDateDesc);
  mismatchedSplits.sort((a, b) => byDateDesc(a.parent, b.parent));

  const totalIssueCount =
    uncategorizedOrOrphan.length +
    mismatchedSplits.length +
    orphanRefunds.length +
    duplicateGroupCount +
    staleSnapshots.length +
    oldTrashedTransactions.length;

  return {
    status: totalIssueCount === 0 ? 'healthy' : 'attention',
    totalIssueCount,
    uncategorizedOrOrphan,
    mismatchedSplits,
    orphanRefunds,
    potentialDuplicates,
    duplicateGroupCount,
    staleSnapshots,
    oldTrashedTransactions,
    oldTrashDays,
    currentYearMonth,
  };
}
