import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, BookmarkPlus, Eye, Pencil, X } from 'lucide-react';
import { computeCategoriesWatchlist } from '../../domain/paceAndWatchlist';
import { getDbClient } from '../../db/dbClient';
import type {
  Category,
  CategoryBudget,
  Transaction,
} from '../../types/models';
import { Sparkline } from '../charts/Sparkline';
import { Card, SegmentedControl, TabularAmount } from '../ui';
import { formatCategoryLabel } from '../ui/categoryLabel';
import type { DashboardPeriod } from './types';
import { formatPctDelta } from './types';

export interface CategoriesWatchlistWidgetProps {
  transactions: readonly Transaction[];
  categories?: readonly Category[];
  categoryBudgets?: readonly CategoryBudget[];
  period: DashboardPeriod;
  currency?: string;
  privacyMask?: boolean;
  settings?: Record<string, string>;
  onSaveSetting?: (key: string, value: string) => Promise<void> | void;
  onUpsertCategoryBudget?: (input: {
    primary_category: string;
    is_watchlisted: number;
    monthly_budget: number | null;
    sort_order?: number;
  }) => Promise<void> | void;
  onReorderCategoryBudgets?: (orderedIds: string[]) => Promise<void> | void;
  onDataReload?: () => Promise<void> | void;
}

const EMPTY_CATEGORIES: readonly Category[] = [];
const EMPTY_CATEGORY_BUDGETS: readonly CategoryBudget[] = [];

