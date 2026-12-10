import { describe, expect, it } from 'vitest';
import {
  exportTableToCsv,
  exportTransactionsToCsv,
  neutralizeCsvCell,
} from '../../src/importers/csvExporter';
import type { Transaction } from '../../src/types/models';

describe('csvExporter', () => {
  it('neutralizes spreadsheet formula injection prefixes and formats amounts with v2 columns', () => {
    const txs: Transaction[] = [
      {
        id: 'tx-1',
        date: '2026-11-30',
        type: 'withdrawal',
        amount: -12.5,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: '=SUM(A1:A5)',
        parent_tx_id: 'parent-1',
        refund_of_tx_id: null,
        exclude_from_stats: 1,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 'tx-2',
        date: '2026-11-29',
        type: 'deposit',
        amount: 100,
        category_id: null,
        primary_category: 'income',
        secondary_category: 'salary',
        notes: '+bonus',
        parent_tx_id: null,
        refund_of_tx_id: 'tx-0',
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];
    const csv = exportTransactionsToCsv(txs);
    expect(csv).toContain(
      'date,type,amount,primary_category,secondary_category,notes,id,parent_tx_id,refund_of_tx_id,exclude_from_stats',
    );
    expect(csv).toContain("'=SUM(A1:A5)");
    expect(csv).toContain("'+bonus");
    expect(csv).toContain(',-12.5,');
    expect(csv).toContain(',100,');
    expect(csv).toContain(',parent-1,,1');
    expect(csv).toContain(',,tx-0,0');
  });

  it('neutralizeCsvCell and exportTableToCsv escape formulas and quotes', () => {
    expect(neutralizeCsvCell('@cmd')).toBe("'@cmd");
    expect(neutralizeCsvCell('Food, "Dining"')).toBe('"Food, ""Dining"""');

    const tableCsv = exportTableToCsv(
      ['Category', '2026-10', '2026-11'],
      [
        ['=Evil', -120.5, 0],
        ['Food', null, 45.25],
      ],
    );
    expect(tableCsv).toBe(
      'Category,2026-10,2026-11\r\n\'=Evil,-120.5,0\r\nFood,,45.25\r\n',
    );
  });

  it('omits split_parent rows so CSV round-trips do not double-count split transactions', () => {
    const txs: Transaction[] = [
      {
        id: 'parent-1',
        date: '2026-11-30',
        type: 'split_parent',
        amount: -100,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'Parent',
        parent_tx_id: null,
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 'child-1',
        date: '2026-11-30',
        type: 'withdrawal',
        amount: -100,
        category_id: null,
        primary_category: 'food',
        secondary_category: 'groceries',
        notes: 'Child',
        parent_tx_id: 'parent-1',
        refund_of_tx_id: null,
        exclude_from_stats: 0,
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];
    const csv = exportTransactionsToCsv(txs);
    expect(csv).not.toContain('split_parent');
    expect(csv).toContain('child-1');
  });
});
