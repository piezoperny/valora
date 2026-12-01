import React, { useMemo, useState } from 'react';
import {
  addMonthsToYearMonth,
  computeExpensesBreakdown,
} from '../../domain/analytics';
import type { Transaction } from '../../types/models';
import { CategoryDonutChart } from '../charts/CategoryDonutChart';
import { Card, PillBadge, SegmentedControl, TabularAmount } from '../ui';
import type { DashboardPeriod } from './types';
import { formatPctDelta } from './types';

export interface ExpensesStructureWidgetProps {
  transactions: readonly Transaction[];
  period: DashboardPeriod;
  currency?: string;
  privacyMask?: boolean;
}

export const ExpensesStructureWidget: React.FC<ExpensesStructureWidgetProps> = ({
  transactions,
  period,
  currency = '€',
  privacyMask = false,
}) => {
  const [viewMode, setViewMode] = useState<'donut' | 'list'>('donut');

  const { current, pctVsPrev } = useMemo(() => {
    const filterKey =
      period.mode === 'month'
        ? period.yearMonth
        : period.mode === 'year'
          ? period.year
          : 'ALL';
    const cur = computeExpensesBreakdown(transactions, filterKey);

    let delta: number | null = null;
    if (period.mode === 'month') {
      const prevYm = addMonthsToYearMonth(period.yearMonth, -1);
      const prev = computeExpensesBreakdown(transactions, prevYm);
      if (prev.totalExpenses > 0) {
        delta =
          ((cur.totalExpenses - prev.totalExpenses) / prev.totalExpenses) * 100;
      }
    } else if (period.mode === 'year') {
      const prevYear = String(Number(period.year) - 1);
      const prev = computeExpensesBreakdown(transactions, prevYear);
      if (prev.totalExpenses > 0) {
        delta =
          ((cur.totalExpenses - prev.totalExpenses) / prev.totalExpenses) * 100;
      }
    }

    return { current: cur, pctVsPrev: delta };
  }, [transactions, period]);

  return (
    <Card padding="md" data-testid="widget-expenses-structure">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
            Expenses structure
          </p>
          <div className="flex items-baseline gap-2 mt-0.5">
            {privacyMask ? (
              <span className="text-2xl font-bold tracking-tight tabular-nums">
                {currency}••••
              </span>
            ) : (
              <TabularAmount
                amount={current.totalExpenses}
                currency={currency}
                decimals={0}
                className="text-2xl font-bold tracking-tight"
              />
            )}
            {pctVsPrev !== null ? (
              <PillBadge variant={pctVsPrev <= 0 ? 'mint' : 'coral'} size="sm">
                <span className="tabular-nums">{formatPctDelta(pctVsPrev)}</span>
              </PillBadge>
            ) : null}
          </div>
        </div>

        <SegmentedControl
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'donut', label: 'Donut' },
            { value: 'list', label: 'List' },
          ]}
        />
      </div>

      {current.categories.length === 0 ? (
        <div className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
          No expenses recorded for this period.
        </div>
      ) : viewMode === 'donut' ? (
        <div className="relative">
          <CategoryDonutChart
            categories={current.categories}
            totalExpenses={current.totalExpenses}
            currency={currency}
            size={196}
          />
          {privacyMask ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[196px] h-[196px] flex items-center justify-center"
            >
              <div className="w-[106px] h-[106px] rounded-full bg-surface-light dark:bg-surface-dark flex flex-col items-center justify-center text-center">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Total Spent
                </span>
                <span className="text-lg font-bold tabular-nums text-ink-light dark:text-ink-dark mt-0.5">
                  {currency}••••
                </span>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2.5">
          {current.categories.slice(0, 7).map((cat) => (
            <div key={cat.primaryCategory} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium capitalize truncate pr-2">
                  {cat.primaryCategory}
                </span>
                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span className="text-ink-muted-light dark:text-ink-muted-dark">
                    {cat.percentage.toFixed(0)}%
                  </span>
                  {privacyMask ? (
                    <span className="font-semibold">{currency}••••</span>
                  ) : (
                    <TabularAmount
                      amount={cat.amount}
                      currency={currency}
                      decimals={0}
                      className="font-semibold"
                    />
                  )}
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-surface-muted-light dark:bg-surface-muted-dark overflow-hidden">
                <div
                  className="h-full rounded-full bg-sage-mint"
                  style={{ width: `${Math.min(100, cat.percentage).toFixed(1)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};
