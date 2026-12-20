// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  MonthlyExpensesRecapChart,
  computeNiceYTicks,
  type MonthlyExpenseRecapPoint,
  type MonthlyExpenseSeriesMeta,
} from '../../src/components/charts/MonthlyExpensesRecapChart';
import { InsightsScreen } from '../../src/screens/InsightsScreen';
import type { Category, Transaction } from '../../src/types/models';

afterEach(() => {
  cleanup();
});

function makeTx(
  id: string,
  date: string,
  amount: number,
  primaryCategory: string,
  secondaryCategory = '',
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    id,
    date,
    amount,
    type: amount < 0 ? 'withdrawal' : 'deposit',
    category_id: null,
    primary_category: primaryCategory,
    secondary_category: secondaryCategory,
    notes: '',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeCategory(
  id: string,
  primary: string,
  secondary: string,
  colorHex: string,
): Category {
  return {
    id,
    primary_name: primary,
    secondary_name: secondary,
    type: 'expense',
    icon_key: 'tag',
    color_hex: colorHex,
    sort_order: 1,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('computeNiceYTicks', () => {
  it('computes clean rounded ticks for typical spending ranges', () => {
    const res = computeNiceYTicks(4800, 4);
    expect(res.ticks[0]).toBe(0);
    expect(res.niceMax).toBeGreaterThanOrEqual(4800);
    expect(res.ticks[res.ticks.length - 1]).toBe(res.niceMax);
    expect(res.ticks.length).toBeGreaterThanOrEqual(3);
  });

  it('handles zero or non-positive max safely', () => {
    expect(computeNiceYTicks(0)).toEqual({ ticks: [0, 100], niceMax: 100 });
    expect(computeNiceYTicks(-50)).toEqual({ ticks: [0, 100], niceMax: 100 });
  });
});

describe('MonthlyExpensesRecapChart', () => {
  const series: MonthlyExpenseSeriesMeta[] = [
    { key: 'bills', label: 'Bills', color: '#E57373', total: 2200 },
    { key: 'food', label: 'Food', color: '#2D7A59', total: 900 },
    { key: 'leisure', label: 'Leisure', color: '#9B72CF', total: 300 },
  ];

  const points: MonthlyExpenseRecapPoint[] = [
    {
      yearMonth: '2026-09',
      segments: { bills: 1000, food: 400 },
      total: 1400,
      avg3: 1400,
      avg12: 1400,
      momPct: null,
    },
    {
      yearMonth: '2026-10',
      segments: { bills: 1200, food: 500, leisure: 300 },
      total: 2000,
      avg3: 1700,
      avg12: 1700,
      momPct: 42.857,
    },
  ];

  it('renders stacked segments, interactive legend, inline readout, and optional trendline overlay', () => {
    const onToggle = vi.fn();
    const onReset = vi.fn();

    render(
      <MonthlyExpensesRecapChart
        points={points}
        series={series}
        hiddenSeriesKeys={new Set()}
        onToggleSeries={onToggle}
        onResetHidden={onReset}
        currency="€"
      />,
    );

    // Stacked bars & segments rendered
    expect(screen.getByTestId('recap-bar-2026-09')).toBeTruthy();
    expect(screen.getByTestId('recap-bar-2026-10')).toBeTruthy();
    expect(screen.getByTestId('recap-seg-2026-10-bills')).toBeTruthy();
    expect(screen.getByTestId('recap-seg-2026-10-food')).toBeTruthy();
    expect(screen.getByTestId('recap-seg-2026-10-leisure')).toBeTruthy();

    // Defaults to pure stacked bars (no overlay line)
    expect(screen.queryByTestId('recap-overlay-line')).toBeNull();

    // Active readout defaults to latest month (Oct 2026) with total €2,000
    const readout = screen.getByTestId('recap-active-readout');
    expect(within(readout).getByText('Oct 2026')).toBeTruthy();
    expect(within(readout).getByText('€2,000')).toBeTruthy();

    // Hovering earlier month updates inline readout
    fireEvent.mouseEnter(screen.getByTestId('recap-bar-2026-09'));
    expect(within(readout).getByText('Sep 2026')).toBeTruthy();
    expect(within(readout).getByText('€1,400')).toBeTruthy();

    // Toggling legend pill fires callback
    fireEvent.click(screen.getByTestId('recap-legend-bills'));
    expect(onToggle).toHaveBeenCalledWith('bills');

    // Enabling 3M Avg overlay renders the trendline
    fireEvent.click(screen.getByTestId('recap-overlay-avg3'));
    expect(screen.getByTestId('recap-overlay-line')).toBeTruthy();

    // Enabling 12M Avg overlay keeps trendline rendered
    fireEvent.click(screen.getByTestId('recap-overlay-avg12'));
    expect(screen.getByTestId('recap-overlay-line')).toBeTruthy();

    // Returning to Bars hides trendline
    fireEvent.click(screen.getByTestId('recap-overlay-off'));
    expect(screen.queryByTestId('recap-overlay-line')).toBeNull();
  });

  it('masks monetary amounts and percentages when privacyMask is enabled', () => {
    render(
      <MonthlyExpensesRecapChart
        points={points}
        series={series}
        hiddenSeriesKeys={new Set()}
        onToggleSeries={vi.fn()}
        currency="€"
        privacyMask
      />,
    );

    const readout = screen.getByTestId('recap-active-readout');
    expect(within(readout).queryByText('€2,000')).toBeNull();
    expect(within(readout).getAllByText('€••••').length).toBeGreaterThanOrEqual(1);
    expect(within(readout).getByText('••% MoM')).toBeTruthy();
  });
});

describe('InsightsScreen Trends Comparison stacked expenses recap', () => {
  const categories: Category[] = [
    makeCategory('cat-bills', 'Bills', 'Rent', '#C44536'),
    makeCategory('cat-food-1', 'Food', 'Groceries', '#2D7A59'),
    makeCategory('cat-food-2', 'Food', 'Coffee', '#2D7A59'),
    makeCategory('cat-sport', 'Sport', '', '#48CAE4'),
  ];

  // Includes an interior gap month (2026-08) with zero expenses
  const transactions: Transaction[] = [
    makeTx('tx-1', '2026-07-10', -1000, 'Bills', 'Rent'),
    makeTx('tx-2', '2026-07-12', -300, 'Food', 'Groceries'),
    // 2026-08 intentionally has no transactions (gap month)
    makeTx('tx-3', '2026-09-05', -1200, 'Bills', 'Rent'),
    makeTx('tx-4', '2026-09-08', -400, 'Food', 'Groceries'),
    makeTx('tx-5', '2026-09-14', -100, 'Food', 'Coffee'),
    makeTx('tx-6', '2026-09-20', -80, 'Sport', ''),
    // Excluded transaction should not be counted
    makeTx('tx-excluded', '2026-09-22', -9999, 'Bills', 'Rent', {
      exclude_from_stats: 1,
    }),
  ];

  it('does not add new analytics tabs and renders continuous months (including zero gap months) in Trends', () => {
    render(
      <InsightsScreen
        transactions={transactions}
        categories={categories}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
      />,
    );

    // Exactly 4 analytics views (Recap, Trends, Cash Flow, Pivot; Drivers & Net Worth moved into Home Net Worth sheet)
    const desktopRailButtons = screen.getAllByTestId(/^insights-rail-/);
    expect(desktopRailButtons.length).toBe(4);
    expect(screen.getByTestId('insights-rail-recap')).toBeTruthy();
    expect(screen.queryByTestId('insights-rail-drivers')).toBeNull();
    expect(screen.queryByTestId('insights-rail-net_worth')).toBeNull();
    expect(screen.queryByTestId('insights-rail-contributions')).toBeNull();
    expect(screen.queryByTestId('insights-rail-projection')).toBeNull();
    expect(screen.queryByTestId('insights-rail-fire')).toBeNull();

    // Switch to Trends Comparison
    fireEvent.click(screen.getByTestId('insights-rail-trends'));
    expect(screen.getByTestId('insights-view-trends')).toBeTruthy();
    expect(screen.getByTestId('monthly-expenses-recap-chart')).toBeTruthy();

    // Continuous calendar months: 2026-07, gap month 2026-08, and 2026-09 all present
    expect(screen.getByTestId('recap-bar-2026-07')).toBeTruthy();
    expect(screen.getByTestId('recap-bar-2026-08')).toBeTruthy();
    expect(screen.getByTestId('recap-bar-2026-09')).toBeTruthy();

    // Excluded €9,999 is not counted; latest month (2026-09) total = 1200 + 400 + 100 + 80 = €1,780
    const readout = screen.getByTestId('recap-active-readout');
    expect(within(readout).getByText('€1,780')).toBeTruthy();

    // Uses custom category color #C44536 for Bills segment
    const billsSeg = screen.getByTestId('recap-seg-2026-09-bills');
    expect(billsSeg.getAttribute('fill')).toBe('#C44536');
  });

  it('syncs legend category hiding across the chart, KPI cards, and monthly table', () => {
    render(
      <InsightsScreen
        transactions={transactions}
        categories={categories}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
      />,
    );

    fireEvent.click(screen.getByTestId('insights-rail-trends'));

    // Before hiding Bills: latest month spend is €1,780
    expect(screen.getAllByText('€1,780').length).toBeGreaterThanOrEqual(2);

    // Click Bills in legend to hide it
    fireEvent.click(screen.getByTestId('recap-legend-bills'));

    // Bills segment disappears from chart
    expect(screen.queryByTestId('recap-seg-2026-09-bills')).toBeNull();
    // Latest month across readout, KPI card, and table updates to 400 + 100 + 80 = €580
    expect(screen.getAllByText('€580').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('recap-legend-reset')).toBeTruthy();

    // Clicking Reset restores Bills across chart, KPIs, and table
    fireEvent.click(screen.getByTestId('recap-legend-reset'));
    expect(screen.getByTestId('recap-seg-2026-09-bills')).toBeTruthy();
    expect(screen.getAllByText('€1,780').length).toBeGreaterThanOrEqual(2);
  });

  it('stacks by subcategories when a single category has subcategories, and falls back to single bar otherwise', () => {
    render(
      <InsightsScreen
        transactions={transactions}
        categories={categories}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
      />,
    );

    fireEvent.click(screen.getByTestId('insights-rail-trends'));

    const categorySelect = screen.getByLabelText('Select category for trends');

    // Select Food -> stacks by Groceries and Coffee subcategories
    fireEvent.change(categorySelect, { target: { value: 'Food' } });
    expect(screen.getByTestId('recap-legend-groceries')).toBeTruthy();
    expect(screen.getByTestId('recap-legend-coffee')).toBeTruthy();
    expect(screen.getByTestId('recap-seg-2026-09-groceries')).toBeTruthy();
    expect(screen.getByTestId('recap-seg-2026-09-coffee')).toBeTruthy();

    // Select Sport (no subcategories) -> single-color bar for Sport
    fireEvent.change(categorySelect, { target: { value: 'Sport' } });
    expect(screen.getByTestId('recap-legend-sport')).toBeTruthy();
    expect(screen.getByTestId('recap-seg-2026-09-sport')).toBeTruthy();
    expect(screen.queryByTestId('recap-legend-groceries')).toBeNull();
  });

  it('supports switching to the All time range option', () => {
    const multiYearTxs: Transaction[] = [
      makeTx('old-1', '2024-05-10', -500, 'Bills', 'Rent'),
      makeTx('new-1', '2026-09-10', -800, 'Food', 'Groceries'),
    ];

    render(
      <InsightsScreen
        transactions={multiYearTxs}
        categories={categories}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
      />,
    );

    fireEvent.click(screen.getByTestId('insights-rail-trends'));

    // Default 12M excludes 2024-05
    expect(screen.queryByTestId('recap-bar-2024-05')).toBeNull();
    expect(screen.getByTestId('recap-bar-2026-09')).toBeTruthy();

    // Switch to All -> includes 2024-05 through 2026-09 continuously
    fireEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(screen.getByTestId('recap-bar-2024-05')).toBeTruthy();
    expect(screen.getByTestId('recap-bar-2025-01')).toBeTruthy();
    expect(screen.getByTestId('recap-bar-2026-09')).toBeTruthy();
  });
});
