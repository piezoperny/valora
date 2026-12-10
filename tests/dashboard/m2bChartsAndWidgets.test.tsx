// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BalanceTrendWidget } from '../../src/components/dashboard/BalanceTrendWidget';
import { CashFlowWidget } from '../../src/components/dashboard/CashFlowWidget';
import { CategoriesWatchlistWidget } from '../../src/components/dashboard/CategoriesWatchlistWidget';
import { CustomizeDashboardDrawer } from '../../src/components/dashboard/CustomizeDashboardDrawer';
import { DEFAULT_DASHBOARD_LAYOUT } from '../../src/components/dashboard/types';
import { ExpensesStructureWidget } from '../../src/components/dashboard/ExpensesStructureWidget';
import { LatestTransactionsWidget } from '../../src/components/dashboard/LatestTransactionsWidget';
import { CashflowBarChart } from '../../src/components/charts/CashflowBarChart';
import { CashflowTrendChart } from '../../src/components/charts/CashflowTrendChart';
import { CategoryDonutChart } from '../../src/components/charts/CategoryDonutChart';
import { FireRingGauge } from '../../src/components/charts/FireRingGauge';
import { InvestmentProjectionChart } from '../../src/components/charts/InvestmentProjectionChart';
import { NetWorthDriversChart } from '../../src/components/charts/NetWorthDriversChart';
import { NetWorthScrubChart } from '../../src/components/charts/NetWorthScrubChart';
import { PortfolioColumnsChart } from '../../src/components/charts/PortfolioColumnsChart';
import { PortfolioPerformanceChart } from '../../src/components/charts/PortfolioPerformanceChart';
import { Sparkline } from '../../src/components/charts/Sparkline';
import { SpendingPaceChart } from '../../src/components/charts/SpendingPaceChart';
import { StackedNetWorthChart } from '../../src/components/charts/StackedNetWorthChart';
import type { NetWorthTimelinePoint } from '../../src/domain/analytics';
import type { NetWorthDriversResult } from '../../src/domain/drivers';
import type { SpendingPaceResult } from '../../src/domain/paceAndWatchlist';
import type { PortfolioPerformancePoint } from '../../src/domain/portfolio';
import type { Transaction } from '../../src/types/models';

afterEach(() => {
  cleanup();
});

function makeTimelinePoint(
  yearMonth: string,
  totalNetWorth: number,
  momChange: number | null = null,
  momChangePct: number | null = null,
  overrides: Partial<NetWorthTimelinePoint> = {},
): NetWorthTimelinePoint {
  const totalLiquidity = overrides.totalLiquidity ?? totalNetWorth * 0.3;
  const totalStocks = overrides.totalStocks ?? totalNetWorth * 0.7;
  const totalOtherAssets = overrides.totalOtherAssets ?? 0;
  const totalLiabilities = overrides.totalLiabilities ?? 0;
  const totalAssets = totalLiquidity + totalStocks + totalOtherAssets;
  return {
    yearMonth,
    totalLiquidity,
    totalStocks,
    totalOtherAssets,
    totalAssets,
    totalLiabilities,
    totalNetWorth,
    netWorth: totalNetWorth,
    stocksPct: 70,
    liquidityPct: 30,
    income: 4000,
    expenses: 2000,
    savings: 2000,
    savingsRatePct: 50,
    momChange,
    momChangePct,
    yoyChange: null,
    yoyChangePct: null,
    movingAvg12m: 2000,
    isOverrideIncome: false,
    isOverrideExpenses: false,
    ...overrides,
  };
}

