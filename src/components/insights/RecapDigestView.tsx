import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { formatYearMonthLabel, getCurrentYearMonth } from '../../domain/analytics';
import type { NormalizedLedger } from '../../domain/ledger';
import {
  computeRecapDigest,
  getAvailableRecapPeriods,
  type RecapGranularity,
} from '../../domain/recapDigest';
import type {
  Account,
  AccountSnapshot,
  Category,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
  Transaction,
} from '../../types/models';
import { Card, PillBadge, SegmentedControl, TabularAmount } from '../ui';
import { getCategoryColor, getCategoryIcon } from '../ui/CategoryIcon';

export interface RecapDigestViewProps {
  transactions: readonly Transaction[];
  categories: readonly Category[];
  monthlySnapshots: readonly MonthlySnapshot[];
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades: readonly HoldingTrade[];
  ledger: NormalizedLedger;
  currency: string;
  privacyMask?: boolean;
  onDrillDownCategory?: (
    category: string,
    period: { granularity: RecapGranularity; period: string },
  ) => void;
}

function formatPct(value: number, withSign = false): string {
  const abs = Math.abs(value).toFixed(0);
  if (!withSign) return `${abs}%`;
  return `${value > 0 ? '+' : value < 0 ? '-' : ''}${abs}%`;
}

