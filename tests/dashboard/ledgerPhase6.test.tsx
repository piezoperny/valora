// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ToastHost, type ToastItem } from '../../src/components/ui/ToastHost';
import { QuickAddTransactionModal } from '../../src/components/forms/QuickAddTransactionModal';
import { LedgerScreen } from '../../src/screens/LedgerScreen';
import type { Category, Transaction } from '../../src/types/models';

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
    id: 'cat-transport',
    primary_name: 'Transport',
    secondary_name: 'Transit',
    type: 'expense',
    icon_key: 'car',
    color_hex: '#6089A8',
    sort_order: 2,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-salary',
    primary_name: 'Salary',
    secondary_name: 'Paycheck',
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
    id: 'tx-1',
    date: '2026-04-12',
    type: 'withdrawal',
    amount: -42.5,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'Mercadona',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'tx-2',
    date: '2026-04-10',
    type: 'withdrawal',
    amount: -15.0,
    category_id: 'cat-transport',
    primary_category: 'Transport',
    secondary_category: 'Transit',
    notes: 'Metro card',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 900,
    updated_at_ms: 900,
    deleted_at_ms: null,
  },
  {
    id: 'tx-trashed',
    date: '2026-04-08',
    type: 'withdrawal',
    amount: -9.99,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'Old snack',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 800,
    updated_at_ms: 800,
    deleted_at_ms: 1200,
  },
];

describe('Phase 6 — ToastHost, QuickAdd Save & Another, and Ledger Ergonomics', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ToastHost renders Undo action, invokes callback, and dismisses', async () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    const onDismiss = vi.fn();
    const toast: ToastItem = {
      id: 't-1',
      message: 'Moved to Trash',
      tone: 'danger',
      actionLabel: 'Undo',
      onAction,
    };

    render(<ToastHost toast={toast} onDismiss={onDismiss} />);
    expect(screen.getByTestId('toast-message').textContent).toBe('Moved to Trash');

    fireEvent.click(screen.getByTestId('toast-action-btn'));
    await waitFor(() => {
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(onDismiss).toHaveBeenCalledWith('t-1');
    });
  });

  it('ToastHost auto-dismisses after durationMs', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(
      <ToastHost
        toast={{ id: 't-2', message: 'Expense saved', durationMs: 2500 }}
        onDismiss={onDismiss}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(2400);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onDismiss).toHaveBeenCalledWith('t-2');
  });

  it('QuickAddTransactionModal Save & another submits without closing and resets amount & notes while keeping date', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <QuickAddTransactionModal
        open
        onClose={onClose}
        categories={CATEGORIES}
        transactions={TRANSACTIONS}
        onSubmit={onSubmit}
      />,
    );

    // Pick Today date pill, enter amount & note
    fireEvent.click(screen.getByTestId('tx-date-today-pill'));
    const amountInput = screen.getByTestId('tx-amount-input') as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '18.50' } });
    const notesInput = screen.getByTestId('tx-notes-input') as HTMLInputElement;
    fireEvent.change(notesInput, { target: { value: 'Coffee beans' } });

    fireEvent.click(screen.getByTestId('tx-save-another-btn'));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(onSubmit.mock.calls[0][0].amount).toBe(-18.5);
    expect(onSubmit.mock.calls[0][0].notes).toBe('Coffee beans');

    // Amount and notes cleared, ready-for-next status visible
    expect(amountInput.value).toBe('');
    expect(notesInput.value).toBe('');
    expect(screen.getByTestId('tx-saved-another-status').textContent).toContain(
      'Saved · ready for next',
    );
  });

  it('LedgerScreen renders removable active filter pills and empty-state Reset filters button', () => {
    render(
      <LedgerScreen
        transactions={TRANSACTIONS}
        categories={CATEGORIES}
        onAddTransaction={vi.fn()}
        onEditTransaction={vi.fn()}
        onDeleteTransaction={vi.fn()}
      />,
    );

    const searchInput = screen.getByPlaceholderText(
      /search notes, categories/i,
    ) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'nonexistent-query' } });

    expect(screen.getByTestId('ledger-active-filter-bar')).toBeTruthy();
    expect(screen.getByText('No matching transactions')).toBeTruthy();

    fireEvent.click(screen.getByTestId('ledger-empty-reset-filters'));
    expect(searchInput.value).toBe('');
    expect(screen.queryByTestId('ledger-active-filter-bar')).toBeNull();
    expect(screen.getByText('Mercadona')).toBeTruthy();
  });

  it('LedgerScreen mobile actions expose 1-tap Duplicate & Edit inline and Pin/Delete in overflow menu', () => {
    const onEdit = vi.fn();
    const onDuplicate = vi.fn();
    const onDelete = vi.fn();
    const onSaveSetting = vi.fn();
    const onNotify = vi.fn();

    render(
      <LedgerScreen
        transactions={TRANSACTIONS}
        categories={CATEGORIES}
        onAddTransaction={vi.fn()}
        onEditTransaction={onEdit}
        onDuplicateTransaction={onDuplicate}
        onDeleteTransaction={onDelete}
        onSaveSetting={onSaveSetting}
        onNotify={onNotify}
      />,
    );

    fireEvent.click(screen.getByTestId('ledger-row-more-tx-1'));
    const menu = screen.getByTestId('ledger-row-menu-tx-1');
    expect(menu).toBeTruthy();

    fireEvent.click(screen.getByTestId('ledger-row-duplicate-mobile-tx-1'));
    expect(onDuplicate).toHaveBeenCalledWith(TRANSACTIONS[0]);

    fireEvent.click(screen.getByTestId('ledger-row-more-tx-1'));
    fireEvent.click(screen.getByTestId('ledger-row-edit-mobile-tx-1'));
    expect(onEdit).toHaveBeenCalledWith(TRANSACTIONS[0]);

    fireEvent.click(screen.getByTestId('ledger-row-more-tx-1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin as template' }));
    expect(onSaveSetting).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith('Pinned as template');

    fireEvent.click(screen.getByTestId('ledger-row-more-tx-1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith('tx-1');
  });

  it('LedgerScreen inline category popover updates a single transaction category without opening edit modal', async () => {
    const onEdit = vi.fn();
    const onBulkUpdateCategory = vi.fn().mockResolvedValue(undefined);

    render(
      <LedgerScreen
        transactions={TRANSACTIONS}
        categories={CATEGORIES}
        onAddTransaction={vi.fn()}
        onEditTransaction={onEdit}
        onDeleteTransaction={vi.fn()}
        onBulkUpdateCategory={onBulkUpdateCategory}
      />,
    );

    fireEvent.click(screen.getByTestId('ledger-inline-cat-trigger-tx-1'));
    expect(screen.getByTestId('ledger-inline-cat-popover-tx-1')).toBeTruthy();
    expect(onEdit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('option', { name: /Transport/i }));
    await waitFor(() => {
      expect(onBulkUpdateCategory).toHaveBeenCalledWith(['tx-1'], {
        category_id: 'cat-transport',
        primary_category: 'Transport',
        secondary_category: 'Transit',
      });
    });
  });
});
