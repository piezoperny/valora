import React, { useMemo } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import type { Category, Transaction } from '../../types/models';
import { Card, PillBadge, TabularAmount } from '../ui';
import { formatCategoryLabel } from '../ui/categoryLabel';
import { getCategoryColor, getCategoryIcon } from '../ui/CategoryIcon';
import type { DashboardPeriod } from './types';

export interface LatestTransactionsWidgetProps {
  transactions: readonly Transaction[];
  categories?: readonly Category[];
  period: DashboardPeriod;
  currency?: string;
  privacyMask?: boolean;
  onAddTransaction?: () => void;
  onEditTransaction?: (tx: Transaction) => void;
  onViewAll?: () => void;
}

const EMPTY_CATEGORIES: readonly Category[] = [];

export const LatestTransactionsWidget: React.FC<LatestTransactionsWidgetProps> = ({
  transactions,
  categories = EMPTY_CATEGORIES,
  period,
  currency = '€',
  privacyMask = false,
  onAddTransaction,
  onEditTransaction,
  onViewAll,
}) => {
  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) {
      if (c.deleted_at_ms === null) {
        map.set(c.primary_name.trim().toLowerCase(), c);
      }
    }
    return map;
  }, [categories]);

  const recent = useMemo(() => {
    const now = new Date();
    const currentLocalYear = String(now.getFullYear());
    const currentLocalYm = `${currentLocalYear}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const includeAll =
      period.mode === 'all' ||
      (period.mode === 'month' && period.yearMonth >= currentLocalYm) ||
      (period.mode === 'year' && period.year >= currentLocalYear);
    const cutoffEndOfPeriod =
      period.mode === 'month'
        ? `${period.yearMonth}-31`
        : `${period.year}-12-31`;

    const active = transactions.filter((t) => {
      if (t.deleted_at_ms !== null) return false;
      if (t.parent_tx_id !== null) return false; // show split parent rather than duplicate child lines
      if (includeAll) return true;
      return t.date <= cutoffEndOfPeriod;
    });
    return active
      .slice()
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || b.created_at_ms - a.created_at_ms,
      )
      .slice(0, 50);
  }, [transactions, period]);

  return (
    <Card
      padding="md"
      className="h-full flex flex-col lg:h-[420px]"
      data-testid="widget-latest-transactions"
    >
      <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
        <div>
          <h3 className="text-sm font-semibold text-ink-light dark:text-ink-dark">
            Latest transactions
          </h3>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark lowercase">
            {period.mode === 'month'
              ? recent.length > 0 && !recent[0].date.startsWith(period.yearMonth)
                ? `${period.yearMonth} · showing latest`
                : period.yearMonth
              : period.mode === 'year'
                ? period.year
                : 'All time'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onAddTransaction ? (
            <button
              type="button"
              onClick={onAddTransaction}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium bg-sage-mint/12 text-pine-text hover:bg-sage-mint/20 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          ) : null}
          {onViewAll ? (
            <button
              type="button"
              onClick={onViewAll}
              className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {recent.length === 0 ? (
        <div className="flex-1 min-h-0 flex items-center justify-center py-8 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark lowercase">
          No transactions in this period yet.
        </div>
      ) : (
        <div
          className="flex-1 min-h-0 max-h-[340px] lg:max-h-none overflow-y-auto overflow-x-hidden divide-y divide-black/[0.04] dark:divide-white/[0.05]"
          data-testid="latest-transactions-scroll"
        >
          {recent.map((tx) => {
            const cat = categoryMap.get(tx.primary_category.trim().toLowerCase());
            const color = getCategoryColor(tx.primary_category, cat?.color_hex);
            const Icon = getCategoryIcon(tx.primary_category, cat?.icon_key);
            const isIncome = tx.type === 'deposit' || tx.amount > 0;
            const showSubcategory =
              Boolean(tx.secondary_category?.trim()) &&
              tx.secondary_category.trim().toLowerCase() !==
                tx.primary_category.trim().toLowerCase();

            const interactive = Boolean(onEditTransaction);

            return (
              <div
                key={tx.id}
                data-testid={`latest-tx-row-${tx.id}`}
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                onClick={interactive ? () => onEditTransaction?.(tx) : undefined}
                onKeyDown={
                  interactive
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onEditTransaction?.(tx);
                        }
                      }
                    : undefined
                }
                className={[
                  'py-2.5 flex items-center justify-between gap-3 min-w-0',
                  interactive
                    ? 'rounded-xl px-2 hover:bg-surface-muted-light/70 dark:hover:bg-surface-muted-dark/70 transition-colors cursor-pointer'
                    : 'px-1',
                ].join(' ')}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: `${color}1F`,
                      color,
                    }}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-medium text-ink-light dark:text-ink-dark truncate lowercase">
                        {formatCategoryLabel(tx.primary_category)}
                      </span>
                      {showSubcategory ? (
                        <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate lowercase">
                          · {tx.secondary_category}
                        </span>
                      ) : null}
                      {tx.type === 'split_parent' ? (
                        <PillBadge variant="lavender" size="sm">
                          Split
                        </PillBadge>
                      ) : null}
                      {tx.refund_of_tx_id ? (
                        <PillBadge variant="mint" size="sm">
                          Refund
                        </PillBadge>
                      ) : null}
                      {tx.exclude_from_stats === 1 ? (
                        <PillBadge variant="neutral" size="sm">
                          Excluded
                        </PillBadge>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate tabular-nums normal-case">
                      {tx.date}
                      {tx.notes ? ` · ${tx.notes}` : ''}
                    </p>
                  </div>
                </div>

                <div className="shrink-0 text-right">
                  {privacyMask ? (
                    <span
                      className={[
                        'text-xs font-semibold tabular-nums',
                        isIncome ? 'text-pine-text' : 'text-ink-light dark:text-ink-dark',
                      ].join(' ')}
                    >
                      {isIncome ? `+${currency}••••` : `-${currency}••••`}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={tx.amount}
                      currency={currency}
                      showSign={isIncome}
                      colorize={isIncome}
                      className="text-xs font-semibold"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};