function makeTx(
  id: string,
  date: string,
  amount: number,
  primaryCategory: string,
  type: Transaction['type'] = 'withdrawal',
): Transaction {
  return {
    id,
    date,
    amount,
    type,
    category_id: null,
    primary_category: primaryCategory,
    secondary_category: '',
    notes: '',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('M2b §2b.1 critical widget & chart fixes', () => {
  it('LatestTransactionsWidget uses tx.primary_category when resolving icon and masks amounts under privacyMask', () => {
    const txs = [makeTx('tx-1', '2026-12-05', -45, 'food', 'withdrawal')];
    const { container } = render(
      <LatestTransactionsWidget
        transactions={txs}
        period={{ mode: 'month', yearMonth: '2026-12', year: '2026' }}
        currency="€"
        privacyMask
      />,
    );

    expect(screen.getByText('-€••••')).toBeTruthy();
    expect(container.querySelector('svg')).toBeTruthy();
  });

  it('NetWorthScrubChart renders minus sign for negative MoM change, masks values under privacyMask, handles single-point datasets, and uses unique gradient IDs', () => {
    const timeline = [
      makeTimelinePoint('2026-10', 10000, null, null),
      makeTimelinePoint('2026-11', 9500, -500, -5.0),
    ];

    const { rerender, container } = render(
      <NetWorthScrubChart timeline={timeline} currency="€" />,
    );
    expect(screen.getByText('-€500 (-5.0%)')).toBeTruthy();

    rerender(
      <NetWorthScrubChart timeline={timeline} currency="€" privacyMask />,
    );
    expect(screen.getByText('-€••••')).toBeTruthy();
    expect(screen.getByText('€•••• / €••••')).toBeTruthy();
    expect(screen.queryByText('-€500 (-5.0%)')).toBeNull();

    // Single-point dataset
    const single = [makeTimelinePoint('2026-12', 12000, null, null)];
    rerender(<NetWorthScrubChart timeline={single} currency="€" />);
    expect(screen.getByTestId('single-point-dot')).toBeTruthy();
    expect(screen.getAllByText('2026-12').length).toBe(2); // header + 1 centered axis label

    // Unique gradient IDs across multiple instances
    const multi = render(
      <div>
        <NetWorthScrubChart timeline={timeline} />
        <NetWorthScrubChart timeline={timeline} />
      </div>,
    );
    const grads = multi.container.querySelectorAll('linearGradient');
    expect(grads.length).toBe(2);
    expect(grads[0].id).not.toBe(grads[1].id);
    expect(container).toBeTruthy();
  });

  it('PortfolioPerformanceChart resets active scrub on pointerUp and attaches ResizeObserver when series loads asynchronously', () => {
    const observeMock = vi.fn();
    const disconnectMock = vi.fn();
    const OriginalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe = observeMock;
      unobserve = vi.fn();
      disconnect = disconnectMock;
    } as unknown as typeof ResizeObserver;

    try {
      const { rerender } = render(
        <PortfolioPerformanceChart
          series={[]}
          range="3M"
          onRangeChange={vi.fn()}
        />,
      );
      expect(observeMock).not.toHaveBeenCalled();

      const series: PortfolioPerformancePoint[] = [
        {
          period: '2026-01',
          marketValue: 10000,
          netInvested: 10000,
          periodNetFlow: 0,
          unrealizedGain: 0,
          simpleReturnPct: 0,
          twrPct: 0,
        },
        {
          period: '2026-02',
          marketValue: 9500,
          netInvested: 10000,
          periodNetFlow: 0,
          unrealizedGain: -500,
          simpleReturnPct: -5,
          twrPct: -5,
        },
        {
          period: '2026-03',
          marketValue: 11000,
          netInvested: 10000,
          periodNetFlow: 0,
          unrealizedGain: 1000,
          simpleReturnPct: 10,
          twrPct: 10,
        },
      ];

      rerender(
        <PortfolioPerformanceChart
          series={series}
          range="3M"
          onRangeChange={vi.fn()}
        />,
      );
      expect(observeMock).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByText('Return %'));
      const svg = screen.getByRole('img', {
        name: 'Portfolio time-weighted return percentage chart',
      });
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 680,
        height: 220,
        right: 680,
        bottom: 220,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      fireEvent.pointerMove(svg, { clientX: 350, clientY: 100 });
      expect(screen.getByTestId('return-kpi-value').textContent).toBe('-5.00%');
      fireEvent.pointerUp(svg);
      expect(screen.getByTestId('return-kpi-value').textContent).toBe('+10.00%');
    } finally {
      globalThis.ResizeObserver = OriginalRO;
    }
  });

  it('ExpensesStructureWidget passes privacyMask to CategoryDonutChart without overlay div hack', () => {
    const txs = [makeTx('tx-1', '2026-12-01', -120, 'food', 'withdrawal')];
    const { container } = render(
      <ExpensesStructureWidget
        transactions={txs}
        period={{ mode: 'month', yearMonth: '2026-12', year: '2026' }}
        currency="€"
        privacyMask
      />,
    );

    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(screen.getAllByText('€••••').length).toBeGreaterThanOrEqual(2);
  });

  it('FireRingGauge guards non-finite progressPct and hides progress circle when clamped === 0', () => {
    const { container, rerender } = render(<FireRingGauge progressPct={0} />);
    expect(container.querySelectorAll('circle').length).toBe(1);
    expect(screen.getByText('0.0%')).toBeTruthy();

    rerender(<FireRingGauge progressPct={Number.NaN} />);
    expect(container.querySelectorAll('circle').length).toBe(1);
    expect(screen.getByText('0.0%')).toBeTruthy();
    expect(screen.queryByText('NaN%')).toBeNull();

    rerender(<FireRingGauge progressPct={42.5} />);
    expect(container.querySelectorAll('circle').length).toBe(2);
    expect(screen.getByText('42.5%')).toBeTruthy();
  });

  it('CustomizeDashboardDrawer uses Valora branding, dialog ARIA attributes, and closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <CustomizeDashboardDrawer
        open
        onClose={onClose}
        layout={DEFAULT_DASHBOARD_LAYOUT}
        onChangeLayout={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Customize dashboard' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText(/Valora widgets/i)).toBeTruthy();
    expect(screen.queryByText(/MoneyMatter/i)).toBeNull();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('M2b §2b.2 chart visual, mobile touch & edge-case polish', () => {
  it('CategoryDonutChart removes notch on single 100% slice and shows +N more when > 8 categories', () => {
    const { container, rerender } = render(
      <CategoryDonutChart
        categories={[
          {
            primaryCategory: 'food',
            amount: 500,
            percentage: 100,
            transactionCount: 1,
            subcategories: [],
          },
        ]}
        totalExpenses={500}
      />,
    );
    const slice = container.querySelectorAll('circle')[1];
    const dash = slice.getAttribute('stroke-dasharray') ?? '';
    const [lenStr, circStr] = dash.split(' ');
    expect(lenStr).toBe(circStr);

    const tenCats = Array.from({ length: 10 }, (_, idx) => ({
      primaryCategory: `cat-${idx}`,
      amount: 100,
      percentage: 10,
      transactionCount: 1,
      subcategories: [],
    }));
    rerender(<CategoryDonutChart categories={tenCats} totalExpenses={1000} />);
    expect(screen.getByText('+2 more')).toBeTruthy();
  });

  it('CashFlowWidget renders neutral empty track when totalFlow === 0 and caps current-year anchorYm at current month', () => {
    const now = new Date();
    const currentYear = String(now.getFullYear());
    const currentYm = `${currentYear}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    render(
      <CashFlowWidget
        transactions={[]}
        period={{ mode: 'year', year: currentYear, yearMonth: currentYm }}
      />,
    );

    expect(screen.getByTestId('cashflow-empty-track')).toBeTruthy();
    expect(screen.getByText(currentYm)).toBeTruthy();
  });

  it('BalanceTrendWidget renders single-point dot, syncs MoM delta on click, hides 12M projection on historical months, inverts liabilities dots, and uses unique gradient IDs', () => {
    const timeline = [
      makeTimelinePoint('2025-01', 10000, null, null, { totalLiabilities: 3000 }),
      makeTimelinePoint('2025-02', 12000, 2000, 20, { totalLiabilities: 1000 }),
      makeTimelinePoint('2025-03', 11000, -1000, -8.33, { totalLiabilities: 2000 }),
    ];
    const projection12m = [
      { yearMonth: '2026-12', projectedNetWorth: 20000, cumulativeSaved: 5000, cumulativeGrowth: 4000 },
    ];

    const { rerender, container } = render(
      <BalanceTrendWidget
        timeline={[timeline[0]]}
        projection12m={projection12m}
        accounts={[]}
        holdings={[]}
        accountSnapshots={[]}
        holdingSnapshots={[]}
        period={{ mode: 'all', yearMonth: '2026-12', year: '2026' }}
      />,
    );
    expect(screen.getByTestId('single-point-dot')).toBeTruthy();

    rerender(
      <BalanceTrendWidget
        timeline={timeline}
        projection12m={projection12m}
        accounts={[]}
        holdings={[]}
        accountSnapshots={[]}
        holdingSnapshots={[]}
        period={{ mode: 'month', yearMonth: '2025-03', year: '2025' }}
      />,
    );
    // Historical month hides 12M projection button
    expect(screen.queryByText('12M projection')).toBeNull();

    // Tap/click 2025-02 point -> delta syncs to +€2,000 (+20.0%)
    const febLabel = screen.getByText('25-02');
    fireEvent.click(febLabel.closest('g')!);
    expect(screen.getByText('+€2,000')).toBeTruthy();

    // Liabilities filter inverts max/min dot colors
    fireEvent.change(screen.getByTestId('balance-trend-filter'), {
      target: { value: 'liabilities' },
    });
    expect(screen.getByTestId('balance-trend-max-dot').getAttribute('fill')).toBe('#E57373');
    expect(screen.getByTestId('balance-trend-min-dot').getAttribute('fill')).toBe('#2D7A59');

    // Unique gradient IDs
    const multi = render(
      <div>
        <BalanceTrendWidget
          timeline={timeline}
          projection12m={[]}
          accounts={[]}
          holdings={[]}
          accountSnapshots={[]}
          holdingSnapshots={[]}
          period={{ mode: 'all', yearMonth: '2026-12', year: '2026' }}
        />
        <BalanceTrendWidget
          timeline={timeline}
          projection12m={[]}
          accounts={[]}
          holdings={[]}
          accountSnapshots={[]}
          holdingSnapshots={[]}
          period={{ mode: 'all', yearMonth: '2026-12', year: '2026' }}
        />
      </div>,
    );
    const grads = multi.container.querySelectorAll('linearGradient');
    expect(grads.length).toBe(2);
    expect(grads[0].id).not.toBe(grads[1].id);
    expect(container).toBeTruthy();
  });

  it('NetWorthDriversChart uses unique gradient IDs, shows Revalued Assets legend, and adds ARIA img labels', () => {
    const drivers: NetWorthDriversResult = {
      granularity: 'monthly',
      portfolioGroupFilter: null,
      periods: [
        {
          period: '2026-01',
          deltaNetWorth: 1500,
          saved: 1000,
          grown: 500,
          cumulativeNetWorthChange: 1500,
          cumulativeSaved: 1000,
          cumulativeGrown: 500,
          contributionsByPortfolioGroup: { Core: 500 },
          totalContributions: 500,
          grownByPortfolioGroup: { Core: 300 },
        },
      ],
      portfolioGroups: ['Core'],
      totalSaved: 1000,
      totalGrown: 500,
      totalNetWorthChange: 1500,
      totalContributions: 500,
      investmentShareShift: {
        startPeriod: '2026-01',
        endPeriod: '2026-01',
        startInvestedPct: 50,
        currentInvestedPct: 55,
        shiftPct: 5,
      },
      contributionsByHolding: [],
      contributionsByPortfolioGroup: [],
    };

    const { container } = render(
      <div>
        <NetWorthDriversChart drivers={drivers} />
        <NetWorthDriversChart drivers={drivers} />
      </div>,
    );

    const grads = container.querySelectorAll('linearGradient');
    expect(grads.length).toBe(4);
    expect(new Set(Array.from(grads).map((g) => g.id)).size).toBe(4);
    expect(screen.getAllByText('Revalued Assets').length).toBe(2);
    expect(
      screen.getAllByRole('img', {
        name: 'Cumulative saved vs grown net worth chart',
      }).length,
    ).toBe(2);
  });

  it('InvestmentProjectionChart handles negative starting net worth and sets ARIA img label', () => {
    const { container } = render(
      <InvestmentProjectionChart
        currentNw={-5000}
        horizons={[
          {
            years: 5,
            months: 60,
            projectedNetWorth: 15000,
            totalContributions: 12000,
            totalGrowth: 8000,
          },
        ]}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Investment compound projection chart' }),
    ).toBeTruthy();
    const rects = Array.from(container.querySelectorAll('rect'));
    for (const r of rects) {
      expect(Number.isFinite(Number(r.getAttribute('height')))).toBe(true);
    }
  });

  it('StackedNetWorthChart sets ARIA img label and resets hoverIdx on range change', () => {
    const timeline = [
      makeTimelinePoint('2026-01', 10000),
      makeTimelinePoint('2026-02', 11000),
    ];

    render(<StackedNetWorthChart timeline={timeline} />);
    expect(
      screen.getByRole('img', { name: 'Stacked net worth composition chart' }),
    ).toBeTruthy();

    fireEvent.click(screen.getByText('2026-01').closest('g')!);
    fireEvent.click(screen.getByRole('button', { name: '24M' }));
    expect(screen.getByText('2026-02', { selector: 'span' })).toBeTruthy();
  });

  it('PortfolioColumnsChart hides 0-value stubs in grouped mode and CashflowBarChart handles NaN cleanly', () => {
    const timeline = [
      makeTimelinePoint('2026-01', 10000, null, null, {
        totalStocks: 10000,
        totalLiquidity: 0,
        income: Number.NaN,
        expenses: -50,
      }),
    ];

    const { container } = render(<PortfolioColumnsChart timeline={timeline} currency="€" />);
    fireEvent.click(screen.getByRole('button', { name: 'Grouped' }));
    // Only 1 hit rect + 1 ETF bar rect (no 0-value Cash stub rect)
    expect(container.querySelectorAll('rect').length).toBe(2);

    const barRes = render(<CashflowBarChart timeline={timeline} currency="€" />);
    const paths = Array.from(barRes.container.querySelectorAll('path'));
    for (const p of paths) {
      expect(p.getAttribute('d') ?? '').not.toContain('NaN');
    }
  });

  it('CategoriesWatchlistWidget matches empty-state label to active trailingMonths', () => {
    render(
      <CategoriesWatchlistWidget
        transactions={[]}
        period={{ mode: 'month', yearMonth: '2026-12', year: '2026' }}
      />,
    );
    expect(screen.getByText(/track 6-month sparklines/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '12M' }));
    expect(screen.getByText(/track 12-month sparklines/i)).toBeTruthy();
  });

  it('Sparkline, CashflowTrendChart, and SpendingPaceChart guard NaN/negative values and show active dot on tap', () => {
    const spark = render(<Sparkline values={[10, Number.NaN, 20]} />);
    expect(spark.container.querySelector('path')?.getAttribute('d')).not.toContain('NaN');

    const trend = render(
      <CashflowTrendChart
        points={[
          { yearMonth: '2026-11', income: Number.NaN, expenses: -10, savingsRatePct: Number.NaN },
          { yearMonth: '2026-12', income: 3000, expenses: 1500, savingsRatePct: 50 },
        ]}
      />,
    );
    expect(trend.container.querySelector('path')?.getAttribute('d')).not.toContain('NaN');

    const pace: SpendingPaceResult = {
      activeYearMonth: '2026-12',
      daysInMonth: 2,
      asOfDay: 2,
      daysRemaining: 0,
      currentSpentToDate: 200,
      threeMonthAvgAtSameDay: 150,
      threeMonthAvgTotal: 150,
      pctVsThreeMonthAvg: 33.3,
      projectedMonthEndSpend: 200,
      trailingMonthsUsed: ['2026-11'],
      curve: [
        { day: 1, currentCumulative: -20, threeMonthAvgCumulative: 75 },
        { day: 2, currentCumulative: 200, threeMonthAvgCumulative: 150 },
      ],
    };
    render(<SpendingPaceChart pace={pace} />);
    fireEvent.click(screen.getByText('1').closest('g')!);
    expect(screen.getByTestId('spending-pace-active-dot')).toBeTruthy();
  });
});
