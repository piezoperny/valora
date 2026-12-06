// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LedgerScreen } from '../../src/screens/LedgerScreen';
import { LatestTransactionsWidget } from '../../src/components/dashboard/LatestTransactionsWidget';
import { CategoriesWatchlistWidget } from '../../src/components/dashboard/CategoriesWatchlistWidget';
import type { Category, CategoryBudget, Transaction } from '../../src/types/models';

afterEach(() => {
  cleanup();
});

function makeTx(i: number, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: `tx-${i}`,
    date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
    amount: -10,
    type: 'withdrawal',
    category_id: 'cat-1',
    primary_category: 'Groceries',
    secondary_category: 'Food',
    notes: `Note ${i}`,
    exclude_from_stats: 0,
    parent_tx_id: null,
    refund_of_tx_id: null,
    created_at_ms: 1000 + i,
    updated_at_ms: 1000 + i,
    deleted_at_ms: null,
    ...overrides,
  };
}

describe('LedgerScreen M3a progressive pagination & saved views', () => {
  it('slices to 100 rows, keeps KPIs invariant, and expands via Load 100 more / Show all', () => {
    const txs: Transaction[] = [
      makeTx(0, { type: 'deposit', amount: 5000, primary_category: 'Salary' }),
      ...Array.from({ length: 124 }, (_, idx) => makeTx(idx + 1)),
    ];

    render(
      <LedgerScreen
        transactions={txs}
        categories={[]}
        currency="€"
        onAddTransaction={() => {}}
        onEditTransaction={() => {}}
        onDeleteTransaction={() => {}}
      />,
    );

    expect(screen.getByText('Showing 100 of 125 transactions')).toBeTruthy();
    expect(screen.getByText('Load 100 more')).toBeTruthy();
    expect(screen.getByText('Show all (25 left)')).toBeTruthy();
    // Income KPI aggregates all 125 transactions
    expect(screen.getByText('€5,000')).toBeTruthy();

    fireEvent.click(screen.getByText('Load 100 more'));
    expect(screen.getByText('125 transactions')).toBeTruthy();
    expect(screen.queryByText('Load 100 more')).toBeNull();
  }, 15_000);

  it('persists saved views via onSaveSetting("ledger_saved_views_json", ...)', () => {
    const onSaveSetting = vi.fn();
    render(
      <LedgerScreen
        transactions={[makeTx(1)]}
        categories={[]}
        settings={{ ledger_saved_views_json: '[]' }}
        onSaveSetting={onSaveSetting}
        onAddTransaction={() => {}}
        onEditTransaction={() => {}}
        onDeleteTransaction={() => {}}
      />,
    );

    fireEvent.click(screen.getByText('Views (0)'));
    const input = screen.getByPlaceholderText('Save current filter…');
    fireEvent.change(input, { target: { value: 'My View' } });
    fireEvent.click(screen.getByText('Save'));

    expect(onSaveSetting).toHaveBeenCalledWith(
      'ledger_saved_views_json',
      expect.stringContaining('"name":"My View"'),
    );
  });
});

describe('LatestTransactionsWidget M3a', () => {
  it('renders up to 50 transactions inside latest-transactions-scroll container', () => {
    const txs = Array.from({ length: 65 }, (_, i) => makeTx(i + 1));
    render(
      <LatestTransactionsWidget
        transactions={txs}
        period={{ mode: 'all', yearMonth: '2026-12', year: '2026' }}
      />,
    );

    const scrollEl = screen.getByTestId('latest-transactions-scroll');
    expect(scrollEl.children.length).toBe(50);
  });
});

describe('CategoriesWatchlistWidget M3a', () => {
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
  ];
  const budgets: CategoryBudget[] = [
    {
      id: 'cb-1',
      primary_category: 'Groceries',
      monthly_budget: 500,
      is_watchlisted: 1,
      sort_order: 1,
      updated_at_ms: 1000,
      deleted_at_ms: null,
    },
    {
      id: 'cb-2',
      primary_category: 'Travel',
      monthly_budget: 300,
      is_watchlisted: 1,
      sort_order: 2,
      updated_at_ms: 1000,
      deleted_at_ms: null,
    },
  ];

  it('toggles 6M/12M, reorders watchlist items, and preserves sort_order on budget edit', () => {
    const onSaveSetting = vi.fn();
    const onReorder = vi.fn();
    const onUpsert = vi.fn();

    render(
      <CategoriesWatchlistWidget
        transactions={[]}
        categories={categories}
        categoryBudgets={budgets}
        period={{ mode: 'month', yearMonth: '2026-12', year: '2026' }}
        settings={{ watchlist_trailing_months: '6' }}
        onSaveSetting={onSaveSetting}
        onReorderCategoryBudgets={onReorder}
        onUpsertCategoryBudget={onUpsert}
      />,
    );

    fireEvent.click(screen.getByText('12M'));
    expect(onSaveSetting).toHaveBeenCalledWith('watchlist_trailing_months', '12');

    fireEvent.click(screen.getByLabelText('Move Groceries down'));
    expect(onReorder).toHaveBeenCalledWith(['cb-2', 'cb-1']);

    fireEvent.click(screen.getByLabelText('Edit Travel budget'));
    fireEvent.click(screen.getByText('Save'));
    expect(onUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        primary_category: 'Travel',
        sort_order: 2,
      }),
    );
  });

  it('renders Day Group Headers, supports Duplicate, and Windows-style Ctrl/Shift selection + Esc', () => {
    const txs = [
      makeTx(1, { date: '2026-12-06', amount: -12.5, notes: 'Coffee' }),
      makeTx(2, { date: '2026-12-06', amount: -25.0, notes: 'Lunch' }),
      makeTx(3, { date: '2026-12-05', amount: -60.0, notes: 'Supermarket' }),
    ];
    const onDuplicateTransaction = vi.fn();
    const onEditTransaction = vi.fn();

    render(
      <LedgerScreen
        transactions={txs}
        categories={[]}
        onAddTransaction={vi.fn()}
        onEditTransaction={onEditTransaction}
        onDuplicateTransaction={onDuplicateTransaction}
        onDeleteTransaction={vi.fn()}
      />,
    );

    // Day group headers rendered
    expect(screen.getByTestId('ledger-day-header-2026-12-06')).toBeTruthy();
    expect(screen.getByTestId('ledger-day-header-2026-12-05')).toBeTruthy();

    // Duplicate button triggers onDuplicateTransaction (tx-2 is first due to higher created_at_ms)
    const dupButtons = screen.getAllByRole('button', { name: /duplicate transaction/i });
    fireEvent.click(dupButtons[0]);
    expect(onDuplicateTransaction).toHaveBeenCalledTimes(1);
    expect(onDuplicateTransaction.mock.calls[0][0].id).toBe('tx-2');

    // Ctrl+click selects first row without opening Edit
    const lunchRow = screen.getByText('Lunch').closest('div[class*="px-4 py-3"]')!;
    const supermarketRow = screen.getByText('Supermarket').closest('div[class*="px-4 py-3"]')!;
    fireEvent.click(lunchRow, { ctrlKey: true });
    expect(onEditTransaction).not.toHaveBeenCalled();

    // Shift+click on row 3 selects range (all 3 items)
    fireEvent.click(supermarketRow, { shiftKey: true });
    expect(screen.getByText('3 selected')).toBeTruthy();

    // Escape clears selection
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('3 selected')).toBeNull();
  });
});
