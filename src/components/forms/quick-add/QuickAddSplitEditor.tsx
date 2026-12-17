import React from 'react';
import { ChevronDown, ChevronRight, Link2, Plus, Split, Trash2 } from 'lucide-react';
import type { Category, Transaction } from '../../../types/models';
import { PillBadge, TabularAmount } from '../../ui';

export interface SplitDraftLine {
  categoryId: string | null;
  primary: string;
  secondary: string;
  amountStr: string;
  notes: string;
}

export interface QuickAddSplitEditorProps {
  txType: 'withdrawal' | 'deposit';
  currency: string;
  privacyMask?: boolean;
  activeCategories: readonly Category[];
  primaryCategory: string;
  secondaryCategory: string;
  splitOpen: boolean;
  onToggleSplitOpen: () => void;
  splitLines: readonly SplitDraftLine[];
  onChangeSplitLines: React.Dispatch<React.SetStateAction<SplitDraftLine[]>>;
  splitRemaining: number;
  refundOpen: boolean;
  onToggleRefundOpen: () => void;
  refundSearch: string;
  onChangeRefundSearch: (next: string) => void;
  refundOfTxId: string | null;
  onSelectRefundOfTxId: (id: string | null) => void;
  withdrawalCandidates: readonly Transaction[];
  excludeFromStats: boolean;
  onChangeExcludeFromStats: (next: boolean) => void;
}

