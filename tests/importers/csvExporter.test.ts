import { describe, expect, it } from 'vitest';
import { exportTransactionsToCsv } from '../../src/importers/csvExporter';
import type { Transaction } from '../../src/types/models';

describe('exportTransactionsToCsv', () => {
  it('neutralizes spreadsheet formula injection prefixes and formats amounts', () => {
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
        created_at_ms: 1000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];
    const csv = exportTransactionsToCsv(txs);
    expect(csv).toContain("'=SUM(A1:A5)");
    expect(csv).toContain("'+bonus");
    expect(csv).toContain(',-12.5,');
    expect(csv).toContain(',100,');
  });
});
