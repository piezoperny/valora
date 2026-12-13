import { describe, expect, it } from 'vitest';
import { buildPivotTable } from '../../src/domain/pivot';
import type { Transaction } from '../../src/types/models';

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary: string,
  secondary = '',
  overrides: Partial<Transaction> = {},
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
    ...overrides,
  };
}

describe('pivot.ts — Configurable Pivot Table', () => {
  const txs: Transaction[] = [
    makeTx('1', '2026-01-10', -100, 'Food', 'Groceries'),
    makeTx('2', '2026-02-10', -150, 'Food', 'Groceries'),
    makeTx('3', '2026-02-12', -50, 'Food', 'Coffee'),
    makeTx('4', '2026-04-05', -300, 'Bills', 'Rent'),
    makeTx('4_ref', '2026-04-08', 100, 'Bills', 'Rent', { refund_of_tx_id: '4' }),
    makeTx('5', '2026-01-25', 2000, 'Income', 'Salary'),
    makeTx('6', '2026-02-25', -999, 'Food', 'Groceries', { exclude_from_stats: 1 }),
  ];

  it('builds primary x quarter pivot with period-over-period % delta', () => {
    const res = buildPivotTable(txs, {
      rows: 'primary',
      columns: 'quarter',
      metric: 'expense',
      includePeriodDelta: true,
    });

    expect(res.columns).toEqual(['2026-Q1', '2026-Q2']);
    expect(res.rows.map((r) => r.primaryCategory)).toEqual(['Food', 'Bills']);

    const food = res.rows[0];
    expect(food.cells['2026-Q1']).toBe(300); // 100 + 150 + 50
    expect(food.cells['2026-Q2']).toBe(0);
    expect(food.periodDeltaPct['2026-Q1']).toBeNull();
    expect(food.periodDeltaPct['2026-Q2']).toBe(-100);

    const bills = res.rows[1];
    expect(bills.cells['2026-Q2']).toBe(200); // 300 - 100 refund
    expect(res.grandTotal).toBe(500);
  });

  it('builds primary_secondary x month pivot with category & dateRange filters', () => {
    const res = buildPivotTable(txs, {
      rows: 'primary_secondary',
      columns: 'month',
      metric: 'expense',
      categories: ['Food'],
      dateRange: { from: '2026-01-01', to: '2026-02-28' },
      includePeriodDelta: true,
    });

    expect(res.columns).toEqual(['2026-01', '2026-02']);
    expect(res.rows).toHaveLength(2);
    const groceries = res.rows.find((r) => r.secondaryCategory === 'Groceries')!;
    expect(groceries.cells['2026-01']).toBe(100);
    expect(groceries.cells['2026-02']).toBe(150);
    expect(groceries.periodDeltaPct['2026-02']).toBeCloseTo(50, 5);
  });

  it('supports net metric (income - expenses)', () => {
    const res = buildPivotTable(txs, {
      rows: 'primary',
      columns: 'year',
      metric: 'net',
    });

    expect(res.columns).toEqual(['2026']);
    expect(res.grandTotal).toBe(1500); // 2000 income - 500 net expenses
  });

  it('returns null periodDeltaPct across non-consecutive calendar gaps and computes deltas across year boundaries', () => {
    const gappedTxs: Transaction[] = [
      makeTx('g1', '2025-12-10', -100, 'Food'),
      makeTx('g2', '2026-01-10', -150, 'Food'), // consecutive after 2025-12 -> +50%
      makeTx('g3', '2026-06-10', -300, 'Food'), // gap from 2026-01 -> null (NOT +100% MoM)
    ];

    const monthly = buildPivotTable(gappedTxs, {
      rows: 'primary',
      columns: 'month',
      metric: 'expense',
      includePeriodDelta: true,
    });
    expect(monthly.columns).toEqual(['2025-12', '2026-01', '2026-06']);
    expect(monthly.rows[0].periodDeltaPct['2025-12']).toBeNull();
    expect(monthly.rows[0].periodDeltaPct['2026-01']).toBeCloseTo(50, 5);
    expect(monthly.rows[0].periodDeltaPct['2026-06']).toBeNull();

    const quarterly = buildPivotTable(
      [
        makeTx('q1', '2025-11-10', -100, 'Food'), // 2025-Q4
        makeTx('q2', '2026-02-10', -120, 'Food'), // 2026-Q1 (consecutive -> +20%)
        makeTx('q3', '2026-08-10', -240, 'Food'), // 2026-Q3 (gap from Q1 -> null)
      ],
      {
        rows: 'primary',
        columns: 'quarter',
        metric: 'expense',
        includePeriodDelta: true,
      },
    );
    expect(quarterly.columns).toEqual(['2025-Q4', '2026-Q1', '2026-Q3']);
    expect(quarterly.rows[0].periodDeltaPct['2026-Q1']).toBeCloseTo(20, 5);
    expect(quarterly.rows[0].periodDeltaPct['2026-Q3']).toBeNull();

    // Out-of-range month 13 clamps cleanly to Q4
    const clamped = buildPivotTable(
      [makeTx('bad_m', '2026-13-05', -50, 'Food')],
      { rows: 'primary', columns: 'quarter', metric: 'expense' },
    );
    expect(clamped.columns).toEqual(['2026-Q4']);
  });
});
