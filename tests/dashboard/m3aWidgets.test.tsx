// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CategoriesWatchlistWidget } from '../../src/components/dashboard/CategoriesWatchlistWidget';
import { CreditUtilizationWidget } from '../../src/components/dashboard/CreditUtilizationWidget';
import { SpendingPaceChart } from '../../src/components/charts/SpendingPaceChart';
import { SpendingPaceWidget } from '../../src/components/dashboard/SpendingPaceWidget';
import type {
  Account,
  AccountSnapshot,
  Category,
  CategoryBudget,
  Transaction,
} from '../../src/types/models';
import type { SpendingPaceResult } from '../../src/domain/paceAndWatchlist';

afterEach(() => {
  cleanup();
});

describe('CategoriesWatchlistWidget', () => {
  it('preserves watchlisted category in <select> when absent from categories and transactions, and formats budget with TabularAmount', () => {
    const categories: Category[] = [
      {
        id: 'cat-1',
        primary_name: 'Groceries',
        secondary_name: 'Food',
        type: 'expense',
        icon_key: 'utensils',
        color_hex: '#10b981',
        sort_order: 1,
        is_archived: 0,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 'cat-2',
        primary_name: 'Dining',
        secondary_name: 'Restaurants',
        type: 'expense',
        icon_key: 'utensils',
        color_hex: '#10b981',
        sort_order: 2,
        is_archived: 0,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];
    const transactions: Transaction[] = [];
    const categoryBudgets: CategoryBudget[] = [
      {
        id: 'cb-1',
        primary_category: 'Travel',
        monthly_budget: 1200,
        is_watchlisted: 1,
        sort_order: 1,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    render(
      <CategoriesWatchlistWidget
        transactions={transactions}
        categories={categories}
        categoryBudgets={categoryBudgets}
        period={{ mode: 'month', yearMonth: '2026-12', year: '2026' }}
        currency="€"
      />,
    );

    expect(screen.getByText('€1,200')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Edit Travel budget'));
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select.value).toBe('Travel');
  });
});

describe('CreditUtilizationWidget', () => {
  it('renders credit cards without creditLimit as liabilities with "No limit set" instead of dropping them or showing debt-free', () => {
    const accounts: Account[] = [
      {
        id: 'cc-nolimit',
        name: 'Amex No Limit',
        group_type: 'credit_card',
        is_liability: 1,
        country_code: 'DE',
        currency: 'EUR',
        metadata_json: '{}',
        is_archived: 0,
        sort_order: 1,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];
    const accountSnapshots: AccountSnapshot[] = [
      {
        id: '2026-12:cc-nolimit',
        account_id: 'cc-nolimit',
        year_month: '2026-12',
        balance: 1500,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    render(
      <CreditUtilizationWidget
        accounts={accounts}
        accountSnapshots={accountSnapshots}
        currency="€"
      />,
    );

    expect(screen.queryByText(/debt-free/i)).toBeNull();
    expect(screen.getByText('Amex No Limit')).toBeTruthy();
    expect(screen.getByText('No limit set')).toBeTruthy();
    expect(screen.getByText('-€1,500')).toBeTruthy();
  });

  it('formats card balance and creditLimit with thousands separators via TabularAmount', () => {
    const accounts: Account[] = [
      {
        id: 'cc-1',
        name: 'Visa Rewards',
        group_type: 'credit_card',
        is_liability: 1,
        country_code: 'DE',
        currency: 'EUR',
        metadata_json: JSON.stringify({ creditLimit: 5000 }),
        is_archived: 0,
        sort_order: 1,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];
    const accountSnapshots: AccountSnapshot[] = [
      {
        id: '2026-12:cc-1',
        account_id: 'cc-1',
        year_month: '2026-12',
        balance: 1500,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    render(
      <CreditUtilizationWidget
        accounts={accounts}
        accountSnapshots={accountSnapshots}
        currency="€"
      />,
    );

    expect(screen.getAllByText('€1,500')).toHaveLength(2);
    expect(screen.getAllByText('€5,000')).toHaveLength(2);
  });
});

describe('SpendingPaceChart & SpendingPaceWidget', () => {
  it('generates distinct linearGradient IDs across multiple SpendingPaceChart instances', () => {
    const pace: SpendingPaceResult = {
      activeYearMonth: '2026-12',
      daysInMonth: 3,
      asOfDay: 2,
      daysRemaining: 1,
      currentSpentToDate: 200,
      threeMonthAvgAtSameDay: 150,
      threeMonthAvgTotal: 225,
      pctVsThreeMonthAvg: 33.3,
      projectedMonthEndSpend: 300,
      trailingMonthsUsed: ['2026-11', '2026-10', '2026-09'],
      curve: [
        { day: 1, currentCumulative: 100, threeMonthAvgCumulative: 75 },
        { day: 2, currentCumulative: 200, threeMonthAvgCumulative: 150 },
        { day: 3, currentCumulative: null, threeMonthAvgCumulative: 225 },
      ],
    };

    const { container } = render(
      <div>
        <SpendingPaceChart pace={pace} />
        <SpendingPaceChart pace={pace} />
      </div>,
    );

    const grads = container.querySelectorAll('linearGradient');
    expect(grads.length).toBe(2);
    expect(grads[0].id).toBeTruthy();
    expect(grads[1].id).toBeTruthy();
    expect(grads[0].id).not.toBe(grads[1].id);
  });

  it('renders SpendingPaceWidget with local YYYY-MM when period mode is all', () => {
    const now = new Date();
    const expectedYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    render(
      <SpendingPaceWidget
        transactions={[]}
        period={{ mode: 'all', yearMonth: '2026-01', year: '2026' }}
        currency="€"
      />,
    );
    expect(screen.getByText(`Spending pace · ${expectedYm}`)).toBeTruthy();
  });

  it('shows projected month-end alongside 3-month average total in SpendingPaceWidget', () => {
    const txs = [
      {
        id: 't1',
        date: '2026-03-01',
        type: 'withdrawal' as const,
        amount: -600,
        category_id: null,
        primary_category: 'Housing',
        secondary_category: '',
        notes: '',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 't2',
        date: '2026-03-20',
        type: 'withdrawal' as const,
        amount: -400,
        category_id: null,
        primary_category: 'Food',
        secondary_category: '',
        notes: '',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 't3',
        date: '2026-04-01',
        type: 'withdrawal' as const,
        amount: -600,
        category_id: null,
        primary_category: 'Housing',
        secondary_category: '',
        notes: '',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    render(
      <SpendingPaceWidget
        transactions={txs}
        period={{ mode: 'month', yearMonth: '2026-04', year: '2026' }}
        currency="€"
      />,
    );

    const card = screen.getByTestId('widget-spending-pace');
    expect(card.textContent).toContain('Projected month-end');
    expect(card.textContent).toContain('vs');
    expect(card.textContent).toContain('€1,000');
    expect(card.textContent).toContain('avg');
  });
});
