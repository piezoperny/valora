import { describe, expect, it } from 'vitest';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import {
  DEFAULT_FINANCIAL_SETTINGS,
  type Category,
  type MonthlySnapshot,
  type RowConflict,
  type SyncMetaKey,
  type Transaction,
} from '../src/types/models';

describe('Wave 0 smoke tests', () => {
  it('exposes canonical model types and default financial settings', () => {
    const syncKey: SyncMetaKey = 'local_dirty';
    const category: Category = {
      id: 'cat-1',
      primary_name: 'Food',
      secondary_name: 'Groceries',
      type: 'expense',
      icon_key: 'shopping-cart',
      color_hex: '#4CAF82',
      sort_order: 1,
      is_archived: 0,
      updated_at_ms: 1700000000000,
      deleted_at_ms: null,
    };
    const tx: Transaction = {
      id: 'tx-1',
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -12.5,
      category_id: category.id,
      primary_category: category.primary_name,
      secondary_category: category.secondary_name,
      notes: 'Coffee beans',
      parent_tx_id: null,
      refund_of_tx_id: null,
      exclude_from_stats: 0,
      created_at_ms: 1700000000000,
      updated_at_ms: 1700000000000,
      deleted_at_ms: null,
    };
    const snapshot: MonthlySnapshot = {
      id: '2026-12',
      year_month: '2026-12',
      override_income: null,
      override_expenses: null,
      notes: '',
      updated_at_ms: 1700000000000,
      deleted_at_ms: null,
    };
    const conflict: RowConflict = {
      table: 'transactions',
      rowId: tx.id,
      localRow: { ...tx },
      remoteRow: { ...tx, amount: -15.0 },
      localUpdatedAtMs: 1700000000000,
      remoteUpdatedAtMs: 1700000001000,
    };

    expect(syncKey).toBe('local_dirty');
    expect(tx.amount).toBeLessThan(0);
    expect(snapshot.year_month).toBe('2026-12');
    expect(conflict.table).toBe('transactions');
    expect(DEFAULT_FINANCIAL_SETTINGS.currency_symbol).toBe('€');
    expect(DEFAULT_FINANCIAL_SETTINGS.runway_burn_window_months).toBe('18');
  });

  it('imports @sqlite.org/sqlite-wasm and executes a query in Vitest node environment', async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(':memory:', 'ct');
    try {
      const value = db.selectValue('SELECT 40 + 2');
      expect(value).toBe(42);
    } finally {
      db.close();
    }
  });
});
