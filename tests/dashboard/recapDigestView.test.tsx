// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InsightsScreen } from '../../src/screens/InsightsScreen';
import type { Category, Transaction } from '../../src/types/models';

afterEach(() => {
  cleanup();
});

const CATEGORIES: Category[] = [
  {
    id: 'c-food',
    primary_name: 'Food',
    secondary_name: 'Groceries',
    type: 'expense',
    icon_key: 'shopping-cart',
    color_hex: '#2D7A59',
    sort_order: 1,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'c-travel',
    primary_name: 'Vacation',
    secondary_name: 'Flights',
    type: 'expense',
    icon_key: 'plane',
    color_hex: '#FFD54F',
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

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary: string,
  secondary = '',
): Transaction {
  return {
    id,
    date,
    type: amount >= 0 ? 'deposit' : 'withdrawal',
    amount,
    category_id: null,
    primary_category: primary,
    secondary_category: secondary,
    notes: '',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('InsightsScreen Recap Digest view', () => {
  it('opens Recap Digest by default, shows Month/Year toggle, highlights category spike, and honors privacyMask', () => {
    const txs: Transaction[] = [
      makeTx('t1', '2026-01-05', 3000, 'Income', 'Salary'),
      makeTx('t2', '2026-01-10', -400, 'Food', 'Groceries'),
      makeTx('t3', '2026-02-05', 3000, 'Income', 'Salary'),
      makeTx('t4', '2026-02-10', -410, 'Food', 'Groceries'),
      makeTx('t5', '2026-03-05', 3000, 'Income', 'Salary'),
      makeTx('t6', '2026-03-10', -400, 'Food', 'Groceries'),
      makeTx('t7', '2026-03-15', -800, 'Vacation', 'Flights'),
    ];

    const { rerender } = render(
      <InsightsScreen
        transactions={txs}
        categories={CATEGORIES}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
        privacyMask={false}
      />,
    );

    // Default tab is Recap Digest showing latest month with transactions (Mar 2026)
    expect(screen.getByTestId('insights-recap-view')).toBeTruthy();
    expect(screen.getByTestId('recap-period-label').textContent).toBe('Mar 2026');

    // Vacation spike (+€800 vs €0 avg) appears in Notable category shifts
    expect(screen.getByTestId('recap-anomaly-Vacation')).toBeTruthy();

    // Switch to Year mode -> shows 2026
    fireEvent.click(screen.getByRole('tab', { name: 'Year' }));
    expect(screen.getByTestId('recap-period-label').textContent).toBe('2026');

    // Enabling privacyMask masks monetary figures and percentages
    rerender(
      <InsightsScreen
        transactions={txs}
        categories={CATEGORIES}
        monthlySnapshots={[]}
        settings={{ currency_symbol: '€' }}
        privacyMask={true}
      />,
    );
    expect(screen.getByTestId('recap-card-savings').textContent).not.toContain('9,000');
    expect(screen.getByTestId('recap-card-top-categories').textContent).toContain('••%');
  });
});
