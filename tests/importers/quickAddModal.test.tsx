// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QuickAddTransactionModal } from '../../src/components/forms/QuickAddTransactionModal';
import type { Category } from '../../src/types/models';

const CATEGORIES: Category[] = [
  {
    id: 'cat-exp-1',
    primary_name: 'Food',
    secondary_name: 'Groceries',
    type: 'expense',
    icon_key: 'utensils',
    color_hex: '#10b981',
    sort_order: 1,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-exp-2',
    primary_name: 'Transport',
    secondary_name: 'Fuel',
    type: 'expense',
    icon_key: 'car',
    color_hex: '#3b82f6',
    sort_order: 2,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-inc-1',
    primary_name: 'Salary',
    secondary_name: 'Paycheck',
    type: 'income',
    icon_key: 'wallet',
    color_hex: '#22c55e',
    sort_order: 3,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-inc-2',
    primary_name: 'Refund',
    secondary_name: 'Reimbursement',
    type: 'income',
    icon_key: 'rotate-ccw',
    color_hex: '#14b8a6',
    sort_order: 4,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
];

describe('QuickAddTransactionModal', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders without initialSplits without triggering Maximum update depth exceeded', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        onSubmit={() => {}}
      />,
    );

    expect(screen.getByText('Quick Add Transaction')).toBeTruthy();
    const maxDepthCalls = errorSpy.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes('Maximum update depth exceeded')),
    );
    expect(maxDepthCalls).toHaveLength(0);
  });

  it('re-initializes splitLines to match new txType categories when toggled while splitOpen', () => {
    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        onSubmit={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /split across categories/i }));

    const initialSelects = screen.getAllByRole('combobox') as HTMLSelectElement[];
    expect(initialSelects.length).toBeGreaterThanOrEqual(2);
    expect(initialSelects[0].value).toBe('cat-exp-1');
    expect(initialSelects[1].value).toBe('cat-exp-2');

    fireEvent.click(screen.getByRole('tab', { name: 'Income' }));

    const updatedSelects = screen.getAllByRole('combobox') as HTMLSelectElement[];
    expect(updatedSelects.length).toBeGreaterThanOrEqual(2);
    expect(updatedSelects[0].value).toBe('cat-inc-1');
    expect(updatedSelects[1].value).toBe('cat-inc-2');
  });

  it('evaluates smart + expressions (e.g. 1.7+2) and shows live preview', () => {
    const onSubmit = vi.fn();
    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        onSubmit={onSubmit}
      />,
    );

    const input = screen.getByTestId('tx-amount-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1.7+2' } });

    expect(screen.getByTestId('tx-amount-expr-preview').textContent).toContain('3.70');
    fireEvent.click(screen.getByTestId('tx-submit-btn'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].amount).toBe(-3.7);
  });

  it('splits expense amongst X people and appends split note suffix', () => {
    const onSubmit = vi.fn();
    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        onSubmit={onSubmit}
      />,
    );

    const input = screen.getByTestId('tx-amount-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '90' } });

    fireEvent.click(screen.getByTestId('tx-split-people-toggle'));
    fireEvent.click(screen.getByRole('button', { name: '3' }));

    expect(screen.getByTestId('tx-split-people-preview').textContent).toContain('30.00');
    fireEvent.click(screen.getByTestId('tx-submit-btn'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].amount).toBe(-30);
    expect(onSubmit.mock.calls[0][0].notes).toContain('(split 1/3 of €90.00)');
  });

  it('pre-fills duplicate mode with Today date and submits without id', () => {
    const onSubmit = vi.fn();
    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        mode="duplicate"
        initialTransaction={{
          id: 'tx-orig-1',
          date: '2026-01-15',
          type: 'withdrawal',
          amount: -45.5,
          category_id: 'cat-exp-1',
          primary_category: 'Food',
          secondary_category: 'Groceries',
          notes: 'Weekly shop',
          parent_tx_id: null,
          refund_of_tx_id: null,
          exclude_from_stats: 0,
          created_at_ms: 1000,
          updated_at_ms: 1000,
          deleted_at_ms: null,
        }}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText('Duplicate Transaction')).toBeTruthy();
    const dateInput = screen.getByTestId('tx-date-input') as HTMLInputElement;
    expect(dateInput.value).not.toBe('2026-01-15');

    fireEvent.click(screen.getByTestId('tx-submit-btn'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].id).toBeUndefined();
    expect(onSubmit.mock.calls[0][0].amount).toBe(-45.5);
  });

  it('preserves archived category_id, primary_category, and secondary_category when editing and submitting', () => {
    const onSubmit = vi.fn();
    const categoriesWithArchived: Category[] = [
      ...CATEGORIES,
      {
        id: 'cat-arch',
        primary_name: 'Legacy',
        secondary_name: 'OldSub',
        type: 'expense',
        icon_key: 'archive',
        color_hex: '#64748b',
        sort_order: 99,
        is_archived: 1,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={categoriesWithArchived}
        mode="edit"
        initialTransaction={{
          id: 'tx-arch-1',
          date: '2026-01-10',
          type: 'withdrawal',
          amount: -25,
          category_id: 'cat-arch',
          primary_category: 'Legacy',
          secondary_category: 'OldSub',
          notes: 'Archived category tx',
          parent_tx_id: null,
          refund_of_tx_id: null,
          exclude_from_stats: 0,
          created_at_ms: 1000,
          updated_at_ms: 1000,
          deleted_at_ms: null,
        }}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText('Edit Transaction')).toBeTruthy();
    fireEvent.click(screen.getByTestId('tx-submit-btn'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      id: 'tx-arch-1',
      category_id: 'cat-arch',
      primary_category: 'Legacy',
      secondary_category: 'OldSub',
      amount: -25,
    });
  });
});
