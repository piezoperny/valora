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
});
