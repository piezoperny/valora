import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import {
  addMonthsToYearMonth,
  buildNetWorthTimeline,
  computeNetWorthGrowthProjection12m,
  filterEffectiveTimeline,
  formatYearMonthLabel,
  getCurrentYearMonth,
  parseAnalyticsSettings,
} from '../domain/analytics';
import type {
  Account,
  AccountSnapshot,
  Category,
  CategoryBudget,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import {
  BalanceTrendWidget,
  CashAdvisorWidget,
  CashFlowWidget,
  CategoriesWatchlistWidget,
  CreditUtilizationWidget,
  CustomizeDashboardDrawer,
  ExpensesStructureWidget,
  LatestTransactionsWidget,
  NetWorthBreakdownSheet,
  parseDashboardLayout,
  serializeDashboardLayout,
  SpendingPaceWidget,
  type DashboardPeriod,
  type DashboardPeriodMode,
  type DashboardWidgetConfig,
  type DashboardWidgetId,
} from '../components/dashboard';
import { MonthlyCheckInBanner } from '../components/snapshots/MonthlyCheckInBanner';
import { SegmentedControl } from '../components/ui';

export interface HomeScreenProps {
  monthlySnapshots: readonly MonthlySnapshot[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  holdingTrades?: readonly HoldingTrade[];
  transactions: readonly Transaction[];
  accounts: readonly Account[];
  holdings: readonly Holding[];
  categories?: readonly Category[];
  categoryBudgets?: readonly CategoryBudget[];
  settings: Record<string, string>;
  privacyMask?: boolean;
  onDataReload?: () => Promise<void> | void;
  onNavigate?: (tab: 'home' | 'ledger' | 'portfolio' | 'snapshots' | 'insights' | 'vault') => void;
  onStartMonthlyCheckIn?: (yearMonth: string) => void;
  onAddTransaction?: () => void;
  onEditTransaction?: (tx: Transaction) => void;
  onAddAccount?: () => void;
  onAddEtf?: () => void;
  onUpsertCategoryBudget?: (input: {
    primary_category: string;
    is_watchlisted: number;
    monthly_budget: number | null;
    sort_order?: number;
  }) => Promise<void> | void;
  onReorderCategoryBudgets?: (orderedIds: string[]) => Promise<void> | void;
  onSaveSetting?: (key: string, value: string) => Promise<void> | void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  monthlySnapshots,
  accountSnapshots,
  holdingSnapshots = [],
  holdingTrades = [],
  transactions,
  accounts,
  holdings,
  categories = [],
  categoryBudgets = [],
  settings,
  privacyMask: controlledPrivacyMask,
  onDataReload,
  onNavigate,
  onStartMonthlyCheckIn,
  onAddTransaction,
  onEditTransaction,
  onAddAccount,
  onUpsertCategoryBudget,
  onReorderCategoryBudgets,
  onSaveSetting,
}) => {
  const privacyMask =
    controlledPrivacyMask !== undefined
      ? controlledPrivacyMask
      : settings.privacy_mask === '1';

  const parsedSettings = useMemo(
    () => parseAnalyticsSettings(settings),
    [settings],
  );
  const currency = parsedSettings.currencySymbol;

  const currentYm = getCurrentYearMonth();
  const defaultYm = currentYm;

  const [period, setPeriod] = useState<DashboardPeriod>(() => ({
    mode: 'month',
    yearMonth: defaultYm,
    year: defaultYm.slice(0, 4),
  }));

  const [layout, setLayout] = useState<DashboardWidgetConfig[]>(() =>
    parseDashboardLayout(settings.dashboard_layout_json),
  );
  useEffect(() => {
    setLayout(parseDashboardLayout(settings.dashboard_layout_json));
  }, [settings.dashboard_layout_json]);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const handleLayoutChange = (next: DashboardWidgetConfig[]) => {
    setLayout(next);
    void onSaveSetting?.(
      'dashboard_layout_json',
      serializeDashboardLayout(next),
    );
  };

  const timeline = useMemo(() => {
    const raw = buildNetWorthTimeline(monthlySnapshots, transactions, {
      accounts,
      holdings,
      accountSnapshots,
      holdingSnapshots,
    });
    return filterEffectiveTimeline(raw, currentYm);
  }, [
    monthlySnapshots,
    transactions,
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots,
    currentYm,
  ]);

  const projection12m = useMemo(
    () => computeNetWorthGrowthProjection12m(timeline),
    [timeline],
  );

  const stepPeriod = (delta: -1 | 1) => {
    setPeriod((prev) => {
      if (prev.mode === 'month') {
        const nextYm = addMonthsToYearMonth(prev.yearMonth, delta);
        return { ...prev, yearMonth: nextYm, year: nextYm.slice(0, 4) };
      }
      if (prev.mode === 'year') {
        const nextYear = String(Number(prev.year) + delta);
        return {
          ...prev,
          year: nextYear,
          yearMonth: `${nextYear}-${prev.yearMonth.slice(5, 7)}`,
        };
      }
      return prev;
    });
  };

  const setPeriodMode = (mode: DashboardPeriodMode) => {
    setPeriod((prev) => ({ ...prev, mode }));
  };

  const periodDisplayLabel =
    period.mode === 'month'
      ? formatYearMonthLabel(period.yearMonth)
      : period.mode === 'year'
        ? period.year
        : 'All time';

  const renderWidget = (id: DashboardWidgetId) => {
    switch (id) {
      case 'balance_trend':
        return (
          <BalanceTrendWidget
            timeline={timeline}
            projection12m={projection12m}
            accounts={accounts}
            holdings={holdings}
            accountSnapshots={accountSnapshots}
            holdingSnapshots={holdingSnapshots}
            period={period}
            currency={currency}
            privacyMask={privacyMask}
            onAddSnapshot={onNavigate ? () => onNavigate('snapshots') : undefined}
            onOpenBreakdown={() => setBreakdownOpen(true)}
          />
        );
      case 'latest_transactions':
        return (
          <LatestTransactionsWidget
            transactions={transactions}
            categories={categories}
            period={period}
            currency={currency}
            privacyMask={privacyMask}
            onAddTransaction={onAddTransaction}
            onEditTransaction={onEditTransaction}
            onViewAll={onNavigate ? () => onNavigate('ledger') : undefined}
          />
        );
      case 'cash_flow':
        return (
          <CashFlowWidget
            transactions={transactions}
            period={period}
            currency={currency}
            privacyMask={privacyMask}
          />
        );
      case 'expenses_structure':
        return (
          <ExpensesStructureWidget
            transactions={transactions}
            period={period}
            currency={currency}
            privacyMask={privacyMask}
          />
        );
      case 'categories_watchlist':
        return (
          <CategoriesWatchlistWidget
            transactions={transactions}
            categories={categories}
            categoryBudgets={categoryBudgets}
            period={period}
            currency={currency}
            privacyMask={privacyMask}
            settings={settings}
            onSaveSetting={onSaveSetting}
            onUpsertCategoryBudget={onUpsertCategoryBudget}
            onReorderCategoryBudgets={onReorderCategoryBudgets}
            onDataReload={onDataReload}
          />
        );
      case 'spending_pace':
        return (
          <SpendingPaceWidget
            transactions={transactions}
            period={period}
            currency={currency}
            privacyMask={privacyMask}
          />
        );
      case 'cash_advisor':
        return (
          <CashAdvisorWidget
            transactions={transactions}
            accounts={accounts}
            accountSnapshots={accountSnapshots}
            monthlySnapshots={monthlySnapshots}
            settings={settings}
            onSaveSetting={onSaveSetting}
            currency={currency}
            privacyMask={privacyMask}
            asOfYearMonth={currentYm}
            onAddSnapshot={onNavigate ? () => onNavigate('snapshots') : undefined}
          />
        );
      case 'credit_utilization':
        return (
          <CreditUtilizationWidget
            accounts={accounts}
            holdings={holdings}
            accountSnapshots={accountSnapshots}
            holdingSnapshots={holdingSnapshots}
            currency={currency}
            privacyMask={privacyMask}
            onAddLiability={onAddAccount}
          />
        );
    }
  };

  const visibleWidgets = layout.filter((w) => w.visible);

  return (
    <div className="space-y-5" data-testid="home-screen">
      {/* Top Bar: Period Selector + Customize (and mobile Quick Add) */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-full bg-surface-light dark:bg-surface-dark px-1.5 py-1 shadow-[0_1px_2px_rgba(20,25,23,0.05)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)]">
            <button
              type="button"
              onClick={() => stepPeriod(-1)}
              disabled={period.mode === 'all'}
              aria-label="Previous period"
              className="p-1.5 rounded-full hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span
              data-testid="dashboard-period-label"
              className="px-2.5 text-xs font-semibold tabular-nums min-w-[88px] text-center lowercase"
            >
              {periodDisplayLabel}
            </span>
            <button
              type="button"
              onClick={() => stepPeriod(1)}
              disabled={period.mode === 'all'}
              aria-label="Next period"
              className="p-1.5 rounded-full hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <SegmentedControl
            size="sm"
            value={period.mode}
            onChange={setPeriodMode}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'year', label: 'Year' },
              { value: 'all', label: 'All' },
            ]}
          />

          {((period.mode === 'month' && period.yearMonth !== currentYm) ||
            (period.mode === 'year' && period.year !== currentYm.slice(0, 4))) && (
            <button
              type="button"
              data-testid="home-period-today-btn"
              onClick={() =>
                setPeriod((prev) =>
                  prev.mode === 'year'
                    ? { ...prev, year: currentYm.slice(0, 4) }
                    : { ...prev, yearMonth: currentYm },
                )
              }
              className="rounded-full px-3 py-1.5 text-xs font-semibold bg-sage-mint/15 text-pine-text hover:bg-sage-mint/25 transition-colors cursor-pointer"
            >
              Today
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {onAddTransaction ? (
            <button
              type="button"
              onClick={onAddTransaction}
              data-testid="home-add-tx-btn"
              className="lg:hidden inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold bg-pine text-white hover:bg-pine-deep active:scale-[0.98] transition-all ease-snappy cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add transaction</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setCustomizeOpen(true)}
            data-testid="customize-dashboard-btn"
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium bg-surface-light dark:bg-surface-dark text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark shadow-[0_1px_2px_rgba(20,25,23,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Customize</span>
          </button>
        </div>
      </div>

      {/* Dismissible Monthly Check-In Prompt */}
      {(onStartMonthlyCheckIn || onNavigate) && (
        <MonthlyCheckInBanner
          accounts={accounts}
          holdings={holdings}
          accountSnapshots={accountSnapshots}
          holdingSnapshots={holdingSnapshots}
          holdingTrades={holdingTrades}
          onStartCheckIn={(ym) => {
            if (onStartMonthlyCheckIn) {
              onStartMonthlyCheckIn(ym);
            } else {
              onNavigate?.('snapshots');
            }
          }}
        />
      )}

      {/* Customizable MoneyMatter Widget Grid */}
      {visibleWidgets.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-black/[0.12] dark:border-white/[0.14] p-10 text-center space-y-2">
          <p className="text-sm font-medium">All dashboard widgets are hidden</p>
          <button
            type="button"
            onClick={() => setCustomizeOpen(true)}
            className="px-4 py-2 rounded-full text-xs font-semibold bg-pine text-white hover:bg-pine-deep cursor-pointer"
          >
            Customize dashboard
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          {visibleWidgets.map((widget) => (
            <div
              key={widget.id}
              className={
                widget.colSpan === 'full' ? 'lg:col-span-2 w-full' : 'w-full h-full'
              }
            >
              {renderWidget(widget.id)}
            </div>
          ))}
        </div>
      )}

      <CustomizeDashboardDrawer
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        layout={layout}
        onChangeLayout={handleLayoutChange}
      />

      <NetWorthBreakdownSheet
        open={breakdownOpen}
        onClose={() => setBreakdownOpen(false)}
        timeline={timeline}
        monthlySnapshots={monthlySnapshots}
        accounts={accounts}
        holdings={holdings}
        accountSnapshots={accountSnapshots}
        holdingSnapshots={holdingSnapshots}
        holdingTrades={holdingTrades}
        currency={currency}
        privacyMask={privacyMask}
      />
    </div>
  );
};