function formatPp(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(1)} pp`;
}

export const RecapDigestView: React.FC<RecapDigestViewProps> = ({
  transactions,
  categories,
  monthlySnapshots,
  accounts,
  holdings,
  accountSnapshots,
  holdingSnapshots,
  holdingTrades,
  ledger,
  currency,
  privacyMask = false,
  onDrillDownCategory,
}) => {
  const currentYm = useMemo(() => getCurrentYearMonth(), []);
  const available = useMemo(
    () => getAvailableRecapPeriods(transactions, monthlySnapshots, ledger),
    [transactions, monthlySnapshots, ledger],
  );

  const [granularity, setGranularity] = useState<RecapGranularity>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(
    () => available.latestMonth ?? currentYm,
  );
  const [selectedYear, setSelectedYear] = useState<string>(
    () => available.latestYear ?? currentYm.slice(0, 4),
  );

  // Sync default selection if data loads asynchronously
  useEffect(() => {
    if (
      available.months.length > 0 &&
      !available.months.includes(selectedMonth)
    ) {
      setSelectedMonth(available.latestMonth ?? currentYm);
    }
  }, [available.months, available.latestMonth, selectedMonth, currentYm]);

  useEffect(() => {
    if (available.years.length > 0 && !available.years.includes(selectedYear)) {
      setSelectedYear(available.latestYear ?? currentYm.slice(0, 4));
    }
  }, [available.years, available.latestYear, selectedYear, currentYm]);

  const activeList = granularity === 'month' ? available.months : available.years;
  const activePeriod = granularity === 'month' ? selectedMonth : selectedYear;
  const activeIdx = activeList.indexOf(activePeriod);

  const canStepPrev = activeIdx > 0;
  const canStepNext = activeIdx !== -1 && activeIdx < activeList.length - 1;

  const stepPeriod = (delta: -1 | 1) => {
    if (activeIdx === -1) return;
    const nextIdx = activeIdx + delta;
    if (nextIdx < 0 || nextIdx >= activeList.length) return;
    if (granularity === 'month') {
      setSelectedMonth(activeList[nextIdx]);
    } else {
      setSelectedYear(activeList[nextIdx]);
    }
  };

  const digest = useMemo(
    () =>
      computeRecapDigest({
        granularity,
        period: activePeriod,
        transactions,
        monthlySnapshots,
        accounts,
        holdings,
        accountSnapshots,
        holdingSnapshots,
        holdingTrades,
        ledger,
        currentYearMonth: currentYm,
      }),
    [
      granularity,
      activePeriod,
      transactions,
      monthlySnapshots,
      accounts,
      holdings,
      accountSnapshots,
      holdingSnapshots,
      holdingTrades,
      ledger,
      currentYm,
    ],
  );

  const categoryMetaMap = useMemo(() => {
    const map = new Map<string, { colorHex: string; iconKey: string }>();
    for (const c of categories) {
      if (c.deleted_at_ms !== null) continue;
      if (!map.has(c.primary_name)) {
        map.set(c.primary_name, { colorHex: c.color_hex, iconKey: c.icon_key });
      }
    }
    return map;
  }, [categories]);

  const periodDisplayLabel =
    granularity === 'month'
      ? formatYearMonthLabel(activePeriod)
      : activePeriod;

  return (
    <div className="space-y-4" data-testid="insights-recap-view">
      {/* Header & Period Stepper */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<RecapGranularity>
            size="sm"
            ariaLabel="Recap period mode"
            value={granularity}
            onChange={setGranularity}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'year', label: 'Year' },
            ]}
          />

          <div className="inline-flex items-center gap-1 rounded-full bg-surface-light dark:bg-surface-dark border border-black/[0.07] dark:border-white/[0.09] px-1.5 py-1">
            <button
              type="button"
              aria-label="Previous recap period"
              disabled={!canStepPrev}
              onClick={() => stepPeriod(-1)}
              className="p-1 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer disabled:cursor-default"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span
              data-testid="recap-period-label"
              className="px-2 text-xs font-semibold tabular-nums min-w-[78px] text-center"
            >
              {periodDisplayLabel}
            </span>
            <button
              type="button"
              aria-label="Next recap period"
              disabled={!canStepNext}
              onClick={() => stepPeriod(1)}
              className="p-1 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer disabled:cursor-default"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {digest.isInProgress && (
            <PillBadge variant="amber" size="sm" data-testid="recap-in-progress-badge">
              In progress
            </PillBadge>
          )}
        </div>

        {digest.baselineLabel && (
          <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            Baseline: {digest.baselineLabel}
          </span>
        )}
      </div>

      {/* 4 Scannable Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card 1: Savings & Savings Rate */}
        <Card padding="lg" data-testid="recap-card-savings" className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
                Savings &amp; savings rate
              </p>
              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                <TabularAmount
                  amount={digest.netSavings}
                  currency={currency}
                  privacyMask={privacyMask}
                  showSign
                  colorize
                  className="text-2xl font-bold tracking-tight"
                />
                {digest.savingsRatePct !== null && (
                  <PillBadge
                    variant={digest.savingsRatePct >= 0 ? 'mint' : 'coral'}
                    size="sm"
                  >
                    <span className="tabular-nums">
                      {privacyMask ? '••%' : `${digest.savingsRatePct.toFixed(1)}% saved`}
                    </span>
                  </PillBadge>
                )}
              </div>
            </div>

            {digest.savingsRateDeltaPp !== null && !privacyMask && (
              <PillBadge
                variant={digest.savingsRateDeltaPp >= 0 ? 'mint' : 'coral'}
                size="sm"
              >
                <span className="tabular-nums">
                  {formatPp(digest.savingsRateDeltaPp)} {digest.baselineLabel}
                </span>
              </PillBadge>
            )}
          </div>

          {!digest.hasCashflowData ? (
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              No income or expenses recorded for {periodDisplayLabel}.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-black/[0.05] dark:border-white/[0.06] text-xs">
              <div>
                <span className="block text-ink-muted-light dark:text-ink-muted-dark">
                  Income
                </span>
                <TabularAmount
                  amount={digest.income}
                  currency={currency}
                  privacyMask={privacyMask}
                  className="text-sm font-semibold text-pine-text mt-0.5 block"
                />
              </div>
              <div>
                <span className="block text-ink-muted-light dark:text-ink-muted-dark">
                  Expenses
                </span>
                <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap">
                  <TabularAmount
                    amount={digest.expenses}
                    currency={currency}
                    privacyMask={privacyMask}
                    className="text-sm font-semibold text-ink-light dark:text-ink-dark"
                  />
                  {digest.expensesDeltaPct !== null && !privacyMask && (
                    <span
                      className={[
                        'text-[11px] font-medium tabular-nums',
                        digest.expensesDeltaPct > 5
                          ? 'text-coral'
                          : digest.expensesDeltaPct < -5
                            ? 'text-pine-text'
                            : 'text-ink-muted-light dark:text-ink-muted-dark',
                      ].join(' ')}
                    >
                      ({formatPct(digest.expensesDeltaPct, true)})
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </Card>

        {/* Card 2: Notable Category Spikes & Drops */}
        <Card padding="lg" data-testid="recap-card-anomalies" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
              Notable category shifts
            </p>
            <Sparkles className="w-3.5 h-3.5 text-sage-mint" />
          </div>

          {digest.baselineMonthsUsed === 0 ? (
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              Log at least one prior {granularity} to compare category shifts against your baseline.
            </p>
          ) : digest.anomalies.length === 0 ? (
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              Spending across categories stayed close to your {digest.baselineLabel ?? 'baseline'} — no unusual spikes or drops.
            </p>
          ) : (
            <div className="space-y-2.5">
              {digest.anomalies.map((item) => {
                const isSpike = item.direction === 'spike';
                const interactive = Boolean(onDrillDownCategory);
                return (
                  <div
                    key={item.primaryCategory}
                    data-testid={`recap-anomaly-${item.primaryCategory}`}
                    role={interactive ? 'button' : undefined}
                    tabIndex={interactive ? 0 : undefined}
                    onClick={
                      interactive
                        ? () =>
                            onDrillDownCategory?.(item.primaryCategory, {
                              granularity,
                              period: activePeriod,
                            })
                        : undefined
                    }
                    onKeyDown={
                      interactive
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onDrillDownCategory?.(item.primaryCategory, {
                                granularity,
                                period: activePeriod,
                              });
                            }
                          }
                        : undefined
                    }
                    className={[
                      'flex items-center justify-between gap-2 text-xs',
                      interactive
                        ? 'rounded-xl -mx-2 px-2 py-1.5 hover:bg-surface-muted-light/70 dark:hover:bg-surface-muted-dark/70 transition-colors cursor-pointer'
                        : '',
                    ].join(' ')}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className={[
                          'w-6 h-6 rounded-lg flex items-center justify-center shrink-0',
                          isSpike
                            ? 'bg-coral/15 text-coral'
                            : 'bg-sage-mint/15 text-pine-text',
                        ].join(' ')}
                      >
                        {isSpike ? (
                          <TrendingUp className="w-3.5 h-3.5" />
                        ) : (
                          <TrendingDown className="w-3.5 h-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <span className="font-medium capitalize block truncate text-ink-light dark:text-ink-dark">
                          {item.primaryCategory}
                        </span>
                        <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                          {privacyMask
                            ? '•• vs ••'
                            : `${currency}${Math.round(item.currentAmount)} vs ${currency}${Math.round(item.baselineAmount)} avg`}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1.5">
                      <TabularAmount
                        amount={item.deltaAmount}
                        currency={currency}
                        decimals={0}
                        privacyMask={privacyMask}
                        showSign
                        className={[
                          'font-semibold',
                          isSpike ? 'text-coral' : 'text-pine-text',
                        ].join(' ')}
                      />
                      {item.deltaPct !== null && !privacyMask && (
                        <PillBadge variant={isSpike ? 'coral' : 'mint'} size="sm">
                          <span className="tabular-nums">
                            {formatPct(item.deltaPct, true)}
                          </span>
                        </PillBadge>
                      )}
                      {interactive && (
                        <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Card 3: Wealth Delta (Saved vs. Market / Asset Growth) */}
        <Card padding="lg" data-testid="recap-card-wealth" className="space-y-3">
          <div>
            <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
              Wealth delta · Saved vs. grown
            </p>
            {digest.wealth.hasWealthData ? (
              <TabularAmount
                amount={digest.wealth.deltaNetWorth}
                currency={currency}
                privacyMask={privacyMask}
                showSign
                colorize
                className="text-2xl font-bold tracking-tight mt-1 block"
              />
            ) : (
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-2">
                Add snapshots for {periodDisplayLabel} and the prior period to see how much of your Net Worth change came from savings vs. market growth.
              </p>
            )}
          </div>

          {digest.wealth.hasWealthData && (
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-black/[0.05] dark:border-white/[0.06] text-xs">
              <div>
                <span className="block text-ink-muted-light dark:text-ink-muted-dark">
                  Saved from cashflow
                </span>
                <TabularAmount
                  amount={digest.wealth.saved}
                  currency={currency}
                  privacyMask={privacyMask}
                  showSign
                  colorize
                  className="text-sm font-semibold mt-0.5 block"
                />
              </div>
              <div>
                <span className="block text-ink-muted-light dark:text-ink-muted-dark">
                  Market &amp; asset growth
                </span>
                <TabularAmount
                  amount={digest.wealth.grown}
                  currency={currency}
                  privacyMask={privacyMask}
                  showSign
                  colorize
                  className="text-sm font-semibold mt-0.5 block"
                />
              </div>
            </div>
          )}
        </Card>

        {/* Card 4: Top 3 Expense Categories */}
        <Card padding="lg" data-testid="recap-card-top-categories" className="space-y-3">
          <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
            Top expense categories
          </p>

          {digest.topCategories.length === 0 ? (
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              No expenses logged for {periodDisplayLabel}.
            </p>
          ) : (
            <div className="space-y-2.5">
              {digest.topCategories.map((cat) => {
                const meta = categoryMetaMap.get(cat.primaryCategory);
                const color = getCategoryColor(cat.primaryCategory, meta?.colorHex);
                const Icon = getCategoryIcon(cat.primaryCategory, meta?.iconKey);
                const interactive = Boolean(onDrillDownCategory);
                return (
                  <div
                    key={cat.primaryCategory}
                    data-testid={`recap-top-cat-${cat.primaryCategory}`}
                    role={interactive ? 'button' : undefined}
                    tabIndex={interactive ? 0 : undefined}
                    onClick={
                      interactive
                        ? () =>
                            onDrillDownCategory?.(cat.primaryCategory, {
                              granularity,
                              period: activePeriod,
                            })
                        : undefined
                    }
                    onKeyDown={
                      interactive
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onDrillDownCategory?.(cat.primaryCategory, {
                                granularity,
                                period: activePeriod,
                              });
                            }
                          }
                        : undefined
                    }
                    className={[
                      'space-y-1',
                      interactive
                        ? 'rounded-xl -mx-2 px-2 py-1.5 hover:bg-surface-muted-light/70 dark:hover:bg-surface-muted-dark/70 transition-colors cursor-pointer'
                        : '',
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${color}20`, color }}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </span>
                        <span className="font-medium capitalize truncate text-ink-light dark:text-ink-dark">
                          {cat.primaryCategory}
                        </span>
                        <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                          {privacyMask ? '••%' : `${cat.sharePct.toFixed(0)}%`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <TabularAmount
                          amount={cat.amount}
                          currency={currency}
                          decimals={0}
                          privacyMask={privacyMask}
                          className="font-semibold shrink-0"
                        />
                        {interactive && (
                          <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark" />
                        )}
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-surface-muted-light dark:bg-surface-muted-dark overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.max(4, cat.sharePct))}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