export const QuickAddSplitEditor: React.FC<QuickAddSplitEditorProps> = ({
  txType,
  currency,
  privacyMask = false,
  activeCategories,
  primaryCategory,
  secondaryCategory,
  splitOpen,
  onToggleSplitOpen,
  splitLines,
  onChangeSplitLines,
  splitRemaining,
  refundOpen,
  onToggleRefundOpen,
  refundSearch,
  onChangeRefundSearch,
  refundOfTxId,
  onSelectRefundOfTxId,
  withdrawalCandidates,
  excludeFromStats,
  onChangeExcludeFromStats,
}) => {
  return (
    <div className="space-y-2 rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-surface-muted-light/40 dark:bg-surface-muted-dark/40 p-3">
      {/* 1. Split across categories */}
      <div>
        <button
          type="button"
          onClick={onToggleSplitOpen}
          className="w-full flex items-center justify-between text-xs font-medium text-ink-light dark:text-ink-dark cursor-pointer py-0.5"
        >
          <span className="inline-flex items-center gap-1.5">
            <Split className="w-3.5 h-3.5 text-sage-mint" />
            <span>Split across categories</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            {splitOpen && (
              <PillBadge variant={Math.abs(splitRemaining) < 0.01 ? 'mint' : 'amber'}>
                {Math.abs(splitRemaining) < 0.01
                  ? 'Balanced'
                  : `Remaining ${currency}${splitRemaining.toFixed(2)}`}
              </PillBadge>
            )}
            {splitOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light" />
            )}
          </span>
        </button>

        {splitOpen && (
          <div className="mt-2.5 space-y-2">
            {splitLines.map((line, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] p-2.5 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <select
                    value={line.categoryId ?? '__unmapped__'}
                    onChange={(e) => {
                      const cat = activeCategories.find((c) => c.id === e.target.value);
                      if (!cat) return;
                      onChangeSplitLines((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                categoryId: cat.id,
                                primary: cat.primary_name,
                                secondary: cat.secondary_name,
                              }
                            : item,
                        ),
                      );
                    }}
                    className="flex-1 min-w-0 rounded-lg px-2 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                  >
                    {(!line.categoryId ||
                      !activeCategories.some((c) => c.id === line.categoryId)) && (
                      <option value={line.categoryId ?? '__unmapped__'}>
                        {line.primary} · {line.secondary || 'General'} (Archived)
                      </option>
                    )}
                    {activeCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.primary_name} · {cat.secondary_name || 'General'}
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={line.amountStr}
                    onChange={(e) =>
                      onChangeSplitLines((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, amountStr: e.target.value } : item,
                        ),
                      )
                    }
                    className="w-24 rounded-lg px-2 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                  />

                  {splitLines.length > 2 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeSplitLines((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label="Remove split line"
                      className="p-1 text-coral hover:opacity-80 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <input
                  type="text"
                  placeholder="Line note (optional)…"
                  value={line.notes}
                  onChange={(e) =>
                    onChangeSplitLines((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, notes: e.target.value } : item,
                      ),
                    )
                  }
                  className="w-full rounded-lg px-2 py-1 text-[11px] bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.05] dark:border-white/[0.06]"
                />
              </div>
            ))}

            <button
              type="button"
              onClick={() => {
                const firstCat = activeCategories[0];
                onChangeSplitLines((prev) => [
                  ...prev,
                  {
                    categoryId: firstCat?.id ?? null,
                    primary: firstCat?.primary_name ?? primaryCategory ?? 'Other',
                    secondary: firstCat?.secondary_name ?? secondaryCategory ?? 'General',
                    amountStr: splitRemaining > 0 ? splitRemaining.toFixed(2) : '',
                    notes: '',
                  },
                ]);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-sage-mint hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add split line</span>
            </button>
          </div>
        )}
      </div>

      {/* 2. Link as refund (only for deposits when not split) */}
      {txType === 'deposit' && !splitOpen && (
        <div className="pt-1.5 border-t border-black/[0.05] dark:border-white/[0.06]">
          <button
            type="button"
            onClick={onToggleRefundOpen}
            className="w-full flex items-center justify-between text-xs font-medium text-ink-light dark:text-ink-dark cursor-pointer py-0.5"
          >
            <span className="inline-flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-sage-mint" />
              <span>Link as refund</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              {refundOfTxId && <PillBadge variant="mint">Linked</PillBadge>}
              {refundOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light" />
              )}
            </span>
          </button>

          {refundOpen && (
            <div className="mt-2 space-y-2">
              <input
                type="text"
                placeholder="Search prior expenses by category, note, or date…"
                value={refundSearch}
                onChange={(e) => onChangeRefundSearch(e.target.value)}
                className="w-full rounded-xl px-3 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
              />

              <div className="max-h-36 overflow-y-auto space-y-1">
                {refundOfTxId && (
                  <button
                    type="button"
                    onClick={() => onSelectRefundOfTxId(null)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] text-coral hover:bg-coral/10 cursor-pointer"
                  >
                    Clear refund link
                  </button>
                )}
                {withdrawalCandidates.length === 0 ? (
                  <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark px-1">
                    No matching withdrawal transactions found.
                  </p>
                ) : (
                  withdrawalCandidates.map((tx) => {
                    const selected = refundOfTxId === tx.id;
                    return (
                      <button
                        key={tx.id}
                        type="button"
                        onClick={() => onSelectRefundOfTxId(tx.id)}
                        className={[
                          'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] border cursor-pointer transition-colors',
                          selected
                            ? 'border-sage-mint bg-sage-mint/12'
                            : 'border-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.05]',
                        ].join(' ')}
                      >
                        <div className="min-w-0">
                          <span className="font-medium block truncate">
                            {tx.primary_category}
                            {tx.notes ? ` · ${tx.notes}` : ''}
                          </span>
                          <span className="text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                            {tx.date}
                          </span>
                        </div>
                        <TabularAmount
                          amount={tx.amount}
                          currency={currency}
                          privacyMask={privacyMask}
                          className="shrink-0 font-semibold"
                        />
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Exclude from stats */}
      <div className="pt-1.5 border-t border-black/[0.05] dark:border-white/[0.06]">
        <label className="inline-flex items-center gap-2 text-xs text-ink-light dark:text-ink-dark cursor-pointer select-none">
          <input
            type="checkbox"
            checked={excludeFromStats}
            onChange={(e) => onChangeExcludeFromStats(e.target.checked)}
            className="rounded border-black/20 text-sage-mint focus:ring-sage-mint"
          />
          <span>Exclude from stats (transfers, internal moves)</span>
        </label>
      </div>
    </div>
  );
};
