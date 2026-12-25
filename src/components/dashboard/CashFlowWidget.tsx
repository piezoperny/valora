import React, { useMemo } from 'react';
import { addMonthsToYearMonth } from '../../domain/analytics';
import { normalizeLedger } from '../../domain/ledger';
import type { Transaction } from '../../types/models';
import { CashflowTrendChart, type CashflowTrendPoint } from '../charts/CashflowTrendChart';
import { Card, PillBadge, TabularAmount } from '../ui';
import type { DashboardPeriod } from './types';
import { formatPctDelta } from './types';

export interface CashFlowWidgetProps {
  transactions: readonly Transaction[];
  period: DashboardPeriod;
  currency?: string;
  privacyMask?: boolean;
}

export const CashFlowWidget: React.FC<CashFlowWidgetProps> = ({
  transactions,
  period,
  currency = '€',
  privacyMask = false,
}) => {
  const { income, expenses, net, savingsRatePct, pctVsPrev, trendPoints } =
    useMemo(() => {
      const ledger = normalizeLedger(transactions);

      let curIncome = 0;
      let curExpenses = 0;
      let prevIncome = 0;
      let prevExpenses = 0;

      if (period.mode === 'month') {
        const cur = ledger.monthlyTotals.get(period.yearMonth);
        curIncome = cur?.income ?? 0;
        curExpenses = cur?.expenses ?? 0;
        const prevYm = addMonthsToYearMonth(period.yearMonth, -1);
        const prev = ledger.monthlyTotals.get(prevYm);
        prevIncome = prev?.income ?? 0;
        prevExpenses = prev?.expenses ?? 0;
      } else if (period.mode === 'year') {
        const prevYear = String(Number(period.year) - 1);
        for (const [ym, totals] of ledger.monthlyTotals.entries()) {
          if (ym.startsWith(`${period.year}-`)) {
            curIncome += totals.income;
            curExpenses += totals.expenses;
          } else if (ym.startsWith(`${prevYear}-`)) {
            prevIncome += totals.income;
            prevExpenses += totals.expenses;
          }
        }
      } else {
        for (const totals of ledger.monthlyTotals.values()) {
          curIncome += totals.income;
          curExpenses += totals.expenses;
        }
      }

      const curNet = curIncome - curExpenses;
      const prevNet = prevIncome - prevExpenses;
      const rate = curIncome > 0 ? (curNet / curIncome) * 100 : 0;
      const deltaPct =
        period.mode !== 'all' && prevNet !== 0
          ? ((curNet - prevNet) / Math.abs(prevNet)) * 100
          : null;

      // Build 6-month trend points ending at period anchor
      const now = new Date();
      const currentLocalYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const anchorYm =
        period.mode === 'month'
          ? period.yearMonth
          : period.mode === 'year'
            ? period.year === currentLocalYm.slice(0, 4)
              ? currentLocalYm
              : `${period.year}-12`
            : Array.from(ledger.monthlyTotals.keys()).sort().pop() ??
              period.yearMonth;

      const pts: CashflowTrendPoint[] = [];
      for (let i = 5; i >= 0; i--) {
        const ym = addMonthsToYearMonth(anchorYm, -i);
        const t = ledger.monthlyTotals.get(ym) ?? { income: 0, expenses: 0 };
        const sRate = t.income > 0 ? ((t.income - t.expenses) / t.income) * 100 : 0;
        pts.push({
          yearMonth: ym,
          income: t.income,
          expenses: t.expenses,
          savingsRatePct: sRate,
        });
      }

      return {
        income: curIncome,
        expenses: curExpenses,
        net: curNet,
        savingsRatePct: rate,
        pctVsPrev: deltaPct,
        trendPoints: pts,
      };
    }, [transactions, period]);

  const totalFlow = income + expenses;
  const incomeWidthPct = totalFlow > 0 ? (income / totalFlow) * 100 : 50;

  return (
    <Card padding="md" className="h-full flex flex-col" data-testid="widget-cash-flow">
      <div className="flex items-start justify-between gap-2 mb-3.5 shrink-0">
        <div>
          <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark lowercase">
            Cash flow
          </p>
          <div className="flex items-baseline gap-2.5 mt-1">
            {privacyMask ? (
              <span className="text-2xl sm:text-[28px] font-bold kpi-figure">
                {currency}••••
              </span>
            ) : (
              <TabularAmount
                amount={net}
                currency={currency}
                showSign
                colorize
                decimals={0}
                className="text-2xl sm:text-[28px] font-bold kpi-figure"
              />
            )}
            {pctVsPrev !== null ? (
              <PillBadge variant={pctVsPrev >= 0 ? 'mint' : 'coral'} size="sm">
                <span className="tabular-nums">{formatPctDelta(pctVsPrev)}</span>
              </PillBadge>
            ) : null}
          </div>
        </div>
      </div>

      {/* Horizontal proportional Income vs Expenses bar */}
      {totalFlow > 0 ? (
        <div className="h-2 w-full rounded-full bg-coral/75 overflow-hidden flex mb-3.5 shrink-0">
          <div
            className="h-full bg-sage-mint transition-all duration-300 ease-snappy"
            style={{ width: `${incomeWidthPct.toFixed(1)}%` }}
          />
        </div>
      ) : (
        <div
          className="h-2 w-full rounded-full bg-surface-muted-light dark:bg-surface-muted-dark overflow-hidden mb-3.5 shrink-0"
          data-testid="cashflow-empty-track"
        />
      )}

      {/* Income / Expenses / Saved % tiles */}
      <div className="grid grid-cols-3 gap-2 mb-4 shrink-0">
        <div className="rounded-2xl bg-surface-muted-light/85 dark:bg-surface-muted-dark/80 px-3 py-2.5">
          <p className="text-[11px] font-normal text-ink-muted-light dark:text-ink-muted-dark lowercase">
            Income
          </p>
          {privacyMask ? (
            <p className="text-sm font-semibold tabular-nums text-pine-text mt-0.5">
              {currency}••••
            </p>
          ) : (
            <TabularAmount
              amount={income}
              currency={currency}
              decimals={0}
              className="text-sm font-semibold text-pine-text block mt-0.5"
            />
          )}
        </div>

        <div className="rounded-2xl bg-surface-muted-light/85 dark:bg-surface-muted-dark/80 px-3 py-2.5">
          <p className="text-[11px] font-normal text-ink-muted-light dark:text-ink-muted-dark lowercase">
            Expenses
          </p>
          {privacyMask ? (
            <p className="text-sm font-semibold tabular-nums text-coral mt-0.5">
              {currency}••••
            </p>
          ) : (
            <TabularAmount
              amount={expenses}
              currency={currency}
              decimals={0}
              className="text-sm font-semibold text-coral block mt-0.5"
            />
          )}
        </div>

        <div className="rounded-2xl bg-surface-muted-light/85 dark:bg-surface-muted-dark/80 px-3 py-2.5">
          <p className="text-[11px] font-normal text-ink-muted-light dark:text-ink-muted-dark lowercase">
            Saved %
          </p>
          <p className="text-sm font-semibold tabular-nums text-ink-light dark:text-ink-dark mt-0.5">
            {privacyMask ? '••%' : `${savingsRatePct.toFixed(1)}%`}
          </p>
        </div>
      </div>

      <div className="mt-auto pt-1">
        <p className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5 lowercase">
          Previous periods trend
        </p>
        <CashflowTrendChart
          points={trendPoints}
          currency={currency}
          privacyMask={privacyMask}
          height={148}
        />
      </div>
    </Card>
  );
};
