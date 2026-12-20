import React, { useMemo, useState } from 'react';
import { Landmark, TrendingUp } from 'lucide-react';
import { getCurrentYearMonth, type NetWorthTimelinePoint } from '../../domain/analytics';
import {
  computeNetWorthDrivers,
  type DriversGranularity,
  type NetWorthDriversResult,
} from '../../domain/drivers';
import { computePortfolioBreakdown } from '../../domain/portfolio';
import { computeWealthSnapshot } from '../../domain/wealth';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
} from '../../types/models';
import { NetWorthDriversChart } from '../charts/NetWorthDriversChart';
import {
  StackedNetWorthChart,
  type StackedWealthPoint,
} from '../charts/StackedNetWorthChart';
import {
  BottomSheetOrModal,
  Card,
  SegmentedControl,
  TabularAmount,
} from '../ui';

export type NetWorthBreakdownTab = 'asset_class' | 'drivers';

export interface NetWorthBreakdownSheetProps {
  open: boolean;
  onClose: () => void;
  timeline: readonly NetWorthTimelinePoint[];
  monthlySnapshots: readonly MonthlySnapshot[];
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades?: readonly HoldingTrade[];
  currency?: string;
  privacyMask?: boolean;
  initialTab?: NetWorthBreakdownTab;
}

function maskText(currency: string): string {
  return `${currency}••••`;
}