export const CategoriesWatchlistWidget: React.FC<CategoriesWatchlistWidgetProps> = ({
  transactions,
  categories = EMPTY_CATEGORIES,
  categoryBudgets = EMPTY_CATEGORY_BUDGETS,
  period,
  currency = '€',
  privacyMask = false,
  settings,
  onSaveSetting,
  onUpsertCategoryBudget,
  onReorderCategoryBudgets,
  onDataReload,
}) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [selectedPrimary, setSelectedPrimary] = useState('');
  const [budgetInput, setBudgetInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [budgetRevealed, setBudgetRevealed] = useState(false);
  const [trailingMonths, setTrailingMonths] = useState<6 | 12>(() =>
    settings?.watchlist_trailing_months === '12' ? 12 : 6,
  );

  useEffect(() => {
    setBudgetRevealed(false);
  }, [privacyMask]);

  useEffect(() => {
    if (settings?.watchlist_trailing_months === '12') {
      setTrailingMonths(12);
    } else if (settings?.watchlist_trailing_months === '6') {
      setTrailingMonths(6);
    }
  }, [settings?.watchlist_trailing_months]);

  const now = new Date();
  const localMonth = String(now.getMonth() + 1).padStart(2, '0');
  const localYearMonth = `${now.getFullYear()}-${localMonth}`;

  const activeYearMonth =
    period.mode === 'month'
      ? period.yearMonth
      : period.mode === 'year'
        ? `${period.year}-${localMonth}`
        : localYearMonth;

  const items = useMemo(
    () =>
      computeCategoriesWatchlist(transactions, categoryBudgets, {
        activeYearMonth,
        trailingMonths,
      }),
    [transactions, categoryBudgets, activeYearMonth, trailingMonths],
  );

  const availablePrimaries = useMemo(() => {
    const set = new Set<string>();
    for (const c of categories) {
      if (c.deleted_at_ms === null && c.is_archived === 0 && c.type === 'expense') {
        set.add(c.primary_name.trim());
      }
    }
    for (const t of transactions) {
      if (t.deleted_at_ms === null && t.type === 'withdrawal' && t.primary_category.trim()) {
        set.add(t.primary_category.trim());
      }
    }
    for (const b of categoryBudgets) {
      if (b.deleted_at_ms === null && b.primary_category.trim()) {
        set.add(b.primary_category.trim());
      }
    }
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [categories, transactions, categoryBudgets]);

  const openEditorFor = (primary?: string, currentBudget?: number | null) => {
    const fallback = primary ?? availablePrimaries[0] ?? 'Groceries';
    setSelectedPrimary(fallback);
    setBudgetInput(
      currentBudget !== null && currentBudget !== undefined
        ? String(currentBudget)
        : '',
    );
    setActionError(null);
    setEditorOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPrimary.trim()) return;
    const parsedBudget =
      budgetInput.trim() === '' ? null : Number(budgetInput.trim());
    if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget < 0)) {
      return;
    }

    try {
      setSaving(true);
      setActionError(null);
      const existing = categoryBudgets.find(
        (b) =>
          b.deleted_at_ms === null &&
          b.primary_category.trim().toLowerCase() ===
            selectedPrimary.trim().toLowerCase(),
      );
      const payload = {
        primary_category: selectedPrimary.trim(),
        is_watchlisted: 1,
        monthly_budget: parsedBudget,
        ...(existing ? { sort_order: existing.sort_order } : {}),
      };
      if (onUpsertCategoryBudget) {
        await onUpsertCategoryBudget(payload);
      } else {
        await getDbClient().categoryBudgets.upsert(payload);
        await onDataReload?.();
      }
      setEditorOpen(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save watchlist');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveWatch = async (primaryCategory: string, monthlyBudget: number | null) => {
    try {
      setActionError(null);
      const payload = {
        primary_category: primaryCategory,
        is_watchlisted: 0,
        monthly_budget: monthlyBudget,
      };
      if (onUpsertCategoryBudget) {
        await onUpsertCategoryBudget(payload);
      } else {
        await getDbClient().categoryBudgets.upsert(payload);
        await onDataReload?.();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update watchlist');
    }
  };

  const handleReorder = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= items.length) return;
    const orderedIds = items.map((item) => item.budget.id);
    const [moved] = orderedIds.splice(index, 1);
    orderedIds.splice(targetIndex, 0, moved);
    try {
      setActionError(null);
      if (onReorderCategoryBudgets) {
        await onReorderCategoryBudgets(orderedIds);
      } else {
        const repo = getDbClient().categoryBudgets as {
          reorder?: (ids: string[]) => Promise<void>;
        };
        await repo.reorder?.(orderedIds);
        await onDataReload?.();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to reorder watchlist');
    }
  };

  return (
    <Card
      padding="md"
      className="h-full flex flex-col lg:h-[420px]"
      data-testid="widget-categories-watchlist"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 shrink-0">
        <div>
          <h3 className="text-sm font-semibold text-ink-light dark:text-ink-dark">
            Categories watchlist
          </h3>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark lowercase">
            {trailingMonths}-month trend & monthly budget caps ({activeYearMonth})
          </p>
        </div>

        <div className="flex items-center gap-2">
          <SegmentedControl
            size="sm"
            value={String(trailingMonths)}
            onChange={(val) => {
              const next: 6 | 12 = val === '12' ? 12 : 6;
              setTrailingMonths(next);
              void onSaveSetting?.('watchlist_trailing_months', String(next));
            }}
            options={[
              { value: '6', label: '6M' },
              { value: '12', label: '12M' },
            ]}
          />
          <button
            type="button"
            onClick={() => openEditorFor()}
            data-testid="watch-category-btn"
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium bg-sage-mint/12 text-pine-text hover:bg-sage-mint/20 cursor-pointer"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            <span>Watch category</span>
          </button>
        </div>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="mb-3 rounded-xl bg-coral/12 px-3 py-2 text-xs text-coral shrink-0"
        >
          {actionError}
        </div>
      ) : null}

      {editorOpen ? (
        <form
          onSubmit={handleSave}
          className="mb-3 rounded-2xl bg-surface-muted-light dark:bg-surface-muted-dark p-3.5 space-y-2.5 shrink-0"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold lowercase">Watchlist & budget</span>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="p-1 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {availablePrimaries.length > 0 ? (
              <select
                value={selectedPrimary}
                onChange={(e) => setSelectedPrimary(e.target.value)}
                className="rounded-xl px-2.5 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
              >
                {availablePrimaries.map((p) => (
                  <option key={p} value={p}>
                    {formatCategoryLabel(p)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={selectedPrimary}
                onChange={(e) => setSelectedPrimary(e.target.value)}
                placeholder="Category name"
                className="rounded-xl px-2.5 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
              />
            )}

            {privacyMask && !budgetRevealed ? (
              <div className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]">
                <span className="tabular-nums text-ink-muted-light dark:text-ink-muted-dark">
                  {currency}••••
                </span>
                <button
                  type="button"
                  data-testid="watchlist-budget-reveal-btn"
                  onClick={() => setBudgetRevealed(true)}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
                >
                  <Eye className="w-3 h-3" />
                  <span>Reveal to edit</span>
                </button>
              </div>
            ) : (
              <input
                type="number"
                min="0"
                step="1"
                value={budgetInput}
                onChange={(e) => setBudgetInput(e.target.value)}
                placeholder={`Monthly budget (${currency}, optional)`}
                className="rounded-xl px-2.5 py-1.5 text-xs tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
              />
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-3 py-1.5 rounded-full text-xs font-semibold bg-pine text-white hover:bg-pine-deep cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      ) : null}

      {items.length === 0 ? (
        <div className="flex-1 min-h-0 flex items-center justify-center py-8 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark lowercase">
          Pin key categories to track {trailingMonths}-month sparklines and monthly budget caps.
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden space-y-2.5 pr-0.5">
          {items.map((item, idx) => {
            const pct = item.budgetProgressPct ?? 0;
            const overBudget = item.budgetRatio !== null && item.budgetRatio > 1;
            const categoryLabel = formatCategoryLabel(item.primaryCategory);
            return (
              <div
                key={item.budget.id}
                className="group rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark transition-colors p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold truncate lowercase">
                        {categoryLabel}
                      </span>
                      <div className="inline-flex items-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity duration-150">
                        <button
                          type="button"
                          onClick={() => void handleReorder(idx, -1)}
                          disabled={idx === 0}
                          aria-label={`Move ${item.primaryCategory} up`}
                          className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark disabled:opacity-30 cursor-pointer disabled:cursor-default"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReorder(idx, 1)}
                          disabled={idx === items.length - 1}
                          aria-label={`Move ${item.primaryCategory} down`}
                          className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark disabled:opacity-30 cursor-pointer disabled:cursor-default"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openEditorFor(item.primaryCategory, item.monthlyBudget)
                          }
                          aria-label={`Edit ${item.primaryCategory} budget`}
                          className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleRemoveWatch(
                              item.primaryCategory,
                              item.monthlyBudget,
                            )
                          }
                          aria-label={`Unwatch ${item.primaryCategory}`}
                          className="p-0.5 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                      {item.pctVsPreviousPeriod !== null
                        ? `${formatPctDelta(item.pctVsPreviousPeriod)} vs prev`
                        : 'No prior month'}
                    </p>
                  </div>

                  <Sparkline
                    values={item.sparklineValues}
                    width={76}
                    height={24}
                    color={overBudget ? '#E57373' : '#34B37E'}
                  />

                  <div className="text-right shrink-0">
                    {privacyMask ? (
                      <span className="text-xs font-semibold tabular-nums">
                        {currency}••••
                      </span>
                    ) : (
                      <TabularAmount
                        amount={item.currentPeriodSpend}
                        currency={currency}
                        decimals={0}
                        className="text-xs font-semibold"
                      />
                    )}
                    {item.monthlyBudget !== null ? (
                      <p className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                        of{' '}
                        {privacyMask ? (
                          `${currency}••••`
                        ) : (
                          <TabularAmount
                            amount={item.monthlyBudget}
                            currency={currency}
                            decimals={0}
                            className="font-normal"
                          />
                        )}
                      </p>
                    ) : null}
                  </div>
                </div>

                {item.monthlyBudget !== null && item.monthlyBudget > 0 ? (
                  <div className="h-1.5 w-full rounded-full bg-surface-light/80 dark:bg-canvas-dark/70 overflow-hidden">
                    <div
                      className={[
                        'h-full rounded-full transition-all duration-300 ease-snappy',
                        overBudget ? 'bg-coral' : 'bg-sage-mint',
                      ].join(' ')}
                      style={{ width: `${Math.min(100, pct).toFixed(1)}%` }}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};
