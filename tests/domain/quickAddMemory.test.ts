import { describe, expect, it } from 'vitest';
import {
  buildQuickAddMemory,
  cleanNoteForMemory,
  createTemplateInputFromTransaction,
  deleteQuickAddTemplate,
  findAutoMatchMemory,
  parseQuickAddTemplates,
  rankQuickAddSuggestions,
  reorderQuickAddTemplate,
  serializeQuickAddTemplates,
  upsertQuickAddTemplate,
} from '../../src/domain/quickAddMemory';
import type { Category, Transaction } from '../../src/types/models';

function makeTx(overrides: Partial<Transaction> & { id: string }): Transaction {
  return {
    date: '2026-05-10',
    type: 'withdrawal',
    amount: -25,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'Esselunga',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

const CATEGORIES: Category[] = [
  {
    id: 'cat-food',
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
    id: 'cat-dining',
    primary_name: 'Dining out',
    secondary_name: 'Coffee',
    type: 'expense',
    icon_key: 'utensils',
    color_hex: '#FFB74D',
    sort_order: 2,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-salary',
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

describe('quickAddMemory — payee/note memory & ranking', () => {
  it('strips split-among-people suffixes and excludes soft-deleted and split_parent rows', () => {
    expect(cleanNoteForMemory('Pizzeria Da Mario (split 1/3 of €90.00)')).toBe(
      'Pizzeria Da Mario',
    );

    const txs: Transaction[] = [
      makeTx({ id: 't1', notes: 'Esselunga', date: '2026-05-01' }),
      makeTx({
        id: 't2',
        notes: 'esselunga  ',
        date: '2026-05-12',
        primary_category: 'Food',
        secondary_category: 'Groceries',
      }),
      makeTx({
        id: 't3',
        notes: 'Deleted Merchant',
        deleted_at_ms: 9999,
      }),
      makeTx({
        id: 't4',
        type: 'split_parent',
        notes: 'Split Parent Note',
      }),
      makeTx({
        id: 't5',
        notes: '   ',
      }),
    ];

    const memory = buildQuickAddMemory(txs, CATEGORIES);
    expect(memory).toHaveLength(1);
    expect(memory[0].normalizedNote).toBe('esselunga');
    expect(memory[0].count).toBe(2);
    expect(memory[0].lastUsedDate).toBe('2026-05-12');
    // Never stores monetary amounts
    expect('amount' in memory[0]).toBe(false);
  });

  it('ranks suggestions by match tier (exact > prefix > word-start > substring) and frequency/recency', () => {
    const txs: Transaction[] = [
      makeTx({ id: 't1', notes: 'Blue Bottle Coffee', primary_category: 'Dining out', secondary_category: 'Coffee', category_id: 'cat-dining', date: '2026-05-10' }),
      makeTx({ id: 't2', notes: 'Coffee Bar', primary_category: 'Dining out', secondary_category: 'Coffee', category_id: 'cat-dining', date: '2026-05-09' }),
      makeTx({ id: 't3', notes: 'Coffee', primary_category: 'Dining out', secondary_category: 'Coffee', category_id: 'cat-dining', date: '2026-05-01' }),
      makeTx({ id: 't4', notes: 'MyCoffeeShop', primary_category: 'Dining out', secondary_category: 'Coffee', category_id: 'cat-dining', date: '2026-05-15' }),
    ];

    const memory = buildQuickAddMemory(txs, CATEGORIES);
    const ranked = rankQuickAddSuggestions(memory, 'coffee', { limit: 5 });
    expect(ranked.map((r) => r.note)).toEqual([
      'Coffee',
      'Coffee Bar',
      'Blue Bottle Coffee',
      'MyCoffeeShop',
    ]);
  });

  it('auto-matches unambiguous prefix/exact notes for 2+ chars and avoids jitter on ambiguous prefixes', () => {
    const txs: Transaction[] = [
      makeTx({ id: 't1', notes: 'Esselunga', primary_category: 'Food', secondary_category: 'Groceries', category_id: 'cat-food' }),
      makeTx({ id: 't2', notes: 'Acme Corp', type: 'deposit', amount: 3000, primary_category: 'Income', secondary_category: 'Salary', category_id: 'cat-salary' }),
      makeTx({ id: 't3', notes: 'Bar Roma', primary_category: 'Dining out', secondary_category: 'Coffee', category_id: 'cat-dining' }),
      makeTx({ id: 't4', notes: 'Barilla Store', primary_category: 'Food', secondary_category: 'Groceries', category_id: 'cat-food' }),
    ];

    const memory = buildQuickAddMemory(txs, CATEGORIES);

    expect(findAutoMatchMemory(memory, 'e')).toBeNull(); // < 2 chars
    expect(findAutoMatchMemory(memory, 'es')?.primary_category).toBe('Food');
    expect(findAutoMatchMemory(memory, 'ac')?.type).toBe('deposit');
    // Ambiguous equal-frequency prefix with different categories -> null
    expect(findAutoMatchMemory(memory, 'bar')).toBeNull();
    // Exact match still resolves
    expect(findAutoMatchMemory(memory, 'Bar Roma')?.primary_category).toBe('Dining out');
  });
});

describe('quickAddMemory — pinned 1-tap templates', () => {
  it('parses, upserts, reorders, deletes, and round-trips JSON safely', () => {
    expect(parseQuickAddTemplates(undefined)).toEqual([]);
    expect(parseQuickAddTemplates('not-json')).toEqual([]);

    let list = upsertQuickAddTemplate([], {
      label: 'Groceries',
      type: 'withdrawal',
      amount: null,
      category_id: 'cat-food',
      primary_category: 'Food',
      secondary_category: 'Groceries',
      notes: 'Esselunga',
    });
    list = upsertQuickAddTemplate(list, {
      label: 'Rent',
      type: 'withdrawal',
      amount: 950,
      category_id: null,
      primary_category: 'Bills',
      secondary_category: 'Rent',
      notes: 'Monthly rent',
    });

    expect(list).toHaveLength(2);
    expect(list[0].id).toBe('tpl-groceries');
    expect(list[1].amount).toBe(950);

    // Reorder left
    list = reorderQuickAddTemplate(list, 'tpl-rent', 'left');
    expect(list.map((t) => t.id)).toEqual(['tpl-rent', 'tpl-groceries']);

    // Serialize & parse round-trip
    const parsed = parseQuickAddTemplates(serializeQuickAddTemplates(list));
    expect(parsed).toEqual(list);

    // Delete
    const afterDelete = deleteQuickAddTemplate(parsed, 'tpl-rent');
    expect(afterDelete.map((t) => t.id)).toEqual(['tpl-groceries']);
  });

  it('builds a clean template input from an existing transaction', () => {
    const tx = makeTx({
      id: 'tx-1',
      amount: -42.5,
      notes: 'Esselunga (split 1/2 of €85.00)',
    });
    const tpl = createTemplateInputFromTransaction(tx);
    expect(tpl.label).toBe('Esselunga');
    expect(tpl.notes).toBe('Esselunga');
    expect(tpl.amount).toBe(42.5);
    expect(tpl.type).toBe('withdrawal');
    expect(tpl.primary_category).toBe('Food');
  });
});
