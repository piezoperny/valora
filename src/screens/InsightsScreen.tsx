import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Flame,
  Landmark,
  PieChart,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  buildMonthlyRecapMatrix,
  buildNetWorthTimeline,
  computeExpensesBreakdown,
  computeFireMetrics,
  computeRunwayAndProjection,
  parseAnalyticsSettings,
} from '../domain/analytics';
import { computePortfolioBreakdown } from '../domain/portfolio';
import type {
  Account,
  AccountSnapshot,
  Category,
  EtfHolding,
  EtfSnapshot,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import {
  Card,
  PillBadge,
  SegmentedControl,
  TabularAmount,
} from '../components/ui';
import {
  CashflowBarChart,
  CategoryDonutChart,
  PortfolioColumnsChart,
} from '../components/charts';

export interface InsightsScreenProps {
  transactions: readonly Transaction[];
  categories: readonly Category[];
  monthlySnapshots: readonly MonthlySnapshot[];
  settings: Record<string, string>;
  onSaveSetting?: (key: string, value: string) => Promise<void> | void;
  accounts?: readonly Account[];
  holdings?: readonly EtfHolding[];
  accountSnapshots?: readonly AccountSnapshot[];
  etfSnapshots?: readonly EtfSnapshot[];
  privacyMask?: boolean;
}

type InsightsTab = 'expenses' | 'recap' | 'runway' | 'portfolio';
type BreakdownScope = 'month' | 'year' | 'all';

const ETF_SHADES = [
  '#2D7A59',
  '#3B966E',
  '#52AD84',
  '#1F5C42',
  '#66C298',
  '#5E8B7E',
  '#8C9EFF',
];

export const InsightsScreen: React.FC<InsightsScreenProps> = ({
  transactions,
  categories,
  monthlySnapshots,
  settings,
  onSaveSetting,
  accounts = [],
  holdings = [],
  accountSnapshots = [],
  etfSnapshots = [],
  privacyMask = false,
}) => {
  const parsedSettings = useMemo(
    () => parseAnalyticsSettings(settings),
    [settings],
  );
  const currency = parsedSettings.currencySymbol;

  const [activeTab, setActiveTab] = useState<InsightsTab>('expenses');
  const [breakdownScope, setBreakdownScope] = useState<BreakdownScope>('month');
  const [expandedPrimary, setExpandedPrimary] = useState<string | null>(null);

  const activeTxs = useMemo(
    () => transactions.filter((t) => t.deleted_at_ms === null),
    [transactions],
  );

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const t of activeTxs) {
      if (t.date.length >= 7) set.add(t.date.slice(0, 7));
    }
    const arr = Array.from(set).sort((a, b) => b.localeCompare(a));
    if (arr.length === 0) {
      arr.push(new Date().toISOString().slice(0, 7));
    }
    return arr;
  }, [activeTxs]);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (const m of availableMonths) set.add(m.slice(0, 4));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableMonths]);

  const [selectedMonth, setSelectedMonth] = useState<string>(
    availableMonths[0],
  );
  const [selectedYear, setSelectedYear] = useState<string>(availableYears[0]);
  const [recapYear, setRecapYear] = useState<string>(availableYears[0]);
  const [cashflowMonths, setCashflowMonths] = useState<'12' | '24' | '60'>('12');

  // FIRE Simulator editable state
  const [simMonthlyTarget, setSimMonthlyTarget] = useState<string>(
    String(parsedSettings.fireMonthlyTarget),
  );
  const [simWrPct, setSimWrPct] = useState<string>(
    String((parsedSettings.fireDesiredWr * 100).toFixed(2).replace(/\.?0+$/, '')),
  );
  const [savingFire, setSavingFire] = useState(false);
  const [fireSavedMsg, setFireSavedMsg] = useState<string | null>(null);

  const timeline = useMemo(
    () => buildNetWorthTimeline(monthlySnapshots, activeTxs),
    [monthlySnapshots, activeTxs],
  );

  const runway = useMemo(
    () =>
      computeRunwayAndProjection(timeline, {
        burnWindowMonths: parsedSettings.runwayBurnWindowMonths,
      }),
    [timeline, parsedSettings.runwayBurnWindowMonths],
  );

  const breakdownPeriod = useMemo(() => {
    if (breakdownScope === 'all') return 'ALL';
    if (breakdownScope === 'year') return selectedYear;
    return selectedMonth;
  }, [breakdownScope, selectedYear, selectedMonth]);

  const breakdown = useMemo(
    () => computeExpensesBreakdown(activeTxs, breakdownPeriod),
    [activeTxs, breakdownPeriod],
  );

  const recapMatrix = useMemo(
    () =>
      buildMonthlyRecapMatrix(activeTxs, categories, {
        year: recapYear === 'ALL' ? undefined : recapYear,
      }),
    [activeTxs, categories, recapYear],
  );

  const latestNw =
    timeline.length > 0 ? timeline[timeline.length - 1].totalNetWorth : 0;

  const fireMetrics = useMemo(() => {
    const monthlyTarget =
      Number.parseFloat(simMonthlyTarget) || parsedSettings.fireMonthlyTarget;
    const wrDecimal =
      (Number.parseFloat(simWrPct) || parsedSettings.fireDesiredWr * 100) / 100;
    return computeFireMetrics({
      currentNw: latestNw,
      monthlyTarget: Math.max(1, monthlyTarget),
      desiredWr: Math.max(0.001, wrDecimal),
      timeline,
    });
  }, [
    latestNw,
    simMonthlyTarget,
    simWrPct,
    parsedSettings.fireMonthlyTarget,
    parsedSettings.fireDesiredWr,
    timeline,
  ]);

  const handleSaveFireDefaults = async () => {
    if (!onSaveSetting) return;
    setSavingFire(true);
    setFireSavedMsg(null);
    try {
      const targetNum = Math.max(1, Number.parseFloat(simMonthlyTarget) || 1400);
      const wrDec = Math.max(0.001, (Number.parseFloat(simWrPct) || 3) / 100);
      await onSaveSetting('fire_monthly_target_allowance', String(targetNum));
      await onSaveSetting('fire_desired_wr', String(wrDec));
      setFireSavedMsg('Saved as default FIRE settings.');
    } finally {
      setSavingFire(false);
    }
  };

  // Max cell value in recap matrix for heatmap shading
  const maxRecapCell = useMemo(() => {
    let max = 0;
    for (const cat of recapMatrix.categories) {
      for (const m of recapMatrix.months) {
        const v = recapMatrix.cells[cat]?.[m] ?? 0;
        if (v > max) max = v;
      }
    }
    return max;
  }, [recapMatrix]);

  const portfolio = useMemo(
    () =>
      computePortfolioBreakdown({
        accounts,
        holdings,
        accountSnapshots,
        etfSnapshots,
      }),
    [accounts, holdings, accountSnapshots, etfSnapshots],
  );

  return (
    <div className="space-y-4" data-testid="insights-screen">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Insights</h1>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            Spending breakdown, category heatmap, runway &amp; portfolio
          </p>
        </div>

        <SegmentedControl<InsightsTab>
          size="sm"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: 'expenses', label: 'Expenses' },
            { value: 'recap', label: 'Recap Matrix' },
            { value: 'runway', label: 'Cashflow & FIRE' },
            { value: 'portfolio', label: 'Portfolio' },
          ]}
        />
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: Expenses Breakdown                                             */}
      {/* ===================================================================== */}
      {activeTab === 'expenses' && (
        <div className="space-y-4">
          <Card padding="md">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <SegmentedControl<BreakdownScope>
                size="sm"
                value={breakdownScope}
                onChange={setBreakdownScope}
                options={[
                  { value: 'month', label: 'Month' },
                  { value: 'year', label: 'Whole Year' },
                  { value: 'all', label: 'All Time' },
                ]}
              />

              {breakdownScope === 'month' && (
                <select
                  aria-label="Breakdown month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                >
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}

              {breakdownScope === 'year' && (
                <select
                  aria-label="Breakdown year"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(e.target.value)}
                  className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
              <div className="flex justify-center">
                <CategoryDonutChart
                  categories={breakdown.categories}
                  totalExpenses={breakdown.totalExpenses}
                  selectedCategory={expandedPrimary}
                  onSelectCategory={setExpandedPrimary}
                  currency={currency}
                />
              </div>

              <div className="space-y-2.5">
                {breakdown.categories.length === 0 ? (
                  <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark text-center py-6">
                    No expenses recorded for {breakdownPeriod}.
                  </p>
                ) : (
                  breakdown.categories.map((cat) => {
                    const isExpanded = expandedPrimary === cat.primaryCategory;
                    return (
                      <div
                        key={cat.primaryCategory}
                        className="rounded-2xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 p-3"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPrimary((prev) =>
                              prev === cat.primaryCategory
                                ? null
                                : cat.primaryCategory,
                            )
                          }
                          className="w-full text-left cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <div className="flex items-center gap-1.5 font-medium min-w-0">
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-60" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                              )}
                              <span className="truncate">
                                {cat.primaryCategory}
                              </span>
                              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                                ({cat.transactionCount})
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                                {cat.percentage.toFixed(1)}%
                              </span>
                              <TabularAmount
                                amount={cat.amount}
                                currency={currency}
                                className="font-semibold"
                              />
                            </div>
                          </div>

                          <div className="h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden mt-2">
                            <div
                              className="h-full rounded-full bg-coral/80"
                              style={{
                                width: `${Math.min(100, Math.max(0, cat.percentage))}%`,
                              }}
                            />
                          </div>
                        </button>

                        {isExpanded && cat.subcategories.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-black/[0.05] dark:border-white/[0.06] space-y-1.5 pl-4">
                            {cat.subcategories.map((sub) => (
                              <div
                                key={sub.name || 'general'}
                                className="flex items-center justify-between text-xs"
                              >
                                <span className="text-ink-muted-light dark:text-ink-muted-dark truncate">
                                  {sub.name || 'General'}
                                </span>
                                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                  <span className="opacity-65">
                                    {sub.percentageOfPrimary.toFixed(0)}%
                                  </span>
                                  <TabularAmount
                                    amount={sub.amount}
                                    currency={currency}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: Monthly Category Recap Matrix                                  */}
      {/* ===================================================================== */}
      {activeTab === 'recap' && (
        <Card padding="none" className="overflow-hidden">
          <div className="p-4 border-b border-black/[0.05] dark:border-white/[0.06] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">
                Monthly Category Recap Matrix
              </h2>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Primary category expenses across months
              </p>
            </div>
            <select
              aria-label="Recap year"
              value={recapYear}
              onChange={(e) => setRecapYear(e.target.value)}
              className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
            >
              <option value="ALL">All Years</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          {recapMatrix.categories.length === 0 ? (
            <div className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
              No expense data available for this period.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border-b border-black/[0.06] dark:border-white/[0.08]">
                    <th className="sticky left-0 z-10 bg-surface-muted-light dark:bg-surface-muted-dark text-left px-3 py-2 font-semibold min-w-[140px] border-r border-black/[0.06] dark:border-white/[0.08]">
                      Category
                    </th>
                    {recapMatrix.months.map((m) => (
                      <th
                        key={m}
                        className="px-2.5 py-2 text-right font-medium whitespace-nowrap"
                      >
                        {m}
                      </th>
                    ))}
                    <th className="px-3 py-2 text-right font-semibold border-l border-black/[0.06] dark:border-white/[0.08]">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
                  {recapMatrix.categories.map((cat) => (
                    <tr key={cat}>
                      <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-2 font-medium border-r border-black/[0.06] dark:border-white/[0.08] truncate max-w-[150px]">
                        {cat}
                      </td>
                      {recapMatrix.months.map((m) => {
                        const val = recapMatrix.cells[cat]?.[m] ?? 0;
                        const intensity =
                          maxRecapCell > 0 ? Math.min(1, val / maxRecapCell) : 0;
                        return (
                          <td
                            key={m}
                            className="px-2.5 py-2 text-right tabular-nums"
                            style={
                              val > 0
                                ? {
                                    backgroundColor: `rgba(229, 115, 115, ${0.06 + intensity * 0.24})`,
                                  }
                                : undefined
                            }
                          >
                            {val > 0 ? (
                              <TabularAmount
                                amount={val}
                                currency={currency}
                                decimals={0}
                              />
                            ) : (
                              <span className="opacity-25">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-right font-semibold tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                        <TabularAmount
                          amount={recapMatrix.totalByCategory[cat] ?? 0}
                          currency={currency}
                          decimals={0}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 font-semibold border-t border-black/[0.08] dark:border-white/[0.1]">
                    <td className="sticky left-0 z-10 bg-surface-muted-light dark:bg-surface-muted-dark px-3 py-2 border-r border-black/[0.06] dark:border-white/[0.08]">
                      Monthly Total
                    </td>
                    {recapMatrix.months.map((m) => (
                      <td key={m} className="px-2.5 py-2 text-right tabular-nums">
                        <TabularAmount
                          amount={recapMatrix.totalByMonth[m] ?? 0}
                          currency={currency}
                          decimals={0}
                        />
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                      <TabularAmount
                        amount={recapMatrix.grandTotal}
                        currency={currency}
                        decimals={0}
                      />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: Cashflow, Runway & FIRE Simulator                              */}
      {/* ===================================================================== */}
      {activeTab === 'runway' && (
        <div className="space-y-4">
          <Card padding="md">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-semibold">
                  Cashflow &amp; 12M Moving Avg Expenses
                </h2>
                <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  Income vs. expenses with trailing 12-month burn trendline
                </p>
              </div>
              <SegmentedControl<'12' | '24' | '60'>
                size="sm"
                value={cashflowMonths}
                onChange={setCashflowMonths}
                options={[
                  { value: '12', label: '12M' },
                  { value: '24', label: '24M' },
                  { value: '60', label: 'All' },
                ]}
              />
            </div>

            <CashflowBarChart
              timeline={timeline}
              maxMonths={Number(cashflowMonths)}
              currency={currency}
            />
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 18M Burn & 1Y No-Income Runway Card */}
            <Card padding="md">
              <div className="flex items-center gap-2 mb-3">
                <ShieldAlert className="w-4 h-4 text-amber-pastel" />
                <h2 className="text-sm font-semibold">
                  Burn Rate &amp; 1Y No-Income Runway
                </h2>
              </div>

              <div className="grid grid-cols-3 gap-2.5 mb-4">
                <div className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    18M Avg Burn
                  </span>
                  <TabularAmount
                    amount={runway.avgBurn18m}
                    currency={currency}
                    decimals={0}
                    className="block text-base font-semibold mt-0.5"
                  />
                </div>
                <div className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    12M Moving Avg
                  </span>
                  <span className="block text-base font-semibold mt-0.5 tabular-nums">
                    {runway.movingAvg12m !== null ? (
                      <TabularAmount
                        amount={runway.movingAvg12m}
                        currency={currency}
                        decimals={0}
                      />
                    ) : (
                      '—'
                    )}
                  </span>
                </div>
                <div className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Runway
                  </span>
                  <span className="block text-base font-semibold mt-0.5 tabular-nums text-sage-mint">
                    {runway.runwayMonths !== null
                      ? `${runway.runwayMonths.toFixed(1)} mo`
                      : '∞'}
                  </span>
                </div>
              </div>

              {runway.projection12m.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
                    12-Month No-Income Projection
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 text-xs">
                    {runway.projection12m.slice(0, 12).map((pt) => (
                      <div
                        key={pt.yearMonth}
                        className="rounded-xl bg-surface-muted-light/50 dark:bg-surface-muted-dark/50 px-2.5 py-1.5 flex items-center justify-between gap-1 tabular-nums"
                      >
                        <span className="text-[11px] opacity-70">
                          {pt.yearMonth.slice(2)}
                        </span>
                        <TabularAmount
                          amount={pt.projectedNetWorth}
                          currency={currency}
                          compact
                          decimals={0}
                          className="font-medium"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            {/* Editable FIRE Simulator Card */}
            <Card padding="md" tone="mint">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-sage-mint" />
                  <h2 className="text-sm font-semibold">FIRE Simulator</h2>
                </div>
                <PillBadge variant="mint" size="sm">
                  {fireMetrics.fiProgressPct.toFixed(1)}% FI
                </PillBadge>
              </div>

              <div className="grid grid-cols-2 gap-3 mb-4">
                <div>
                  <label className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                    Monthly Target ({currency})
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="50"
                    value={simMonthlyTarget}
                    onChange={(e) => setSimMonthlyTarget(e.target.value)}
                    className="w-full rounded-xl px-3 py-1.5 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                    Desired WR (%)
                  </label>
                  <input
                    type="number"
                    min="0.5"
                    max="10"
                    step="0.25"
                    value={simWrPct}
                    onChange={(e) => setSimWrPct(e.target.value)}
                    className="w-full rounded-xl px-3 py-1.5 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1]"
                  />
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-ink-muted-light dark:text-ink-muted-dark">
                    FU Number
                  </span>
                  <TabularAmount
                    amount={fireMetrics.fuNumber}
                    currency={currency}
                    decimals={0}
                    className="font-semibold text-sm"
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted-light dark:text-ink-muted-dark">
                    Remaining to FI
                  </span>
                  <TabularAmount
                    amount={fireMetrics.remainingToFi}
                    currency={currency}
                    decimals={0}
                    className="font-medium"
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted-light dark:text-ink-muted-dark">
                    Projected FIRE Date
                  </span>
                  <span className="font-semibold tabular-nums">
                    {fireMetrics.fireDate
                      ? `${fireMetrics.fireDate} (${fireMetrics.monthsLeft} mo)`
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted-light dark:text-ink-muted-dark">
                    Current Safe Allowance
                  </span>
                  <span className="font-medium tabular-nums">
                    <TabularAmount
                      amount={fireMetrics.monthlySafeAllowance}
                      currency={currency}
                      decimals={0}
                    />
                    /mo ·{' '}
                    <TabularAmount
                      amount={fireMetrics.dailySafeAllowance}
                      currency={currency}
                      decimals={2}
                    />
                    /day
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted-light dark:text-ink-muted-dark">
                    Years of Expenses Funded
                  </span>
                  <span className="font-medium tabular-nums">
                    {fireMetrics.yearsOfExpenses !== null
                      ? `${fireMetrics.yearsOfExpenses.toFixed(1)} yrs`
                      : '—'}
                  </span>
                </div>
              </div>

              {onSaveSetting && (
                <div className="mt-4 pt-3 border-t border-sage-mint/20 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-sage-mint">
                    {fireSavedMsg ?? ''}
                  </span>
                  <button
                    type="button"
                    disabled={savingFire}
                    onClick={handleSaveFireDefaults}
                    className="rounded-full px-3.5 py-1.5 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer disabled:opacity-50"
                  >
                    {savingFire ? 'Saving…' : 'Save as Default'}
                  </button>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: Portfolio (Cash vs. ETFs Columns & Per-ETF / Cash Breakdown)   */}
      {/* ===================================================================== */}
      {activeTab === 'portfolio' && (
        <div className="space-y-4" data-testid="insights-portfolio-tab">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card padding="md">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
                  Total Portfolio
                </span>
                <PieChart className="w-4 h-4 text-ink-muted-light dark:text-ink-muted-dark" />
              </div>
              <TabularAmount
                amount={portfolio.totalPortfolio}
                currency={currency}
                decimals={0}
                className="mt-1.5 block text-2xl font-semibold tracking-tight"
              />
              <p className="mt-1 text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                {portfolio.etfPositions.length} ETF{portfolio.etfPositions.length === 1 ? '' : 's'} ·{' '}
                {portfolio.cashAccounts.length} cash account{portfolio.cashAccounts.length === 1 ? '' : 's'}
              </p>
            </Card>

            <Card padding="md">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
                  Total ETFs
                </span>
                <PillBadge variant="mint" size="sm">
                  {portfolio.etfsPct.toFixed(1)}%
                </PillBadge>
              </div>
              <TabularAmount
                amount={portfolio.totalEtfs}
                currency={currency}
                decimals={0}
                className="mt-1.5 block text-2xl font-semibold tracking-tight text-[#1F5C42] dark:text-[#66C298]"
              />
              <div className="mt-2 h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-sage-mint transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, portfolio.etfsPct))}%` }}
                />
              </div>
            </Card>

            <Card padding="md">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
                  Total Cash
                </span>
                <PillBadge variant="lavender" size="sm">
                  {portfolio.cashPct.toFixed(1)}%
                </PillBadge>
              </div>
              <TabularAmount
                amount={portfolio.totalCash}
                currency={currency}
                decimals={0}
                className="mt-1.5 block text-2xl font-semibold tracking-tight text-[#4959B8] dark:text-[#B5C0FF]"
              />
              <div className="mt-2 h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-lavender transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, portfolio.cashPct))}%` }}
                />
              </div>
            </Card>
          </div>

          {/* Monthly Cash vs. ETFs Column Chart */}
          <Card padding="md">
            <div className="mb-3">
              <h2 className="text-sm font-semibold">Cash vs. ETFs Over Time</h2>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Monthly net worth split between ETFs and cash &amp; liquidity
              </p>
            </div>
            <PortfolioColumnsChart
              timeline={timeline}
              currency={currency}
              privacyMask={privacyMask}
            />
          </Card>

          {/* Breakdowns: Per-ETF + Cash Accounts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Per-ETF Breakdown Card */}
            <Card padding="md">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-sage-mint" />
                  <h2 className="text-sm font-semibold">ETF Holdings Breakdown</h2>
                </div>
                {portfolio.etfPositions.length > 0 && (
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                    {portfolio.etfPositions.length} active
                  </span>
                )}
              </div>

              {portfolio.etfPositions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-black/[0.08] dark:border-white/[0.1] py-10 px-4 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  No active ETF holdings yet. Add an ETF in Snapshots to see your allocation breakdown.
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Stacked allocation bar */}
                  <div className="h-2.5 w-full rounded-full overflow-hidden bg-surface-muted-light dark:bg-surface-muted-dark flex">
                    {portfolio.etfPositions.map((pos, idx) => (
                      <div
                        key={pos.holding.id}
                        title={`${pos.holding.symbol}: ${pos.pctOfEtfs.toFixed(1)}%`}
                        style={{
                          width: `${Math.max(0, pos.pctOfEtfs)}%`,
                          backgroundColor: ETF_SHADES[idx % ETF_SHADES.length],
                        }}
                      />
                    ))}
                  </div>

                  {/* Ranked ETF rows */}
                  <div className="space-y-2.5">
                    {portfolio.etfPositions.map((pos, idx) => {
                      const shade = ETF_SHADES[idx % ETF_SHADES.length];
                      return (
                        <div
                          key={pos.holding.id}
                          className="rounded-2xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 rounded-sm shrink-0"
                                  style={{ backgroundColor: shade }}
                                />
                                <span className="font-semibold text-sm text-ink-light dark:text-ink-dark">
                                  {pos.holding.symbol}
                                </span>
                                {pos.holding.exchange_label && (
                                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-surface-light dark:bg-surface-dark text-ink-muted-light dark:text-ink-muted-dark">
                                    {pos.holding.exchange_label}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-0.5 tabular-nums truncate">
                                {pos.shares.toFixed(2)} sh ×{' '}
                                <TabularAmount
                                  amount={pos.unitPrice}
                                  currency={currency}
                                />
                                {pos.yearMonth ? ` · ${pos.yearMonth}` : ''}
                              </p>
                            </div>

                            <div className="text-right shrink-0">
                              <TabularAmount
                                amount={pos.value}
                                currency={currency}
                                className="text-sm font-semibold"
                              />
                              <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                                {pos.pctOfEtfs.toFixed(1)}% ETFs · {pos.pctOfPortfolio.toFixed(1)}% total
                              </p>
                            </div>
                          </div>

                          <div className="h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden mt-2">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.min(100, Math.max(0, pos.pctOfEtfs))}%`,
                                backgroundColor: shade,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Card>

            {/* Cash Accounts Breakdown Card */}
            <Card padding="md">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-lavender" />
                  <h2 className="text-sm font-semibold">Cash Accounts Breakdown</h2>
                </div>
                {portfolio.cashAccounts.length > 0 && (
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                    {portfolio.cashAccounts.length} active
                  </span>
                )}
              </div>

              {portfolio.cashAccounts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-black/[0.08] dark:border-white/[0.1] py-10 px-4 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  No active cash accounts yet. Add an account in Snapshots to track your liquidity.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {portfolio.cashAccounts.map((acc) => (
                    <div
                      key={acc.account.id}
                      className="rounded-2xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink-light dark:text-ink-dark truncate">
                            {acc.account.name}
                          </p>
                          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark capitalize">
                            {acc.account.group_type.replace(/_/g, ' ')}
                            {acc.account.country_code ? ` · ${acc.account.country_code}` : ''}
                            {acc.yearMonth ? ` · ${acc.yearMonth}` : ''}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <TabularAmount
                            amount={acc.balance}
                            currency={currency}
                            className="text-sm font-semibold"
                          />
                          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                            {acc.pctOfCash.toFixed(1)}% of cash
                          </p>
                        </div>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden mt-2">
                        <div
                          className="h-full rounded-full bg-lavender transition-all duration-300"
                          style={{
                            width: `${Math.min(100, Math.max(0, acc.pctOfCash))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
};
