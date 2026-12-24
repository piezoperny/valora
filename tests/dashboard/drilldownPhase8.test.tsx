// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LedgerScreen } from '../../src/screens/LedgerScreen';
import { InsightsScreen } from '../../src/screens/InsightsScreen';
import { MoneyFlowSankeyChart } from '../../src/components/charts/MoneyFlowSankeyChart';
import { CategoryDonutChart } from '../../src/components/charts/CategoryDonutChart';
import type { Category, Transaction } from '../../src/types/models';
import type { LedgerDrilldownRequest } from '../../src/types/navigation';

const CATEGORIES: Category[] = [
  {
    id: 'cat-food',
    primary_name: 'Food',
    secondary_name: 'Groceries',
    type: 'expense',
    icon_key: 'utensils',
    color_hex: '#2D7A59',
    sort_order: 1,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-housing',
    primary_name: 'Housing',
    secondary_name: 'Rent',
    type: 'expense',
    icon_key: 'home',
    color_hex: '#6089A8',
    sort_order: 2,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-salary',
    primary_name: 'Salary',
    secondary_name: 'Primary',
    type: 'income',
    icon_key: 'wallet',
    color_hex: '#2D7A59',
    sort_order: 3,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
];

const TRANSACTIONS: Transaction[] = [
  {
    id: 'tx-food-oct',
    date: '2026-10-12',
    type: 'withdrawal',
    amount: -120,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'October groceries',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'tx-food-refund-oct',
    date: '2026-10-14',
    type: 'deposit',
    amount: 20,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'Groceries refund',
    parent_tx_id: null,
    refund_of_tx_id: 'tx-food-oct',
    exclude_from_stats: 0,
    created_at_ms: 1100,
    updated_at_ms: 1100,
    deleted_at_ms: null,
  },
  {
    id: 'tx-housing-oct',
    date: '2026-10-01',
    type: 'withdrawal',
    amount: -800,
    category_id: 'cat-housing',
    primary_category: 'Housing',
    secondary_category: 'Rent',
    notes: 'October rent',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 900,
    updated_at_ms: 900,
    deleted_at_ms: null,
  },
  {
    id: 'tx-salary-oct',
    date: '2026-10-25',
    type: 'deposit',
    amount: 3000,
    category_id: 'cat-salary',
    primary_category: 'Salary',
    secondary_category: 'Primary',
    notes: 'October paycheck',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1200,
    updated_at_ms: 1200,
    deleted_at_ms: null,
  },
  {
    id: 'tx-food-sep',
    date: '2026-09-10',
    type: 'withdrawal',
    amount: -90,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'September groceries',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 800,
    updated_at_ms: 800,
    deleted_at_ms: null,
  },
];

describe('Phase 8 — Interactive Cross-App Drill-Downs', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('LedgerScreen applies drilldown filter (keeping linked refunds visible) and fires Back to Insights', () => {
    const onReturn = vi.fn();
    const drilldown: LedgerDrilldownRequest = {
      nonce: 1,
      category: 'Food',
      yearMonth: '2026-10',
      sourceLabel: 'Pivot · Food (2026-10)',
      returnInsightsTab: 'pivot',
    };

    render(
      <LedgerScreen
        transactions={TRANSACTIONS}
        categories={CATEGORIES}
        onAddTransaction={vi.fn()}
        onEditTransaction={vi.fn()}
        onDeleteTransaction={vi.fn()}
        drilldown={drilldown}
        onReturnFromDrilldown={onReturn}
      />,
    );

    expect(screen.getByTestId('ledger-drilldown-banner')).toBeTruthy();
    expect(screen.getByText('Pivot · Food (2026-10)')).toBeTruthy();

    // Both Food expense and linked Food refund in 2026-10 appear; Housing and Sep Food are filtered out
    expect(screen.getByText('October groceries')).toBeTruthy();
    expect(screen.getByText('Groceries refund')).toBeTruthy();
    expect(screen.queryByText('October rent')).toBeNull();
    expect(screen.queryByText('September groceries')).toBeNull();

    fireEvent.click(screen.getByTestId('ledger-drilldown-back'));
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('InsightsScreen Recap & Pivot Matrix emit exact drill-down requests (cell, row total, column total)', () => {
    const onDrillDown = vi.fn();

    const { rerender } = render(
      <InsightsScreen
        transactions={TRANSACTIONS}
        categories={CATEGORIES}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
        activeView="recap"
        onDrillDownToLedger={onDrillDown}
      />,
    );

    // Click Top Expense Category in Recap
    fireEvent.click(screen.getByTestId('recap-top-cat-Housing'));
    expect(onDrillDown).toHaveBeenLastCalledWith({
      category: 'Housing',
      yearMonth: '2026-10',
      sourceLabel: 'Recap · Housing (2026-10)',
      returnInsightsTab: 'recap',
    });

    // Switch to Pivot view and test cell, row total, and column total clicks
    rerender(
      <InsightsScreen
        transactions={TRANSACTIONS}
        categories={CATEGORIES}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
        activeView="pivot"
        onDrillDownToLedger={onDrillDown}
      />,
    );

    fireEvent.click(screen.getByTestId('pivot-cell-Food-2026-10'));
    expect(onDrillDown).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: 'Food',
        yearMonth: '2026-10',
        returnInsightsTab: 'pivot',
      }),
    );

    fireEvent.click(screen.getByTestId('pivot-row-total-Food'));
    expect(onDrillDown).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: 'Food',
        returnInsightsTab: 'pivot',
      }),
    );

    fireEvent.click(screen.getByTestId('pivot-col-total-2026-10'));
    expect(onDrillDown).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: null,
        yearMonth: '2026-10',
        returnInsightsTab: 'pivot',
      }),
    );
  });

  it('MoneyFlowSankeyChart and CategoryDonutChart surface View transactions pill on selection', () => {
    const onSankeyDrill = vi.fn();
    render(
      <MoneyFlowSankeyChart
        income={3000}
        expenses={900}
        categories={[
          { primaryCategory: 'Housing', amount: 800, percentage: 88.9, transactionCount: 1, subcategories: [] },
          { primaryCategory: 'Food', amount: 100, percentage: 11.1, transactionCount: 2, subcategories: [] },
        ]}
        onDrillDownCategory={onSankeyDrill}
      />,
    );

    fireEvent.click(screen.getByTestId('sankey-node-cat:Housing'));
    const sankeyBtn = screen.getByTestId('sankey-drilldown-btn');
    fireEvent.click(sankeyBtn);
    expect(onSankeyDrill).toHaveBeenCalledWith('Housing');

    cleanup();

    const onDonutDrill = vi.fn();
    render(
      <CategoryDonutChart
        totalExpenses={900}
        categories={[
          { primaryCategory: 'Housing', amount: 800, percentage: 88.9, transactionCount: 1, subcategories: [] },
          { primaryCategory: 'Food', amount: 100, percentage: 11.1, transactionCount: 2, subcategories: [] },
        ]}
        onDrillDownCategory={onDonutDrill}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Housing/i }));
    fireEvent.click(screen.getByTestId('donut-drilldown-btn'));
    expect(onDonutDrill).toHaveBeenCalledWith('Housing');
  });
});
