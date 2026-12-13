import { describe, expect, it } from 'vitest';
import {
  getMonthlyCashflowMap,
  getRefundsForTransaction,
  normalizeLedger,
  pairSplitTransactions,
} from '../../src/domain/ledger';
import type { Transaction } from '../../src/types/models';

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary = 'food',
  secondary = 'groceries',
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

describe('ledger.ts — Splits, Refund Linking & Exclusions', () => {
  it('never double-counts split_parent rows and pairs parents with children', () => {
    const txs: Transaction[] = [
      makeTx('p1', '2026-03-10', -150, 'shopping', '', { type: 'split_parent' }),
      makeTx('c1', '2026-03-10', -100, 'food', 'groceries', { parent_tx_id: 'p1' }),
      makeTx('c2', '2026-03-10', -50, 'home', 'supplies', { parent_tx_id: 'p1' }),
      makeTx('p2', '2026-03-11', -80, 'shopping', '', { type: 'split_parent' }),
      makeTx('c3', '2026-03-11', -60, 'food', 'groceries', { parent_tx_id: 'p2' }),
    ];

    const ledger = normalizeLedger(txs);
    expect(ledger.leafEntries).toHaveLength(3);
    expect(ledger.monthlyTotals.get('2026-03')).toEqual({
      income: 0,
      expenses: 210,
    });

    const groups = pairSplitTransactions(txs);
    expect(groups).toHaveLength(2);
    expect(groups[0].isBalanced).toBe(true);
    expect(groups[0].children).toHaveLength(2);
    expect(groups[1].isBalanced).toBe(false);
    expect(groups[1].remainder).toBe(-20);
  });

  it('links refund deposits to original expense, floors at 0, and excludes refund from gross income', () => {
    const txs: Transaction[] = [
      makeTx('salary', '2026-04-01', 3000, 'income', 'salary'),
      makeTx('e1', '2026-04-05', -200, 'shopping', 'clothes'),
      makeTx('r1', '2026-04-12', 80, 'shopping', 'clothes', { refund_of_tx_id: 'e1' }),
      makeTx('r2', '2026-04-15', 50, 'shopping', 'clothes', { refund_of_tx_id: 'e1' }),
      // Over-refunded expense: -40 with +60 refund -> net expense floored at 0
      makeTx('e2', '2026-04-18', -40, 'food', 'dining'),
      makeTx('r3', '2026-04-19', 60, 'food', 'dining', { refund_of_tx_id: 'e2' }),
      // Deleted and excluded refunds must be ignored
      makeTx('r_del', '2026-04-20', 50, 'shopping', 'clothes', {
        refund_of_tx_id: 'e1',
        deleted_at_ms: 999,
      }),
      makeTx('r_excl', '2026-04-21', 50, 'shopping', 'clothes', {
        refund_of_tx_id: 'e1',
        exclude_from_stats: 1,
      }),
    ];

    const ledger = normalizeLedger(txs);
    expect(ledger.monthlyTotals.get('2026-04')).toEqual({
      income: 3000,
      expenses: 70, // 200 - (80 + 50) = 70, plus max(0, 40 - 60) = 0
    });

    const e1Entry = ledger.leafEntries.find((e) => e.tx.id === 'e1')!;
    expect(e1Entry.grossAmount).toBe(200);
    expect(e1Entry.refundedAmount).toBe(130);
    expect(e1Entry.netAmount).toBe(70);

    // Default excludes exclude_from_stats === 1 to match normalizeLedger
    const refundsForE1 = getRefundsForTransaction(txs, 'e1');
    expect(refundsForE1.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(getRefundsForTransaction(txs, 'e1', true).map((r) => r.id)).toEqual([
      'r1',
      'r2',
      'r_excl',
    ]);
  });

  it('excludes exclude_from_stats === 1 rows from cashflow totals', () => {
    const txs: Transaction[] = [
      makeTx('t1', '2026-05-01', 2000, 'income', 'salary'),
      makeTx('t2', '2026-05-02', -500, 'bills', 'rent'),
      makeTx('t3', '2026-05-03', 10000, 'transfer', 'internal', { exclude_from_stats: 1 }),
      makeTx('t4', '2026-05-04', -10000, 'transfer', 'internal', { exclude_from_stats: 1 }),
    ];

    const map = getMonthlyCashflowMap(txs);
    expect(map.get('2026-05')).toEqual({ income: 2000, expenses: 500 });
  });

  it('propagates split_parent soft-delete and exclude_from_stats to child rows', () => {
    const txs: Transaction[] = [
      // Soft-deleted split_parent with non-deleted children
      makeTx('p_del', '2026-06-01', -150, 'shopping', '', {
        type: 'split_parent',
        deleted_at_ms: 9999,
      }),
      makeTx('c_del_1', '2026-06-01', -100, 'food', 'groceries', {
        parent_tx_id: 'p_del',
      }),
      makeTx('c_del_2', '2026-06-01', -50, 'home', 'supplies', {
        parent_tx_id: 'p_del',
      }),
      // Excluded split_parent with non-excluded child
      makeTx('p_excl', '2026-06-02', -200, 'shopping', '', {
        type: 'split_parent',
        exclude_from_stats: 1,
      }),
      makeTx('c_excl_1', '2026-06-02', -200, 'food', 'dining', {
        parent_tx_id: 'p_excl',
      }),
      // Active normal expense
      makeTx('e_ok', '2026-06-03', -40, 'food', 'groceries'),
    ];

    const ledger = normalizeLedger(txs);
    expect(ledger.leafEntries.map((e) => e.tx.id)).toEqual(['e_ok']);
    expect(ledger.monthlyTotals.get('2026-06')).toEqual({
      income: 0,
      expenses: 40,
    });
  });

  it('guards NaN/Infinity amounts, skips suppressed-parent refunds, allocates split_parent refunds pro-rata, and preserves orphaned refunds as deposits', () => {
    const txs: Transaction[] = [
      // Non-finite amounts must be ignored safely
      makeTx('nan_exp', '2026-07-01', Number.NaN, 'food', 'groceries', { type: 'withdrawal' }),
      makeTx('inf_inc', '2026-07-01', Number.POSITIVE_INFINITY, 'income', 'salary', { type: 'deposit' }),
      // Active split_parent (-200) with 2 children (-150, -50) + refund of 40 pointing to split_parent
      // -> pro-rata refund: -30 on c1 (net 120), -10 on c2 (net 40)
      makeTx('sp1', '2026-07-02', -200, 'shopping', '', { type: 'split_parent' }),
      makeTx('sp1_c1', '2026-07-02', -150, 'food', 'groceries', { parent_tx_id: 'sp1' }),
      makeTx('sp1_c2', '2026-07-02', -50, 'home', 'supplies', { parent_tx_id: 'sp1' }),
      makeTx('sp1_ref', '2026-07-05', 40, 'shopping', '', { refund_of_tx_id: 'sp1' }),
      // Active expense (-100) with a refund child inside a suppressed (deleted) split_parent -> refund ignored
      makeTx('e_active', '2026-07-06', -100, 'food', 'dining'),
      makeTx('sp_del', '2026-07-07', 50, 'food', '', { type: 'split_parent', deleted_at_ms: 999 }),
      makeTx('sp_del_ref', '2026-07-07', 50, 'food', 'dining', {
        parent_tx_id: 'sp_del',
        refund_of_tx_id: 'e_active',
      }),
      // Orphaned refund pointing to soft-deleted expense -> preserved as unlinked deposit (+75 income)
      makeTx('e_deleted', '2026-07-08', -75, 'travel', 'flights', { deleted_at_ms: 1234 }),
      makeTx('r_orphan', '2026-07-10', 75, 'travel', 'flights', { refund_of_tx_id: 'e_deleted' }),
    ];

    const ledger = normalizeLedger(txs);
    const c1 = ledger.leafEntries.find((e) => e.tx.id === 'sp1_c1')!;
    const c2 = ledger.leafEntries.find((e) => e.tx.id === 'sp1_c2')!;
    const eActive = ledger.leafEntries.find((e) => e.tx.id === 'e_active')!;
    const orphan = ledger.leafEntries.find((e) => e.tx.id === 'r_orphan')!;

    expect(c1.refundedAmount).toBeCloseTo(30, 6);
    expect(c1.netAmount).toBeCloseTo(120, 6);
    expect(c2.refundedAmount).toBeCloseTo(10, 6);
    expect(c2.netAmount).toBeCloseTo(40, 6);
    // Refund under deleted split_parent did not reduce e_active
    expect(eActive.refundedAmount).toBe(0);
    expect(eActive.netAmount).toBe(100);
    // Orphaned refund falls through as unlinked income
    expect(orphan.kind).toBe('income');
    expect(orphan.netAmount).toBe(75);

    const july = ledger.monthlyTotals.get('2026-07')!;
    expect(july.income).toBeCloseTo(75, 6);
    expect(july.expenses).toBeCloseTo(120 + 40 + 100, 6);
  });

  it('processes 10,000 transactions in < 10ms (performance benchmark)', () => {
    const txs: Transaction[] = [];
    for (let i = 0; i < 10_000; i++) {
      const month = String((i % 12) + 1).padStart(2, '0');
      const day = String((i % 28) + 1).padStart(2, '0');
      const isSplitParent = i % 50 === 0;
      const isChild = !isSplitParent && i % 50 === 1;
      const isRefund = !isSplitParent && !isChild && i % 25 === 0;
      txs.push(
        makeTx(
          `tx_${i}`,
          `2026-${month}-${day}`,
          isRefund ? 20 : i % 5 === 0 ? 1000 : -45,
          isRefund ? 'shopping' : 'food',
          'groceries',
          {
            type: isSplitParent
              ? 'split_parent'
              : isRefund || i % 5 === 0
                ? 'deposit'
                : 'withdrawal',
            parent_tx_id: isChild ? `tx_${i - 1}` : null,
            refund_of_tx_id: isRefund ? `tx_${i - 2}` : null,
            exclude_from_stats: i % 100 === 0 ? 1 : 0,
          },
        ),
      );
    }

    // Warmup JIT
    for (let w = 0; w < 3; w++) {
      normalizeLedger(txs);
    }

    const timings: number[] = [];
    let result = normalizeLedger(txs);
    for (let r = 0; r < 3; r++) {
      const start = performance.now();
      result = normalizeLedger(txs);
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    const medianMs = timings[1];

    expect(result.leafEntries.length).toBeGreaterThan(8000);
    expect(medianMs).toBeLessThan(10);
  });
});
