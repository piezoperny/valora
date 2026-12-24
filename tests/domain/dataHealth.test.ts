import { describe, expect, it } from 'vitest';
import { computeDataHealthReport } from '../../src/domain/dataHealth';
import { buildRealisticDataset } from '../fixtures/realisticDataset';
import type {
  Account,
  AccountSnapshot,
  Category,
  Holding,
  HoldingSnapshot,
  Transaction,
} from '../../src/types/models';

const NOW_MS = Date.UTC(2026, 11, 24, 12, 0, 0); // 2026-12-24
const DAY_MS = 86_400_000;

const BASE_CATEGORIES: Category[] = [
  {
    id: 'cat-food',
    primary_name: 'Food',
    secondary_name: 'Groceries',
    type: 'expense',
    icon_key: 'utensils',
    color_hex: '#2D7A59',
    sort_order: 1,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-deleted',
    primary_name: 'OldBucket',
    secondary_name: 'Legacy',
    type: 'expense',
    icon_key: 'tag',
    color_hex: '#888888',
    sort_order: 2,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: 2000,
  },
];

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'tx-default',
    date: '2026-12-10',
    type: 'withdrawal',
    amount: -25,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'Shop',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

describe('computeDataHealthReport', () => {
  it('returns healthy when all transactions, splits, refunds, snapshots, and trash are clean', () => {
    const accounts: Account[] = [
      {
        id: 'acc-1',
        name: 'Checking',
        group_type: 'cash_liquidity',
        is_liability: 0,
        country_code: 'ES',
        currency: 'EUR',
        metadata_json: '{}',
        sort_order: 1,
        is_archived: 0,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];
    const accountSnapshots: AccountSnapshot[] = [
      {
        id: '2026-12:acc-1',
        year_month: '2026-12',
        account_id: 'acc-1',
        balance: 5000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    const report = computeDataHealthReport({
      transactions: [makeTx({ id: 'tx-1' })],
      categories: BASE_CATEGORIES,
      accounts,
      holdings: [],
      accountSnapshots,
      holdingSnapshots: [],
      currentYearMonth: '2026-12',
      nowMs: NOW_MS,
    });

    expect(report.status).toBe('healthy');
    expect(report.totalIssueCount).toBe(0);
    expect(report.uncategorizedOrOrphan).toHaveLength(0);
    expect(report.mismatchedSplits).toHaveLength(0);
    expect(report.orphanRefunds).toHaveLength(0);
    expect(report.potentialDuplicates).toHaveLength(0);
    expect(report.staleSnapshots).toHaveLength(0);
    expect(report.oldTrashedTransactions).toHaveLength(0);
  });

  it('detects uncategorized/orphan categories, mismatched splits, orphan refunds, duplicates, stale snapshots, and old trash', () => {
    const txs: Transaction[] = [
      // Orphan category (points to deleted category and unknown primary)
      makeTx({
        id: 'tx-orphan-cat',
        category_id: 'cat-deleted',
        primary_category: 'OldBucket',
        amount: -12,
      }),
      // Uncategorized (empty primary)
      makeTx({
        id: 'tx-empty-cat',
        category_id: null,
        primary_category: '',
        amount: -8,
      }),
      // Mismatched split parent (-100 parent, -60 + -20 children = -80)
      makeTx({
        id: 'split-parent-1',
        type: 'split_parent',
        amount: -100,
        category_id: null,
        primary_category: 'Split',
        secondary_category: '2 items',
      }),
      makeTx({
        id: 'split-child-1',
        parent_tx_id: 'split-parent-1',
        amount: -60,
      }),
      makeTx({
        id: 'split-child-2',
        parent_tx_id: 'split-parent-1',
        amount: -20,
      }),
      // Orphan refund pointing to deleted withdrawal
      makeTx({
        id: 'tx-deleted-orig',
        amount: -50,
        deleted_at_ms: NOW_MS - 5 * DAY_MS, // recent trash (5d), NOT old trash
      }),
      makeTx({
        id: 'tx-orphan-refund',
        type: 'deposit',
        amount: 50,
        refund_of_tx_id: 'tx-deleted-orig',
      }),
      // Potential duplicate pair (same date, amount, primary)
      makeTx({ id: 'tx-dup-a', date: '2026-12-15', amount: -33.4, notes: 'Cafe' }),
      makeTx({ id: 'tx-dup-b', date: '2026-12-15', amount: -33.4, notes: 'Cafe 2' }),
      // Old Trash (> 30d)
      makeTx({
        id: 'tx-old-trash',
        date: '2026-10-01',
        amount: -9,
        deleted_at_ms: NOW_MS - 45 * DAY_MS,
      }),
    ];

    const accounts: Account[] = [
      {
        id: 'acc-active',
        name: 'Main Bank',
        group_type: 'cash_liquidity',
        is_liability: 0,
        country_code: 'ES',
        currency: 'EUR',
        metadata_json: '{}',
        sort_order: 1,
        is_archived: 0,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
      {
        id: 'acc-retired',
        name: 'Closed Bank',
        group_type: 'cash_liquidity',
        is_liability: 0,
        country_code: 'ES',
        currency: 'EUR',
        metadata_json: JSON.stringify({ retiredAfterYm: '2026-06' }),
        sort_order: 2,
        is_archived: 0,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    const holdings: Holding[] = [
      {
        id: 'hold-1',
        symbol: 'VWCE',
        quote_ticker: '',
        exchange_label: 'XETRA',
        name: 'Vanguard FTSE All-World',
        asset_class: 'etf',
        portfolio_group: 'Core',
        currency: 'EUR',
        metadata_json: '{}',
        sort_order: 1,
        is_archived: 0,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    const accountSnapshots: AccountSnapshot[] = [
      {
        id: '2026-11:acc-active',
        year_month: '2026-11',
        account_id: 'acc-active',
        balance: 3000,
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    const holdingSnapshots: HoldingSnapshot[] = [];

    const report = computeDataHealthReport({
      transactions: txs,
      categories: BASE_CATEGORIES,
      accounts,
      holdings,
      accountSnapshots,
      holdingSnapshots,
      currentYearMonth: '2026-12',
      nowMs: NOW_MS,
    });

    expect(report.status).toBe('attention');
    expect(report.uncategorizedOrOrphan.map((t) => t.id)).toEqual(
      expect.arrayContaining(['tx-orphan-cat', 'tx-empty-cat']),
    );
    expect(report.mismatchedSplits).toHaveLength(1);
    expect(report.mismatchedSplits[0].parent.id).toBe('split-parent-1');
    expect(report.mismatchedSplits[0].delta).toBe(20);
    expect(report.orphanRefunds.map((t) => t.id)).toEqual(['tx-orphan-refund']);
    expect(report.duplicateGroupCount).toBe(1);
    expect(report.potentialDuplicates.map((t) => t.id)).toEqual(
      expect.arrayContaining(['tx-dup-a', 'tx-dup-b']),
    );
    // Retired account must NOT be flagged as stale
    expect(report.staleSnapshots.map((s) => s.id)).toEqual([
      'acc-active',
      'hold-1',
    ]);
    expect(report.staleSnapshots[0].latestYearMonth).toBe('2026-11');
    expect(report.oldTrashedTransactions.map((t) => t.id)).toEqual([
      'tx-old-trash',
    ]);
  });

  it('preserves realisticDataset invariants (zero orphan categories, zero mismatched splits, zero orphan refunds)', () => {
    const ds = buildRealisticDataset();
    const report = computeDataHealthReport({
      transactions: ds.transactions,
      categories: ds.categories,
      accounts: ds.accounts,
      holdings: ds.holdings,
      accountSnapshots: ds.accountSnapshots,
      holdingSnapshots: ds.holdingSnapshots,
      currentYearMonth: '2026-06',
      nowMs: NOW_MS,
    });

    expect(report.uncategorizedOrOrphan).toHaveLength(0);
    expect(report.mismatchedSplits).toHaveLength(0);
    expect(report.orphanRefunds).toHaveLength(0);
  });
});
