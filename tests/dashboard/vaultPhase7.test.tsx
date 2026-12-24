// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/components/ui/PwaUpdateBanner', () => ({
  forceCheckAndReloadPwa: vi.fn(),
}));

import { VaultScreen } from '../../src/screens/VaultScreen';
import { SyncConflictModal } from '../../src/components/vault/SyncConflictModal';
import type { SyncState } from '../../src/sync';
import type {
  Account,
  Category,
  Holding,
  RowConflict,
  Transaction,
} from '../../src/types/models';

const NOW_MS = Date.now();
const DAY_MS = 86_400_000;

const CATEGORIES: Category[] = [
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
    id: 'cat-dining',
    primary_name: 'Food',
    secondary_name: 'Dining',
    type: 'expense',
    icon_key: 'utensils',
    color_hex: '#2D7A59',
    sort_order: 2,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'cat-salary',
    primary_name: 'Salary',
    secondary_name: 'Paycheck',
    type: 'income',
    icon_key: 'wallet',
    color_hex: '#2D7A59',
    sort_order: 3,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
];

const ACCOUNTS: Account[] = [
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

const HOLDINGS: Holding[] = [
  {
    id: 'hold-1',
    symbol: 'VWCE',
    quote_ticker: '',
    exchange_label: 'XETRA',
    name: 'Vanguard All-World',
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

const TRANSACTIONS: Transaction[] = [
  {
    id: 'tx-orphan',
    date: '2026-12-10',
    type: 'withdrawal',
    amount: -45.5,
    category_id: null,
    primary_category: '',
    secondary_category: '',
    notes: 'Mystery charge',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  },
  {
    id: 'tx-old-trash',
    date: '2026-09-01',
    type: 'withdrawal',
    amount: -12,
    category_id: 'cat-food',
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'Old trash row',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 900,
    updated_at_ms: 900,
    deleted_at_ms: NOW_MS - 45 * DAY_MS,
  },
];

const BASE_SYNC_STATE: SyncState = {
  status: 'SYNCED',
  driveFileId: 'drive-file-1',
  driveFileName: 'valora.db',
  driveModifiedTime: null,
  driveFileSizeBytes: null,
  headRevisionId: 'rev-1',
  syncPausedReason: null,
  lastSyncedAtMs: NOW_MS - 60_000,
  pendingChanges: false,
  error: null,
  conflicts: [],
  syncLog: [],
  isOnline: true,
};

describe('Phase 7 — Tabbed VaultScreen, Data Health, PrivacyMask & SyncConflictModal', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('defaults to Sync & Backups tab, switches to Data & Health from status strip, and enforces privacyMask on Entities manual prices', () => {
    const onRevealPrivacy = vi.fn();

    render(
      <VaultScreen
        storageBackend="opfs-sahpool"
        theme="system"
        onThemeChange={vi.fn()}
        settings={{ currency_symbol: '€' }}
        onSaveSetting={vi.fn().mockResolvedValue(undefined)}
        categories={CATEGORIES}
        accounts={ACCOUNTS}
        holdings={HOLDINGS}
        transactions={TRANSACTIONS}
        monthlySnapshots={[]}
        accountSnapshots={[]}
        holdingSnapshots={[]}
        syncState={BASE_SYNC_STATE}
        privacyMask
        onRevealPrivacy={onRevealPrivacy}
        onConnectDrive={vi.fn().mockResolvedValue(undefined)}
        onPickDriveFile={vi.fn().mockResolvedValue(undefined)}
        onSyncNow={vi.fn().mockResolvedValue(undefined)}
        onOpenConflicts={vi.fn()}
        onLockApp={vi.fn()}
        onDataReload={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // Default tab shows Sync & Backups (Recursive Backups card visible)
    expect(screen.getByTestId('vault-sync-health-strip')).toBeTruthy();
    expect(screen.getByTestId('vault-recursive-backups-card')).toBeTruthy();
    expect(screen.queryByTestId('vault-tab-data')).toBeNull();

    // Clicking health badge on top strip jumps directly to Data & Health tab
    fireEvent.click(screen.getByTestId('vault-strip-health-btn'));
    expect(screen.getByTestId('vault-tab-data')).toBeTruthy();
    expect(screen.getByTestId('vault-data-health-card')).toBeTruthy();

    // Switch to Preferences tab
    fireEvent.click(screen.getByText('Preferences'));
    expect(screen.getByTestId('vault-tab-preferences')).toBeTruthy();

    // Switch to Entities tab and verify privacyMask locks manual ETF price
    fireEvent.click(screen.getByText('Entities'));
    expect(screen.getByTestId('vault-tab-entities')).toBeTruthy();
    expect(screen.getByTestId('vault-masked-price-hold-1').textContent).toBe('€••••');
    expect(screen.queryByLabelText('Manual unit price for VWCE')).toBeNull();

    fireEvent.click(screen.getByTestId('vault-prices-reveal-btn'));
    expect(onRevealPrivacy).toHaveBeenCalledTimes(1);
  });

  it('Data Health expands flagged rows with inline Edit/Trash, supports Purge Old Trash and same-type Category Merge', async () => {
    const onEditTransaction = vi.fn();
    const onDeleteTransaction = vi.fn();
    const onJumpToSnapshots = vi.fn();
    const onPurgeOldTrash = vi.fn().mockResolvedValue(undefined);
    const onMergeCategories = vi.fn().mockResolvedValue(undefined);

    render(
      <VaultScreen
        storageBackend="opfs-sahpool"
        theme="system"
        onThemeChange={vi.fn()}
        settings={{ currency_symbol: '€' }}
        onSaveSetting={vi.fn().mockResolvedValue(undefined)}
        categories={CATEGORIES}
        accounts={ACCOUNTS}
        holdings={HOLDINGS}
        transactions={TRANSACTIONS}
        monthlySnapshots={[]}
        accountSnapshots={[]}
        holdingSnapshots={[]}
        syncState={BASE_SYNC_STATE}
        privacyMask
        onConnectDrive={vi.fn().mockResolvedValue(undefined)}
        onPickDriveFile={vi.fn().mockResolvedValue(undefined)}
        onSyncNow={vi.fn().mockResolvedValue(undefined)}
        onOpenConflicts={vi.fn()}
        onLockApp={vi.fn()}
        onDataReload={vi.fn().mockResolvedValue(undefined)}
        onEditTransaction={onEditTransaction}
        onDeleteTransaction={onDeleteTransaction}
        onJumpToSnapshots={onJumpToSnapshots}
        onPurgeOldTrash={onPurgeOldTrash}
        onMergeCategories={onMergeCategories}
      />,
    );

    fireEvent.click(screen.getByTestId('vault-strip-health-btn'));

    // Expand uncategorized check
    fireEvent.click(screen.getByTestId('health-check-uncategorized'));
    expect(screen.getByTestId('health-list-uncategorized')).toBeTruthy();
    // Privacy mask hides raw -45.50 amount
    expect(screen.queryByText(/45\.50/)).toBeNull();

    fireEvent.click(screen.getByTestId('health-edit-tx-tx-orphan'));
    expect(onEditTransaction).toHaveBeenCalledWith(TRANSACTIONS[0]);

    fireEvent.click(screen.getByTestId('health-delete-tx-tx-orphan'));
    expect(onDeleteTransaction).toHaveBeenCalledWith('tx-orphan');

    // Jump to snapshots
    fireEvent.click(screen.getByTestId('health-jump-snapshots'));
    expect(onJumpToSnapshots).toHaveBeenCalledTimes(1);

    // Purge Old Trash requires inline confirm
    fireEvent.click(screen.getByTestId('cleanup-purge-trigger'));
    fireEvent.click(screen.getByTestId('cleanup-purge-confirm'));
    await waitFor(() => {
      expect(onPurgeOldTrash).toHaveBeenCalledWith(['tx-old-trash']);
    });

    // Merge Categories only offers same-type targets (expense -> expense, not income)
    const sourceSelect = screen.getByTestId('cleanup-merge-source') as HTMLSelectElement;
    const targetSelect = screen.getByTestId('cleanup-merge-target') as HTMLSelectElement;
    fireEvent.change(sourceSelect, { target: { value: 'cat-dining' } });
    const targetOptionTexts = Array.from(targetSelect.options).map((o) => o.text);
    expect(targetOptionTexts.some((t) => t.includes('Groceries'))).toBe(true);
    expect(targetOptionTexts.some((t) => t.includes('Salary'))).toBe(false);

    fireEvent.change(targetSelect, { target: { value: 'cat-food' } });
    fireEvent.click(screen.getByTestId('cleanup-merge-trigger'));
    fireEvent.click(screen.getByTestId('cleanup-merge-confirm'));
    await waitFor(() => {
      expect(onMergeCategories).toHaveBeenCalledWith('cat-dining', 'cat-food');
    });
  });

  it('SyncConflictModal shows human-readable titles, masks amounts under privacyMask, and offers Select All buttons', () => {
    const onSelectAll = vi.fn();
    const conflicts: RowConflict[] = [
      {
        table: 'transactions',
        rowId: 'uuid-12345678-aaaa',
        localUpdatedAtMs: NOW_MS - 5000,
        remoteUpdatedAtMs: NOW_MS - 1000,
        localRow: {
          date: '2026-12-10',
          amount: -88.4,
          primary_category: 'Food',
          secondary_category: 'Groceries',
        },
        remoteRow: {
          date: '2026-12-10',
          amount: -91.2,
          primary_category: 'Food',
          secondary_category: 'Groceries',
        },
      },
      {
        table: 'accounts',
        rowId: 'uuid-99999999-bbbb',
        localUpdatedAtMs: NOW_MS - 4000,
        remoteUpdatedAtMs: NOW_MS - 2000,
        localRow: { name: 'Checking', group_type: 'cash_liquidity' },
        remoteRow: { name: 'Main Checking', group_type: 'cash_liquidity' },
      },
    ];

    render(
      <SyncConflictModal
        open
        conflicts={conflicts}
        choices={{}}
        currency="€"
        privacyMask
        busy={false}
        error={null}
        onClose={vi.fn()}
        onChangeChoice={vi.fn()}
        onSelectAll={onSelectAll}
        onApplyResolutions={vi.fn()}
        onForcePullDrive={vi.fn()}
        onForcePushLocal={vi.fn()}
      />,
    );

    // Human-readable titles instead of raw UUIDs
    expect(screen.getByText('Transaction · 2026-12-10 · Food')).toBeTruthy();
    expect(screen.getByText('Account · Checking')).toBeTruthy();
    expect(screen.queryByText(/uuid-1234/)).toBeNull();

    // Amounts masked under privacyMask
    expect(screen.queryByText(/88\.40/)).toBeNull();
    expect(screen.queryByText(/91\.20/)).toBeNull();

    fireEvent.click(screen.getByTestId('conflict-select-all-remote'));
    expect(onSelectAll).toHaveBeenCalledWith('remote');
  });
});
