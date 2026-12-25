import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitMerge,
  HeartPulse,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { DataHealthReport } from '../../domain/dataHealth';
import type { Category, Transaction } from '../../types/models';
import { Card, PillBadge, TabularAmount } from '../ui';
import { VaultStorageHealthSection } from './VaultStorageHealthSection';

export interface VaultDataHealthCardProps {
  report: DataHealthReport;
  categories: readonly Category[];
  transactions: readonly Transaction[];
  currency: string;
  privacyMask: boolean;
  onEditTransaction?: (tx: Transaction) => void;
  onDeleteTransaction?: (id: string) => Promise<void> | void;
  onJumpToSnapshots?: () => void;
  onPurgeOldTrash?: (ids: string[]) => Promise<void> | void;
  onMergeCategories?: (
    sourceCategoryId: string,
    targetCategoryId: string,
  ) => Promise<void> | void;
}

type CheckKey =
  | 'uncategorized'
  | 'splits'
  | 'refunds'
  | 'duplicates'
  | 'snapshots'
  | 'oldTrash';

export const VaultDataHealthCard: React.FC<VaultDataHealthCardProps> = ({
  report,
  categories,
  transactions,
  currency,
  privacyMask,
  onEditTransaction,
  onDeleteTransaction,
  onJumpToSnapshots,
  onPurgeOldTrash,
  onMergeCategories,
}) => {
  const [expandedKey, setExpandedKey] = useState<CheckKey | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [purgeBusy, setPurgeBusy] = useState(false);

  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [cleanupMsg, setCleanupMsg] = useState<string | null>(null);
  const [cleanupError, setCleanupError] = useState<string | null>(null);

  const activeCategories = useMemo(
    () =>
      categories
        .filter((c) => c.deleted_at_ms === null)
        .slice()
        .sort((a, b) =>
          `${a.type}:${a.primary_name}:${a.secondary_name}`.localeCompare(
            `${b.type}:${b.primary_name}:${b.secondary_name}`,
          ),
        ),
    [categories],
  );

  const selectedSourceCat = useMemo(
    () => activeCategories.find((c) => c.id === mergeSourceId) ?? null,
    [activeCategories, mergeSourceId],
  );

  const compatibleTargetCategories = useMemo(() => {
    if (!selectedSourceCat) return [];
    return activeCategories.filter(
      (c) => c.id !== selectedSourceCat.id && c.type === selectedSourceCat.type,
    );
  }, [activeCategories, selectedSourceCat]);

  const affectedMergeTxCount = useMemo(() => {
    if (!selectedSourceCat) return 0;
    const srcPrimary = selectedSourceCat.primary_name.trim().toLowerCase();
    const srcSecondary = selectedSourceCat.secondary_name.trim().toLowerCase();
    return transactions.filter((t) => {
      if (t.type === 'split_parent') return false;
      if (t.category_id === selectedSourceCat.id) return true;
      return (
        t.primary_category.trim().toLowerCase() === srcPrimary &&
        t.secondary_category.trim().toLowerCase() === srcSecondary
      );
    }).length;
  }, [transactions, selectedSourceCat]);

  const checks: {
    key: CheckKey;
    title: string;
    subtitle: string;
    count: number;
    txList?: Transaction[];
  }[] = [
    {
      key: 'uncategorized',
      title: 'Uncategorized or orphan-category transactions',
      subtitle: 'Transactions missing a category or pointing to a deleted one',
      count: report.uncategorizedOrOrphan.length,
      txList: report.uncategorizedOrOrphan,
    },
    {
      key: 'splits',
      title: 'Mismatched split transactions',
      subtitle: 'Split parents whose children do not sum to the parent total',
      count: report.mismatchedSplits.length,
      txList: report.mismatchedSplits.map((m) => m.parent),
    },
    {
      key: 'refunds',
      title: 'Orphan refunds',
      subtitle: 'Refund deposits linked to a missing or deleted expense',
      count: report.orphanRefunds.length,
      txList: report.orphanRefunds,
    },
    {
      key: 'duplicates',
      title: 'Potential duplicate transactions',
      subtitle: 'Same date, exact amount, and category',
      count: report.duplicateGroupCount,
      txList: report.potentialDuplicates,
    },
    {
      key: 'snapshots',
      title: `Missing ${report.currentYearMonth} snapshots`,
      subtitle: 'Active accounts or holdings without a current-month balance',
      count: report.staleSnapshots.length,
    },
    {
      key: 'oldTrash',
      title: `Trash older than ${report.oldTrashDays} days`,
      subtitle: 'Soft-deleted items ready for permanent cleanup',
      count: report.oldTrashedTransactions.length,
    },
  ];

  const handleConfirmPurge = async () => {
    if (!onPurgeOldTrash || report.oldTrashedTransactions.length === 0) return;
    setPurgeBusy(true);
    setCleanupError(null);
    setCleanupMsg(null);
    try {
      const ids = report.oldTrashedTransactions.map((t) => t.id);
      await onPurgeOldTrash(ids);
      setConfirmPurge(false);
      setCleanupMsg(
        `Safety backup saved. Permanently purged ${ids.length} old ${
          ids.length === 1 ? 'item' : 'items'
        } from Trash.`,
      );
    } catch (err) {
      setCleanupError(
        err instanceof Error ? err.message : 'Failed to purge old Trash.',
      );
    } finally {
      setPurgeBusy(false);
    }
  };

  const handleConfirmMerge = async () => {
    if (!onMergeCategories || !mergeSourceId || !mergeTargetId) return;
    setMergeBusy(true);
    setCleanupError(null);
    setCleanupMsg(null);
    try {
      await onMergeCategories(mergeSourceId, mergeTargetId);
      setConfirmMerge(false);
      setMergeSourceId('');
      setMergeTargetId('');
      setCleanupMsg(
        'Safety backup saved. Categories merged and transactions updated.',
      );
    } catch (err) {
      setCleanupError(
        err instanceof Error ? err.message : 'Failed to merge categories.',
      );
    } finally {
      setMergeBusy(false);
    }
  };

  return (
    <Card padding="lg" className="space-y-5" data-testid="vault-data-health-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HeartPulse className="w-4 h-4 text-sage-mint" />
          <h2 className="text-base font-semibold">Data Health &amp; Diagnostics</h2>
        </div>
        <PillBadge
          variant={report.status === 'healthy' ? 'mint' : 'amber'}
          icon={
            report.status === 'healthy' ? (
              <CheckCircle2 className="w-3 h-3" />
            ) : (
              <AlertTriangle className="w-3 h-3" />
            )
          }
        >
          {report.status === 'healthy'
            ? 'All checks healthy'
            : `${report.totalIssueCount} ${
                report.totalIssueCount === 1 ? 'item' : 'items'
              } need attention`}
        </PillBadge>
      </div>

      {/* Diagnostic Check List */}
      <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06] rounded-2xl border border-black/[0.06] dark:border-white/[0.06] overflow-hidden">
        {checks.map((item) => {
          const isOpen = expandedKey === item.key;
          const canExpand = item.count > 0;
          return (
            <div key={item.key} className="bg-surface-light/40 dark:bg-surface-dark/40">
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={!canExpand}
                  data-testid={`health-check-${item.key}`}
                  onClick={() =>
                    canExpand && setExpandedKey(isOpen ? null : item.key)
                  }
                  className={[
                    'flex items-center gap-2.5 min-w-0 text-left flex-1',
                    canExpand ? 'cursor-pointer' : 'cursor-default',
                  ].join(' ')}
                >
                  {canExpand ? (
                    isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
                    )
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-sage-mint shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-ink-light dark:text-ink-dark">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  {item.key === 'snapshots' && item.count > 0 && onJumpToSnapshots && (
                    <button
                      type="button"
                      data-testid="health-jump-snapshots"
                      onClick={onJumpToSnapshots}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold bg-sage-mint/15 text-sage-mint hover:bg-sage-mint/25 cursor-pointer"
                    >
                      <span>Open Snapshots</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  <PillBadge variant={item.count === 0 ? 'mint' : 'amber'}>
                    <span className="tabular-nums">{item.count}</span>
                  </PillBadge>
                </div>
              </div>

              {isOpen && item.txList && item.txList.length > 0 && (
                <div
                  data-testid={`health-list-${item.key}`}
                  className="px-3.5 pb-3 pt-1 space-y-1.5 border-t border-black/[0.04] dark:border-white/[0.05] bg-surface-muted-light/40 dark:bg-surface-muted-dark/40"
                >
                  {item.txList.slice(0, 12).map((tx) => (
                    <div
                      key={tx.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 bg-surface-light dark:bg-surface-dark border border-black/[0.05] dark:border-white/[0.06] text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium truncate">
                          {tx.primary_category || 'Uncategorized'}
                          {tx.secondary_category ? ` · ${tx.secondary_category}` : ''}
                        </p>
                        <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate tabular-nums">
                          {tx.date}
                          {tx.notes ? ` · ${tx.notes}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {privacyMask ? (
                          <span className="text-xs font-semibold tabular-nums mr-1">
                            {currency}••••
                          </span>
                        ) : (
                          <TabularAmount
                            amount={tx.amount}
                            currency={currency}
                            showSign
                            colorize
                            className="text-xs font-semibold mr-1"
                          />
                        )}
                        {onEditTransaction && (
                          <button
                            type="button"
                            data-testid={`health-edit-tx-${tx.id}`}
                            onClick={() => onEditTransaction(tx)}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        )}
                        {onDeleteTransaction && (
                          <button
                            type="button"
                            data-testid={`health-delete-tx-${tx.id}`}
                            onClick={() => void onDeleteTransaction(tx.id)}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-coral bg-coral/10 hover:bg-coral/15 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Trash</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {item.txList.length > 12 && (
                    <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark px-1">
                      Showing 12 of {item.txList.length} flagged transactions.
                    </p>
                  )}
                </div>
              )}

              {isOpen && item.key === 'snapshots' && report.staleSnapshots.length > 0 && (
                <div className="px-3.5 pb-3 pt-1 space-y-1 border-t border-black/[0.04] dark:border-white/[0.05] bg-surface-muted-light/40 dark:bg-surface-muted-dark/40">
                  {report.staleSnapshots.map((s) => (
                    <div
                      key={`${s.kind}:${s.id}`}
                      className="flex items-center justify-between gap-2 text-xs px-2 py-1"
                    >
                      <span className="font-medium truncate">
                        {s.name}{' '}
                        <span className="text-ink-muted-light dark:text-ink-muted-dark font-normal">
                          ({s.kind === 'account' ? 'Account' : 'Holding'})
                        </span>
                      </span>
                      <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums shrink-0">
                        {s.latestYearMonth
                          ? `Last: ${s.latestYearMonth}`
                          : 'No snapshots yet'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {isOpen &&
                item.key === 'oldTrash' &&
                report.oldTrashedTransactions.length > 0 && (
                  <div className="px-3.5 pb-3 pt-2 border-t border-black/[0.04] dark:border-white/[0.05] bg-surface-muted-light/40 dark:bg-surface-muted-dark/40 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Use the Purge Old Trash tool below to permanently remove these{' '}
                    {report.oldTrashedTransactions.length} items (an automatic local
                    backup is saved first).
                  </div>
                )}
            </div>
          );
        })}
      </div>

      {/* Guided Vault Cleanup Tools */}
      <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-4">
        <h3 className="text-sm font-semibold">Guided Cleanup Tools</h3>

        {cleanupError && (
          <p className="text-xs text-coral font-medium">{cleanupError}</p>
        )}
        {cleanupMsg && !cleanupError && (
          <p className="text-xs text-sage-mint font-medium">{cleanupMsg}</p>
        )}

        {/* 1. Purge Old Trash */}
        {onPurgeOldTrash && (
          <div className="rounded-2xl p-3.5 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold">
                Purge Trash older than {report.oldTrashDays} days
              </p>
              <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                {report.oldTrashedTransactions.length === 0
                  ? 'No old Trash items to purge.'
                  : `${report.oldTrashedTransactions.length} trashed ${
                      report.oldTrashedTransactions.length === 1
                        ? 'transaction'
                        : 'transactions'
                    } eligible. A local safety backup is saved first.`}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {confirmPurge ? (
                <>
                  <button
                    type="button"
                    disabled={purgeBusy}
                    onClick={() => setConfirmPurge(false)}
                    className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="cleanup-purge-confirm"
                    disabled={purgeBusy}
                    onClick={() => void handleConfirmPurge()}
                    className="rounded-full px-3.5 py-1.5 text-xs font-semibold bg-coral text-white disabled:opacity-50 cursor-pointer"
                  >
                    {purgeBusy
                      ? 'Purging…'
                      : `Confirm purge (${report.oldTrashedTransactions.length})`}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-testid="cleanup-purge-trigger"
                  disabled={report.oldTrashedTransactions.length === 0}
                  onClick={() => setConfirmPurge(true)}
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-coral bg-coral/10 hover:bg-coral/15 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Purge old Trash</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 2. Merge Categories */}
        {onMergeCategories && (
          <div className="rounded-2xl p-3.5 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 space-y-2.5">
            <div className="flex items-center gap-1.5">
              <GitMerge className="w-3.5 h-3.5 text-sage-mint" />
              <p className="text-xs font-semibold">Merge Duplicate Categories</p>
            </div>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              Re-points all transactions from the source category to a same-type
              target category, preserves budgets if needed, and soft-deletes the
              source (with an automatic local safety backup first).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                aria-label="Source category to merge from"
                data-testid="cleanup-merge-source"
                value={mergeSourceId}
                onChange={(e) => {
                  setMergeSourceId(e.target.value);
                  setMergeTargetId('');
                  setConfirmMerge(false);
                }}
                className="rounded-xl px-3 py-2 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08]"
              >
                <option value="">Select source category…</option>
                {activeCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.type}] {c.primary_name} · {c.secondary_name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Target category to merge into"
                data-testid="cleanup-merge-target"
                disabled={!selectedSourceCat}
                value={mergeTargetId}
                onChange={(e) => {
                  setMergeTargetId(e.target.value);
                  setConfirmMerge(false);
                }}
                className="rounded-xl px-3 py-2 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08] disabled:opacity-50"
              >
                <option value="">Select target category…</option>
                {compatibleTargetCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.type}] {c.primary_name} · {c.secondary_name}
                  </option>
                ))}
              </select>
            </div>

            {mergeSourceId && mergeTargetId && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span
                  data-testid="cleanup-merge-impact"
                  className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark tabular-nums"
                >
                  Will update {affectedMergeTxCount}{' '}
                  {affectedMergeTxCount === 1 ? 'transaction' : 'transactions'}.
                </span>
                <div className="flex items-center gap-2">
                  {confirmMerge ? (
                    <>
                      <button
                        type="button"
                        disabled={mergeBusy}
                        onClick={() => setConfirmMerge(false)}
                        className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-testid="cleanup-merge-confirm"
                        disabled={mergeBusy}
                        onClick={() => void handleConfirmMerge()}
                        className="rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint text-white disabled:opacity-50 cursor-pointer"
                      >
                        {mergeBusy ? 'Merging…' : 'Confirm merge'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      data-testid="cleanup-merge-trigger"
                      onClick={() => setConfirmMerge(true)}
                      className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>Merge categories</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <VaultStorageHealthSection />
    </Card>
  );
};
