// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BalanceTrendWidget } from '../../src/components/dashboard/BalanceTrendWidget';
import { NetWorthBreakdownSheet } from '../../src/components/dashboard/NetWorthBreakdownSheet';
import { InsightsScreen } from '../../src/screens/InsightsScreen';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  MonthlySnapshot,
} from '../../src/types/models';
import type { NetWorthTimelinePoint } from '../../src/domain/analytics';

const now = Date.now();

const baseAccounts: Account[] = [
  {
    id: 'acc-1',
    name: 'Checking',
    group_type: 'cash_liquidity',
    is_liability: 0,
    country_code: 'ES',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: now,
    deleted_at_ms: null,
  },
];

const singlePortfolioHoldings: Holding[] = [
  {
    id: 'h-1',
    symbol: 'VWCE',
    quote_ticker: '',
    exchange_label: 'XETRA',
    name: 'Vanguard FTSE All-World',
    asset_class: 'etf',
    portfolio_group: 'Core Portfolio',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: now,
    deleted_at_ms: null,
  },
];

const twoPortfolioHoldings: Holding[] = [
  ...singlePortfolioHoldings,
  {
    id: 'h-2',
    symbol: 'AGGH',
    quote_ticker: '',
    exchange_label: 'XETRA',
    name: 'Global Aggregate Bond',
    asset_class: 'etf',
    portfolio_group: 'Bonds',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 1,
    is_archived: 0,
    updated_at_ms: now,
    deleted_at_ms: null,
  },
];

const monthlySnapshots: MonthlySnapshot[] = [
  {
    id: '2026-10',
    year_month: '2026-10',
    override_income: null,
    override_expenses: null,
    notes: '',
    updated_at_ms: now,
    deleted_at_ms: null,
  },
  {
    id: '2026-11',
    year_month: '2026-11',
    override_income: null,
    override_expenses: null,
    notes: '',
    updated_at_ms: now,
    deleted_at_ms: null,
  },
];

const accountSnapshots: AccountSnapshot[] = [
  {
    id: '2026-10:acc-1',
    year_month: '2026-10',
    account_id: 'acc-1',
    balance: 30000,
    updated_at_ms: now,
    deleted_at_ms: null,
  },
  {
    id: '2026-11:acc-1',
    year_month: '2026-11',
    account_id: 'acc-1',
    balance: 32000,
    updated_at_ms: now,
    deleted_at_ms: null,
  },
];

const holdingSnapshots: HoldingSnapshot[] = [
  {
    id: '2026-10:h-1',
    year_month: '2026-10',
    holding_id: 'h-1',
    shares: 25,
    unit_price: 100,
    updated_at_ms: now,
    deleted_at_ms: null,
  },
  {
    id: '2026-11:h-1',
    year_month: '2026-11',
    holding_id: 'h-1',
    shares: 28,
    unit_price: 107.14,
    updated_at_ms: now,
    deleted_at_ms: null,
  },
];

const timeline: NetWorthTimelinePoint[] = [
  {
    yearMonth: '2026-10',
    totalLiquidity: 30000,
    totalStocks: 2500,
    totalOtherAssets: 0,
    totalLiabilities: 0,
    totalAssets: 32500,
    totalNetWorth: 32500,
    netWorth: 32500,
    stocksPct: 7.7,
    liquidityPct: 92.3,
    income: 3000,
    expenses: 1500,
    savings: 1500,
    savingsRatePct: 50,
    momChange: null,
    momChangePct: null,
    yoyChange: null,
    yoyChangePct: null,
    movingAvg12m: null,
    isOverrideIncome: false,
    isOverrideExpenses: false,
  },
  {
    yearMonth: '2026-11',
    totalLiquidity: 32000,
    totalStocks: 3000,
    totalOtherAssets: 0,
    totalLiabilities: 0,
    totalAssets: 35000,
    totalNetWorth: 35000,
    netWorth: 35000,
    stocksPct: 8.6,
    liquidityPct: 91.4,
    income: 3200,
    expenses: 1200,
    savings: 2000,
    savingsRatePct: 62.5,
    momChange: 2500,
    momChangePct: 7.7,
    yoyChange: null,
    yoyChangePct: null,
    movingAvg12m: null,
    isOverrideIncome: false,
    isOverrideExpenses: false,
  },
];

describe('NetWorthBreakdownSheet & BalanceTrendWidget integration', () => {
  it('triggers onOpenBreakdown from both the icon pill and hero net worth amount', () => {
    const onOpenBreakdown = vi.fn();
    render(
      <BalanceTrendWidget
        timeline={timeline}
        projection12m={[]}
        accounts={baseAccounts}
        holdings={singlePortfolioHoldings}
        accountSnapshots={accountSnapshots}
        holdingSnapshots={holdingSnapshots}
        period={{ mode: 'month', yearMonth: '2026-11', year: '2026' }}
        onOpenBreakdown={onOpenBreakdown}
      />,
    );

    fireEvent.click(screen.getByTestId('balance-trend-breakdown-btn'));
    expect(onOpenBreakdown).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('balance-trend-hero-trigger'));
    expect(onOpenBreakdown).toHaveBeenCalledTimes(2);
  });

  it('switches between Asset Class and Saved vs. Grown tabs and hides portfolio filter when only 1 group exists', () => {
    render(
      <NetWorthBreakdownSheet
        open
        onClose={vi.fn()}
        timeline={timeline}
        monthlySnapshots={monthlySnapshots}
        accounts={baseAccounts}
        holdings={singlePortfolioHoldings}
        accountSnapshots={accountSnapshots}
        holdingSnapshots={holdingSnapshots}
      />,
    );

    expect(screen.getByTestId('net-worth-sheet-asset-class')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Saved vs. Grown' }));
    expect(screen.getByTestId('net-worth-sheet-drivers')).toBeTruthy();
    expect(screen.queryByLabelText('Filter by portfolio group')).toBeNull();
  });

  it('shows portfolio filter dropdown when 2+ portfolio groups exist and masks amounts when privacyMask is active', () => {
    render(
      <NetWorthBreakdownSheet
        open
        onClose={vi.fn()}
        timeline={timeline}
        monthlySnapshots={monthlySnapshots}
        accounts={baseAccounts}
        holdings={twoPortfolioHoldings}
        accountSnapshots={accountSnapshots}
        holdingSnapshots={holdingSnapshots}
        privacyMask
        initialTab="drivers"
      />,
    );

    expect(screen.getByLabelText('Filter by portfolio group')).toBeTruthy();
    expect(screen.getAllByText('€••••').length).toBeGreaterThanOrEqual(3);
  });

  it('keeps only 4 focused tabs in InsightsScreen (Recap, Trends, Cash Flow, Pivot)', () => {
    render(
      <InsightsScreen
        transactions={[]}
        categories={[]}
        monthlySnapshots={monthlySnapshots}
        settings={{}}
        accounts={baseAccounts}
        holdings={singlePortfolioHoldings}
        accountSnapshots={accountSnapshots}
        holdingSnapshots={holdingSnapshots}
      />,
    );

    expect(screen.queryByText('Net Worth Drivers')).toBeNull();
    expect(screen.queryByText('Net Worth History')).toBeNull();
    expect(screen.getAllByText('Recap').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Trends').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Cash Flow').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Pivot').length).toBeGreaterThan(0);
  });
});
