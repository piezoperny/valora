import React, { useMemo } from 'react';
import { computeSpendingPace } from '../../domain/paceAndWatchlist';
import type { Transaction } from '../../types/models';
import { SpendingPaceChart } from '../charts/SpendingPaceChart';
import { Card, PillBadge, TabularAmount } from '../ui';
import type { DashboardPeriod } from './types';
import { formatPctDelta } from './types';

export interface SpendingPaceWidgetProps {
  transactions: readonly Transaction[];
  period: DashboardPeriod;
  currency?: string;
  privacyMask?: boolean;
}

function getLocalYearMonth(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export const SpendingPaceWidget: React.FC<SpendingPaceWidgetProps> = ({
  transactions,
  period,
  currency = '€',
  privacyMask = false,
}) => {
  const activeYearMonth =
    period.mode === 'month' ? period.yearMonth : getLocalYearMonth();

  const pace = useMemo(() => {
    const now = new Date();
    const nowYm = getLocalYearMonth(now);
    const asOfDay =
      activeYearMonth === nowYm ? now.getDate() : undefined;
    return computeSpendingPace(transactions, activeYearMonth, { asOfDay });
  }, [transactions, activeYearMonth]);

  const isFaster =
    pace.pctVsThreeMonthAvg !== null && pace.pctVsThreeMonthAvg > 5;

  return (
    <Card padding="md" className="h-full flex flex-col" data-testid="widget-spending-pace">
      <div className="flex items-start justify-between gap-2 mb-3 shrink-0">
        <div>
          <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark lowercase">
            Spending pace · {pace.activeYearMonth}
          </p>
          <div className="flex items-baseline gap-2.5 mt-1">
            {privacyMask ? (
              <span className="text-2xl sm:text-[28px] font-bold kpi-figure">
                {currency}••••
              </span>
            ) : (
              <TabularAmount
                amount={pace.currentSpentToDate}
                currency={currency}
                decimals={0}
                className="text-2xl sm:text-[28px] font-bold kpi-figure"
              />
            )}
            {pace.pctVsThreeMonthAvg !== null ? (
              <PillBadge variant={isFaster ? 'coral' : 'mint'} size="sm">
                <span className="tabular-nums">
                  {formatPctDelta(pace.pctVsThreeMonthAvg)} vs 3-mo
                </span>
              </PillBadge>
            ) : null}
          </div>
        </div>

        <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums lowercase">
          {pace.daysRemaining}d left
        </span>
      </div>

      <div className="flex-1 min-h-0 flex flex-col justify-center">
        <SpendingPaceChart
          pace={pace}
          currency={currency}
          privacyMask={privacyMask}
          height={158}
        />
      </div>

      <div className="mt-auto pt-3 border-t border-black/[0.05] dark:border-white/[0.06] flex items-center justify-between text-xs shrink-0">
        <span className="text-ink-muted-light dark:text-ink-muted-dark lowercase">
          Projected month-end
        </span>
        <div className="flex items-baseline gap-1.5 tabular-nums">
          {privacyMask ? (
            <span className="font-semibold">{currency}••••</span>
          ) : (
            <TabularAmount
              amount={pace.projectedMonthEndSpend}
              currency={currency}
              decimals={0}
              className="font-semibold"
            />
          )}
          {pace.trailingMonthsUsed.length > 0 && pace.threeMonthAvgTotal > 0 ? (
            <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark lowercase">
              vs{' '}
              {privacyMask ? (
                `${currency}••••`
              ) : (
                <TabularAmount
                  amount={pace.threeMonthAvgTotal}
                  currency={currency}
                  decimals={0}
                />
              )}{' '}
              avg
            </span>
          ) : null}
        </div>
      </div>
    </Card>
  );
};
