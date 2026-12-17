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
    fireEvent.click(screen.getByTestId('tx-date-today-pill'));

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
    fireEvent.click(screen.getByTestId('tx-date-today-pill'));

    fireEvent.click(screen.getByTestId('tx-split-people-toggle'));
    fireEvent.click(screen.getByRole('button', { name: '3' }));

    expect(screen.getByTestId('tx-split-people-preview').textContent).toContain('30.00');
    fireEvent.click(screen.getByTestId('tx-submit-btn'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].amount).toBe(-30);
    expect(onSubmit.mock.calls[0][0].notes).toContain('(split 1/3 of €90.00)');
  });

  it('starts with no date preselected in duplicate mode and submits without id once a date is picked', () => {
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
    const dateBtn = screen.getByTestId('tx-date-input');
    expect(dateBtn.getAttribute('data-value')).toBe('');
    expect(dateBtn.textContent).toContain('Select a date');

    // Submitting without a date should block submit, shake, and open calendar
    fireEvent.click(screen.getByTestId('tx-submit-btn'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(dateBtn.getAttribute('data-error')).toBe('true');
    expect(dateBtn.getAttribute('data-shaking')).toBe('true');
    expect(screen.getByTestId('tx-date-popover')).toBeTruthy();

    // Selecting Today clears error and allows submitting
    fireEvent.click(screen.getByTestId('tx-date-today-pill'));
    expect(dateBtn.getAttribute('data-error')).toBe('false');
    expect(dateBtn.getAttribute('data-value')).not.toBe('');

    fireEvent.click(screen.getByTestId('tx-submit-btn'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].id).toBeUndefined();
    expect(onSubmit.mock.calls[0][0].amount).toBe(-45.5);
  });

  it('starts with no date preselected for new transactions, shakes & opens Monday-first calendar on empty submit, and formats selected date', () => {
    const onSubmit = vi.fn();
    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        onSubmit={onSubmit}
      />,
    );

    const dateBtn = screen.getByTestId('tx-date-input');
    expect(dateBtn.getAttribute('data-value')).toBe('');
    expect(dateBtn.textContent).toContain('Select a date');

    const amountInput = screen.getByTestId('tx-amount-input') as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '12.50' } });

    // Submit without date -> shakes, highlights coral, shows inline prompt, auto-opens popover
    fireEvent.click(screen.getByTestId('tx-submit-btn'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(dateBtn.getAttribute('data-error')).toBe('true');
    expect(dateBtn.getAttribute('data-shaking')).toBe('true');
    expect(screen.getByTestId('tx-date-error').textContent).toContain('Please select a date');

    const popover = screen.getByTestId('tx-date-popover');
    // Verify Monday-first weekday headers
    const headers = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
    for (const h of headers) {
      expect(popover.textContent).toContain(h);
    }

    // Use month/year jump to pick January, then select day 15
    fireEvent.click(screen.getByTestId('tx-date-month-year-btn'));
    expect(screen.getByTestId('tx-date-month-grid')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Jan' }));

    const currentYear = new Date().getFullYear();
    const targetIso = `${currentYear}-01-15`;
    fireEvent.click(screen.getByTestId(`tx-date-day-${targetIso}`));

    // Popover closes, error clears, readable date displayed
    expect(screen.queryByTestId('tx-date-popover')).toBeNull();
    expect(dateBtn.getAttribute('data-error')).toBe('false');
    expect(dateBtn.getAttribute('data-value')).toBe(targetIso);
    expect(dateBtn.textContent).toContain(`15 Jan ${currentYear}`);

    fireEvent.click(screen.getByTestId('tx-submit-btn'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].date).toBe(targetIso);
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
    const dateBtn = screen.getByTestId('tx-date-input');
    expect(dateBtn.getAttribute('data-value')).toBe('2026-01-10');
    expect(dateBtn.textContent).toContain('10 Jan 2026');

    fireEvent.click(screen.getByTestId('tx-submit-btn'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      id: 'tx-arch-1',
      date: '2026-01-10',
      category_id: 'cat-arch',
      primary_category: 'Legacy',
      secondary_category: 'OldSub',
      amount: -25,
    });
  });

  it('accepts parentheses and Unicode math operators in tx-amount-input', () => {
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
    fireEvent.change(input, { target: { value: '(10+5)÷2' } });
    fireEvent.click(screen.getByTestId('tx-date-today-pill'));

    expect(screen.getByTestId('tx-amount-expr-preview').textContent).toContain('7.50');
    fireEvent.click(screen.getByTestId('tx-submit-btn'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].amount).toBe(-7.5);
  });

  it('preserves unsaved edits when background reload passes a fresh initialSplits array', () => {
    const onSubmit = vi.fn();
    const initialTx = {
      id: 'tx-edit-bg',
      date: '2026-02-14',
      type: 'withdrawal' as const,
      amount: -40,
      category_id: 'cat-exp-1',
      primary_category: 'Food',
      secondary_category: 'Groceries',
      notes: 'Original note',
      parent_tx_id: null,
      refund_of_tx_id: null,
      exclude_from_stats: 0,
      created_at_ms: 1000,
      updated_at_ms: 1000,
      deleted_at_ms: null,
    };

    const { rerender } = render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        mode="edit"
        initialTransaction={initialTx}
        initialSplits={[]}
        onSubmit={onSubmit}
      />,
    );

    const amountInput = screen.getByTestId('tx-amount-input') as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '99.50' } });

    // Background sync re-renders with new initialSplits array reference
    rerender(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={[...CATEGORIES]}
        mode="edit"
        initialTransaction={initialTx}
        initialSplits={[]}
        onSubmit={onSubmit}
      />,
    );

    expect((screen.getByTestId('tx-amount-input') as HTMLInputElement).value).toBe('99.50');
  });

  it('auto-prefills category from Notes memory when untouched, respects manual category selection, and applies suggestion on click', () => {
    const onSubmit = vi.fn();
    const pastTransactions = [
      {
        id: 'past-1',
        date: '2026-05-01',
        type: 'withdrawal' as const,
        amount: -65,
        category_id: 'cat-exp-2',
        primary_category: 'Transport',
        secondary_category: 'Fuel',
        notes: 'Shell Station',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        transactions={pastTransactions}
        onSubmit={onSubmit}
      />,
    );

    const notesInput = screen.getByTestId('tx-notes-input') as HTMLInputElement;
    fireEvent.focus(notesInput);
    expect(screen.getByTestId('tx-notes-suggestions')).toBeTruthy();
    // Never displays monetary amount in note suggestions
    expect(screen.getByTestId('tx-notes-suggestions').textContent).not.toContain('65');

    // Typing "sh" auto-matches Transport · Fuel since user hasn't manually picked a category
    fireEvent.change(notesInput, { target: { value: 'sh' } });
    expect(screen.getByTestId('tx-notes-automatch-hint').textContent).toContain('Transport');

    // Now manually pick Food -> subsequent typing in Notes must NOT override Food
    fireEvent.click(screen.getByRole('button', { name: 'Food' }));
    fireEvent.change(notesInput, { target: { value: 'Shell Station' } });
    expect(screen.queryByTestId('tx-notes-automatch-hint')).toBeNull();

    // Explicitly clicking the suggestion applies Transport · Fuel
    fireEvent.mouseDown(screen.getByTestId('tx-note-suggestion-0'));
    expect(screen.getByTestId('tx-notes-automatch-hint').textContent).toContain('Transport');

    fireEvent.change(screen.getByTestId('tx-amount-input'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('tx-date-today-pill'));
    fireEvent.click(screen.getByTestId('tx-submit-btn'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].primary_category).toBe('Transport');
    expect(onSubmit.mock.calls[0][0].secondary_category).toBe('Fuel');
    expect(onSubmit.mock.calls[0][0].notes).toBe('Shell Station');
  });

  it('pre-fills form from 1-tap pinned template, respects privacyMask, and supports inline Pin + Manage delete', () => {
    const onSubmit = vi.fn();
    const onSaveSetting = vi.fn();
    const templatesJson = JSON.stringify([
      {
        id: 'tpl-fuel',
        label: 'Full Tank',
        type: 'withdrawal',
        amount: 60,
        category_id: 'cat-exp-2',
        primary_category: 'Transport',
        secondary_category: 'Fuel',
        notes: 'Shell Station',
      },
    ]);

    render(
      <QuickAddTransactionModal
        open={true}
        onClose={() => {}}
        categories={CATEGORIES}
        privacyMask={true}
        settings={{ quick_add_templates_json: templatesJson }}
        onSaveSetting={onSaveSetting}
        onSubmit={onSubmit}
      />,
    );

    const strip = screen.getByTestId('quick-add-templates-strip');
    expect(strip.textContent).toContain('Full Tank');
    // Amount must be masked when privacyMask is true
    expect(strip.textContent).not.toContain('60.00');

    // Tapping template pre-fills Amount, Notes, Category, and defaults Date to today
    fireEvent.click(screen.getByTestId('quick-add-template-btn-tpl-fuel'));
    expect((screen.getByTestId('tx-amount-input') as HTMLInputElement).value).toBe('60');
    expect((screen.getByTestId('tx-notes-input') as HTMLInputElement).value).toBe('Shell Station');
    expect(screen.getByTestId('tx-date-input').getAttribute('data-value')).not.toBe('');

    // Inline Pin as template saves a second preset
    fireEvent.click(screen.getByTestId('tx-pin-template-toggle'));
    fireEvent.change(screen.getByTestId('tx-pin-label-input'), {
      target: { value: 'Quick Fuel' },
    });
    fireEvent.click(screen.getByTestId('tx-pin-template-save'));
    expect(onSaveSetting).toHaveBeenCalledWith(
      'quick_add_templates_json',
      expect.stringContaining('Quick Fuel'),
    );
    expect(screen.getByTestId('tx-pin-template-saved')).toBeTruthy();

    // Manage toggle allows deleting a template
    fireEvent.click(screen.getByTestId('quick-add-templates-manage-toggle'));
    fireEvent.click(screen.getByLabelText('Delete Full Tank template'));
    expect(screen.queryByTestId('quick-add-template-btn-tpl-fuel')).toBeNull();
  });
});
