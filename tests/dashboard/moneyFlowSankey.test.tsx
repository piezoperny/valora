// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MoneyFlowSankeyChart } from '../../src/components/charts/MoneyFlowSankeyChart';
import { InsightsScreen } from '../../src/screens/InsightsScreen';
import type { PrimaryCategoryBreakdown } from '../../src/domain/analytics';
import type { Category, Transaction } from '../../src/types/models';

afterEach(() => {
  cleanup();
});

const CATEGORIES: Category[] = [
  {
    id: 'c-bills',
    primary_name: 'Bills',
    secondary_name: 'Rent',
    type: 'expense',
    icon_key: 'home',
    color_hex: '#E57373',
    sort_order: 1,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'c-food',
    primary_name: 'Food',
    secondary_name: 'Groceries',
    type: 'expense',
    icon_key: 'shopping-cart',
    color_hex: '#2D7A59',
    sort_order: 2,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'c-inc',
    primary_name: 'Income',
    secondary_name: 'Salary',
    type: 'income',
    icon_key: 'wallet',
    color_hex: '#2D7A59',
    sort_order: 3,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
];

function makeCat(primary: string, amount: number, total: number): PrimaryCategoryBreakdown {
  return {
    primaryCategory: primary,
    amount,
    percentage: total > 0 ? (amount / total) * 100 : 0,
    transactionCount: 1,
    subcategories: [],
  };
}

describe('MoneyFlowSankeyChart & InsightsScreen Cash Flow integration', () => {
  it('renders interactive Sankey with hover readout, expandable Other group, and strict privacyMask', () => {
    const total = 5000;
    const cats = [
      makeCat('Housing', 2500, total),
      makeCat('Food', 1500, total),
      makeCat('Transport', 850, total),
      makeCat('Books', 60, total),
      makeCat('Coffee', 50, total),
      makeCat('Fees', 40, total),
    ];

    const { rerender } = render(
      <MoneyFlowSankeyChart
        income={8000}
        expenses={total}
        categories={cats}
        currency="€"
        privacyMask={false}
      />,
    );

    expect(screen.getByTestId('money-flow-sankey')).toBeTruthy();
    expect(screen.getByTestId('sankey-node-cat:__other__')).toBeTruthy();

    // Hovering Housing updates the inline readout with % of expenses & income
    fireEvent.mouseEnter(screen.getByTestId('sankey-node-cat:Housing'));
    const readout = screen.getByTestId('sankey-readout').textContent ?? '';
    expect(readout).toContain('Housing');
    expect(readout).toContain('50.0% of expenses');

    // Expanding Other reveals Books, Coffee, Fees individually
    fireEvent.click(screen.getByTestId('sankey-toggle-other-btn'));
    expect(screen.queryByTestId('sankey-node-cat:__other__')).toBeNull();
    expect(screen.getByTestId('sankey-node-cat:Books')).toBeTruthy();

    // Enabling privacyMask hides all amounts and percentages
    rerender(
      <MoneyFlowSankeyChart
        income={8000}
        expenses={total}
        categories={cats}
        currency="€"
        privacyMask={true}
      />,
    );
    expect(screen.getByTestId('money-flow-sankey').textContent).not.toContain('8,000');
    expect(screen.getByTestId('money-flow-sankey').textContent).toContain('€••••');
  });

  it('integrates inside InsightsScreen Cash & Money Flow with Sankey/Donut toggle and Year selector', () => {
    const txs: Transaction[] = [
      {
        id: 't1',
        date: '2026-04-01',
        type: 'deposit',
        amount: 3500,
        category_id: 'c-inc',
        primary_category: 'Income',
        secondary_category: 'Salary',
        notes: 'Salary',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 't2',
        date: '2026-04-05',
        type: 'withdrawal',
        amount: -1000,
        category_id: 'c-bills',
        primary_category: 'Bills',
        secondary_category: 'Rent',
        notes: 'Rent',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 't3',
        date: '2026-04-12',
        type: 'withdrawal',
        amount: -400,
        category_id: 'c-food',
        primary_category: 'Food',
        secondary_category: 'Groceries',
        notes: 'Market',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    render(
      <InsightsScreen
        transactions={txs}
        categories={CATEGORIES}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
      />,
    );

    // Navigate to Cash & Money Flow tab
    fireEvent.click(screen.getByTestId('insights-rail-cashflow'));
    expect(screen.getByTestId('money-flow-sankey')).toBeTruthy();

    // Select full year 2026
    const periodSelect = screen.getByTestId('money-flow-period-select') as HTMLSelectElement;
    fireEvent.change(periodSelect, { target: { value: '2026' } });
    expect(screen.getByTestId('sankey-node-income').textContent).toContain('3,500');
    expect(screen.getByTestId('sankey-node-savings').textContent).toContain('2,100');

    // Toggle to Donut and back to Sankey
    fireEvent.click(screen.getByRole('tab', { name: 'Donut' }));
    expect(screen.queryByTestId('money-flow-sankey')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Sankey' }));
    expect(screen.getByTestId('money-flow-sankey')).toBeTruthy();
  });

  it('splits Savings into Invested (ETFs) and Kept in cash, and shows cash buffer pill when buys exceed savings', () => {
    const cats = [makeCat('Housing', 1000, 1000)];

    const { rerender } = render(
      <MoneyFlowSankeyChart
        income={3000}
        expenses={1000}
        investedAmount={1200}
        categories={cats}
        currency="€"
        privacyMask={false}
      />,
    );

    expect(screen.getByTestId('sankey-node-savings:invested').textContent).toContain('1,200');
    expect(screen.getByTestId('sankey-node-savings:cash').textContent).toContain('800');
    expect(screen.queryByTestId('sankey-cash-buffer-pill')).toBeNull();

    // When invested (2500) > savings (2000), ribbon caps at 2000 and shows €500 from cash buffer pill
    rerender(
      <MoneyFlowSankeyChart
        income={3000}
        expenses={1000}
        investedAmount={2500}
        categories={cats}
        currency="€"
        privacyMask={false}
      />,
    );
    expect(screen.getByTestId('sankey-node-savings:invested').textContent).toContain('2,000');
    expect(screen.queryByTestId('sankey-node-savings:cash')).toBeNull();
    expect(screen.getByTestId('sankey-cash-buffer-pill').textContent).toContain('from cash buffer');
  });

  it('shows ETF sales as a second left-column inflow alongside gross ETF buys while keeping Savings honest', () => {
    const cats = [makeCat('Bills', 814.01, 814.01)];
    const { rerender } = render(
      <MoneyFlowSankeyChart
        income={3311}
        expenses={814.01}
        investedAmount={1799.56}
        soldAmount={4647.78}
        categories={cats}
        currency="€"
        privacyMask={false}
      />,
    );

    expect(screen.getByTestId('sankey-node-income').textContent).toContain('3,311');
    expect(screen.getByTestId('sankey-node-etf_sales').textContent).toContain('ETF sales');
    expect(screen.getByTestId('sankey-node-etf_sales').textContent).toContain('4,648');
    // Savings stays equal to Income - Expenses (2,497), not inflated by ETF sales
    expect(screen.getByTestId('sankey-node-savings').textContent).toContain('2,497');
    expect(screen.getByTestId('sankey-node-savings:invested').textContent).toContain('1,800');
    expect(screen.getByTestId('sankey-node-savings:cash').textContent).toContain('5,345');

    rerender(
      <MoneyFlowSankeyChart
        income={3311}
        expenses={814.01}
        investedAmount={1799.56}
        soldAmount={4647.78}
        categories={cats}
        currency="€"
        privacyMask={true}
      />,
    );
    expect(screen.getByTestId('sankey-node-etf_sales').textContent).toContain('€••••');
    expect(screen.getByTestId('sankey-node-etf_sales').textContent).not.toContain('4,648');
  });
});