export const NetWorthBreakdownSheet: React.FC<NetWorthBreakdownSheetProps> = ({
  open,
  onClose,
  timeline,
  monthlySnapshots,
  accounts,
  holdings,
  accountSnapshots,
  holdingSnapshots,
  holdingTrades = [],
  currency = '€',
  privacyMask = false,
  initialTab = 'asset_class',
}) => {
  const [activeTab, setActiveTab] = useState<NetWorthBreakdownTab>(initialTab);
  const [driversRange, setDriversRange] = useState<'1Y' | '2Y' | 'ALL'>('1Y');
  const [driversGranularity, setDriversGranularity] =
    useState<DriversGranularity>('monthly');
  const [driversPortfolio, setDriversPortfolio] = useState<string>('ALL');

  const currentYm = getCurrentYearMonth();

  const cappedAccountSnapshots = useMemo(
    () =>
      accountSnapshots.filter(
        (s) => s.deleted_at_ms === null && s.year_month <= currentYm,
      ),
    [accountSnapshots, currentYm],
  );

  const cappedHoldingSnapshots = useMemo(
    () =>
      holdingSnapshots.filter(
        (s) => s.deleted_at_ms === null && s.year_month <= currentYm,
      ),
    [holdingSnapshots, currentYm],
  );

  const portfolio = useMemo(() => {
    if (!open || activeTab !== 'asset_class') return null;
    return computePortfolioBreakdown({
      accounts,
      holdings,
      accountSnapshots: cappedAccountSnapshots,
      holdingSnapshots: cappedHoldingSnapshots,
      activeAtYearMonth: currentYm,
    });
  }, [
    open,
    activeTab,
    accounts,
    holdings,
    cappedAccountSnapshots,
    cappedHoldingSnapshots,
    currentYm,
  ]);

  const stackedWealthSeries: StackedWealthPoint[] = useMemo(() => {
    if (!open || activeTab !== 'asset_class') return [];
    const sortedSnapshots = monthlySnapshots
      .filter((m) => m.deleted_at_ms === null && m.year_month <= currentYm)
      .slice()
      .sort((a, b) => a.year_month.localeCompare(b.year_month));

    return sortedSnapshots.map((ms) => {
      const w = computeWealthSnapshot({
        accounts,
        holdings,
        accountSnapshots,
        holdingSnapshots,
        yearMonth: ms.year_month,
      });
      return {
        yearMonth: ms.year_month,
        cash: w.totalLiquidity,
        portfolios: w.totalHoldings,
        realEstateAndVehicles: w.realEstate + w.vehicles + w.pension,
        ventures: w.ventures,
        liabilities: w.totalLiabilities,
        netWorth: w.totalNetWorth,
      };
    });
  }, [
    open,
    activeTab,
    monthlySnapshots,
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots,
    currentYm,
  ]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    for (const m of monthlySnapshots) {
      if (m.deleted_at_ms === null && m.year_month <= currentYm) {
        months.add(m.year_month);
      }
    }
    return Array.from(months).sort((a, b) => a.localeCompare(b));
  }, [monthlySnapshots, currentYm]);

  const driversFromYm = useMemo(() => {
    if (driversRange === 'ALL' || availableMonths.length === 0) return undefined;
    const count = driversRange === '1Y' ? 12 : 24;
    const idx = Math.max(0, availableMonths.length - count);
    return availableMonths[idx];
  }, [driversRange, availableMonths]);

  const drivers: NetWorthDriversResult | null = useMemo(() => {
    if (!open || activeTab !== 'drivers') return null;
    return computeNetWorthDrivers({
      monthlySnapshots,
      accounts,
      holdings,
      accountSnapshots: cappedAccountSnapshots,
      holdingSnapshots: cappedHoldingSnapshots,
      holdingTrades,
      portfolioGroup: driversPortfolio === 'ALL' ? undefined : driversPortfolio,
      granularity: driversGranularity,
      fromYearMonth: driversFromYm,
      toYearMonth: currentYm,
    });
  }, [
    open,
    activeTab,
    monthlySnapshots,
    accounts,
    holdings,
    cappedAccountSnapshots,
    cappedHoldingSnapshots,
    holdingTrades,
    driversPortfolio,
    driversGranularity,
    driversFromYm,
    currentYm,
  ]);

  const showPortfolioFilter =
    drivers !== null && drivers.portfolioGroups.length >= 2;

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title="Net Worth Breakdown"
      subtitle="Asset class composition & Saved vs. Grown drivers"
      maxWidthClass="sm:max-w-3xl"
    >
      <div className="space-y-4" data-testid="net-worth-breakdown-sheet">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl<NetWorthBreakdownTab>
            size="sm"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'asset_class', label: 'Asset Class' },
              { value: 'drivers', label: 'Saved vs. Grown' },
            ]}
          />
        </div>

        {activeTab === 'asset_class' && portfolio && (
          <div className="space-y-3 sm:space-y-4" data-testid="net-worth-sheet-asset-class">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
              <Card padding="sm" className="rounded-2xl">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Net Worth
                </span>
                {privacyMask ? (
                  <span className="block text-base sm:text-xl font-semibold mt-0.5 tabular-nums">
                    {maskText(currency)}
                  </span>
                ) : (
                  <TabularAmount
                    amount={portfolio.totalNetWorth}
                    currency={currency}
                    decimals={0}
                    className="block text-base sm:text-xl font-semibold mt-0.5"
                  />
                )}
              </Card>
              <Card padding="sm" className="rounded-2xl">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Portfolios
                </span>
                {privacyMask ? (
                  <span className="block text-base sm:text-xl font-semibold text-sage-mint dark:text-pine-text mt-0.5 tabular-nums">
                    {maskText(currency)}
                  </span>
                ) : (
                  <TabularAmount
                    amount={portfolio.totalEtfs}
                    currency={currency}
                    decimals={0}
                    className="block text-base sm:text-xl font-semibold text-sage-mint dark:text-pine-text mt-0.5"
                  />
                )}
              </Card>
              <Card padding="sm" className="rounded-2xl">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Cash &amp; Savings
                </span>
                {privacyMask ? (
                  <span className="block text-base sm:text-xl font-semibold text-lavender mt-0.5 tabular-nums">
                    {maskText(currency)}
                  </span>
                ) : (
                  <TabularAmount
                    amount={portfolio.totalCash}
                    currency={currency}
                    decimals={0}
                    className="block text-base sm:text-xl font-semibold text-lavender mt-0.5"
                  />
                )}
              </Card>
              <Card padding="sm" className="rounded-2xl">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Liabilities
                </span>
                {privacyMask ? (
                  <span className="block text-base sm:text-xl font-semibold text-coral mt-0.5 tabular-nums">
                    {maskText(currency)}
                  </span>
                ) : (
                  <TabularAmount
                    amount={-portfolio.totalLiabilities}
                    currency={currency}
                    decimals={0}
                    className="block text-base sm:text-xl font-semibold text-coral mt-0.5"
                  />
                )}
              </Card>
            </div>

            <Card padding="none" className="p-3 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-sage-mint dark:text-pine-text" />
                <h3 className="text-sm sm:text-base font-semibold tracking-tight">
                  Net Worth History by Asset Class
                </h3>
              </div>
              <StackedNetWorthChart
                timeline={timeline}
                wealthSeries={stackedWealthSeries}
                currency={currency}
                privacyMask={privacyMask}
              />
            </Card>
          </div>
        )}

        {activeTab === 'drivers' && drivers && (
          <div className="space-y-4" data-testid="net-worth-sheet-drivers">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-sage-mint dark:text-pine-text" />
                <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  Decomposes wealth change into cash saved vs. market &amp; asset growth
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl<'1Y' | '2Y' | 'ALL'>
                  size="sm"
                  value={driversRange}
                  onChange={setDriversRange}
                  options={[
                    { value: '1Y', label: '12M' },
                    { value: '2Y', label: '24M' },
                    { value: 'ALL', label: 'All' },
                  ]}
                />
                <SegmentedControl<DriversGranularity>
                  size="sm"
                  value={driversGranularity}
                  onChange={setDriversGranularity}
                  options={[
                    { value: 'monthly', label: 'Monthly' },
                    { value: 'quarterly', label: 'Quarterly' },
                    { value: 'yearly', label: 'Yearly' },
                  ]}
                />
                {showPortfolioFilter && (
                  <select
                    aria-label="Filter by portfolio group"
                    value={driversPortfolio}
                    onChange={(e) => setDriversPortfolio(e.target.value)}
                    className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.06] cursor-pointer"
                  >
                    <option value="ALL">All Portfolios</option>
                    {drivers.portfolioGroups.map((pg) => (
                      <option key={pg} value={pg}>
                        {pg}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card padding="sm" className="rounded-2xl">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Total Saved
                </span>
                {privacyMask ? (
                  <span className="block text-base font-semibold text-sage-mint dark:text-pine-text mt-0.5 tabular-nums">
                    {maskText(currency)}
                  </span>
                ) : (
                  <TabularAmount
                    amount={drivers.totalSaved}
                    currency={currency}
                    showSign
                    decimals={0}
                    className="block text-base font-semibold text-sage-mint dark:text-pine-text mt-0.5"
                  />
                )}
              </Card>

              <Card padding="sm" className="rounded-2xl">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Total Grown
                </span>
                {privacyMask ? (
                  <span className="block text-base font-semibold text-lavender mt-0.5 tabular-nums">
                    {maskText(currency)}
                  </span>
                ) : (
                  <TabularAmount
                    amount={drivers.totalGrown}
                    currency={currency}
                    showSign
                    decimals={0}
                    className="block text-base font-semibold text-lavender mt-0.5"
                  />
                )}
              </Card>

              <Card padding="sm" className="rounded-2xl">
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Net Worth Change
                </span>
                {privacyMask ? (
                  <span className="block text-base font-semibold mt-0.5 tabular-nums">
                    {maskText(currency)}
                  </span>
                ) : (
                  <TabularAmount
                    amount={drivers.totalNetWorthChange}
                    currency={currency}
                    showSign
                    colorize
                    decimals={0}
                    className="block text-base font-semibold mt-0.5"
                  />
                )}
              </Card>

              <Card padding="sm" tone="mint" className="rounded-2xl">
                <span className="text-[11px] text-sage-mint dark:text-pine-text font-medium">
                  Invested Allocation Shift
                </span>
                <p className="text-sm font-semibold tabular-nums mt-0.5">
                  {drivers.investmentShareShift.startInvestedPct.toFixed(0)}% →{' '}
                  {drivers.investmentShareShift.currentInvestedPct.toFixed(0)}%
                </p>
                <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                  {drivers.investmentShareShift.shiftPct >= 0 ? '+' : ''}
                  {drivers.investmentShareShift.shiftPct.toFixed(1)} pp
                </p>
              </Card>
            </div>

            <Card padding="none" className="p-3 sm:p-5">
              <NetWorthDriversChart
                drivers={drivers}
                currency={currency}
                privacyMask={privacyMask}
              />
            </Card>
          </div>
        )}
      </div>
    </BottomSheetOrModal>
  );
};
