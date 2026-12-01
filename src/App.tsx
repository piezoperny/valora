import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { createBackupManager } from './backup/backupManager';
import { createLocalBackupStore } from './backup/localBackupStore';
import {
  getDbClient,
  OpfsTabLockError,
  type CreateCategoryInput,
  type StorageBackend,
} from './db';
import type {
  Account,
  AccountSnapshot,
  Category,
  CategoryBudget,
  ConflictResolutionChoice,
  Holding,
  HoldingSnapshot,
  MonthlySnapshot,
  RowConflict,
  Transaction,
} from './types/models';
import {
  BottomSheetOrModal,
  Card,
  ValoraLogo,
  ValoraWordmark,
} from './components/ui';
import { PwaUpdateBanner } from './components/ui/PwaUpdateBanner';
import {
  AppSidebar,
  type SidebarSyncPillState,
} from './components/layout/AppSidebar';
import {
  AddAccountModal,
  AddEtfModal,
  ManageCategoriesModal,
  QuickAddTransactionModal,
  type AddAccountPayload,
  type AddEtfPayload,
  type CsvImportRowInput,
  type QuickAddTransactionPayload,
} from './components/forms';
import { HomeScreen } from './screens/HomeScreen';
import { LedgerScreen } from './screens/LedgerScreen';
import { SnapshotsMatrixScreen } from './screens/SnapshotsMatrixScreen';
import { InsightsScreen } from './screens/InsightsScreen';
import { VaultScreen } from './screens/VaultScreen';
import {
  getQuoteCache,
  hydrateQuoteCacheFromLegacyHoldings,
  type QuoteCacheMap,
} from './market/quoteCache';
import {
  getQuoteConfig,
  refreshHoldingsQuotes,
  type BatchQuoteResult,
} from './market/quoteFetcher';
import {
  getStoredPinHash,
  isPinEnabled,
  isPinSessionUnlocked,
  setPinSessionUnlocked,
  verifyPin,
} from './security/pinLock';
import { getStoredCredentialId, verifyBiometricLock } from './security/webAuthn';
import { syncOrchestrator, type SyncState } from './sync';

export type NavTab = 'home' | 'ledger' | 'snapshots' | 'insights' | 'vault';
export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'valora_theme';
const PRIVACY_MASK_STORAGE_KEY = 'valora_privacy_mask_v1';

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function readStoredPrivacyMask(): boolean {
  try {
    return localStorage.getItem(PRIVACY_MASK_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function applyThemeToDocument(mode: ThemeMode): void {
  const root = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark);

  root.classList.toggle('dark', isDark);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', isDark ? '#111312' : '#FAF8F5');
  }
}

function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);
  const [privacyMask, setPrivacyMask] = useState<boolean>(readStoredPrivacyMask);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  // DB & Reactive State
  const [storageBackend, setStorageBackend] = useState<StorageBackend | null>(
    null,
  );
  const [dbReady, setDbReady] = useState(false);
  const [tabLockError, setTabLockError] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryBudgets, setCategoryBudgets] = useState<CategoryBudget[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [monthlySnapshots, setMonthlySnapshots] = useState<MonthlySnapshot[]>(
    [],
  );
  const [accountSnapshots, setAccountSnapshots] = useState<AccountSnapshot[]>(
    [],
  );
  const [holdingSnapshots, setHoldingSnapshots] = useState<HoldingSnapshot[]>(
    [],
  );
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [syncMeta, setSyncMeta] = useState<Record<string, string>>({});
  const [quoteCache, setQuoteCache] = useState<QuoteCacheMap>(() =>
    getQuoteCache(),
  );

  const backupManager = useMemo(
    () =>
      createBackupManager({
        dbClient: getDbClient(),
        store: createLocalBackupStore(),
      }),
    [],
  );

  // Quick-Add / Edit Transaction & Onboarding / Category Modals
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [manageCategoriesOpen, setManageCategoriesOpen] = useState(false);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [addEtfOpen, setAddEtfOpen] = useState(false);

  // Sync Orchestrator & Conflict Resolution Modal
  const [syncState, setSyncState] = useState<SyncState>(() =>
    syncOrchestrator.getSyncState(),
  );
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [conflictChoices, setConflictChoices] = useState<
    Record<string, ConflictResolutionChoice>
  >({});

  // PIN / WebAuthn Lock Gate
  const [pinUnlocked, setPinUnlocked] = useState<boolean>(() =>
    isPinSessionUnlocked(),
  );
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const ledgerSearchRef = useRef<HTMLInputElement | null>(null);

  // Apply & persist theme
  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
    if (theme !== 'system' || typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => applyThemeToDocument('system');
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, [theme]);

  const togglePrivacyMask = useCallback(() => {
    setPrivacyMask((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PRIVACY_MASK_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Online / Offline listeners
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load all data from SQLite worker
  const loadAllData = useCallback(async () => {
    const client = getDbClient();
    const [
      cats,
      budgets,
      txs,
      accs,
      holds,
      mSnaps,
      aSnaps,
      hSnaps,
      allSettings,
      allSyncMeta,
    ] = await Promise.all([
      client.categories.list({ includeArchived: true }),
      client.categoryBudgets.list(),
      client.transactions.list({ includeDeleted: true }),
      client.accounts.list({ includeArchived: true }),
      client.holdings.list({ includeArchived: true }),
      client.snapshots.listMonthly(),
      client.snapshots.listAccountSnapshots(),
      client.snapshots.listHoldingSnapshots(),
      client.settings.getAll(),
      client.syncMeta.getAll(),
    ]);
    setCategories(cats);
    setCategoryBudgets(budgets);
    setTransactions(txs);
    setAccounts(accs);
    setHoldings(holds);
    setMonthlySnapshots(mSnaps);
    setAccountSnapshots(aSnaps);
    setHoldingSnapshots(hSnaps);
    setSettings(allSettings);
    setSyncMeta(allSyncMeta);
    setQuoteCache(hydrateQuoteCacheFromLegacyHoldings(holds));
  }, []);

  // Targeted table reload on mutations
  const reloadChangedTables = useCallback(
    async (changedTables: readonly string[]) => {
      if (
        !changedTables ||
        changedTables.length === 0 ||
        changedTables.includes('*')
      ) {
        await loadAllData();
        return;
      }

      const unique = new Set(changedTables);
      const client = getDbClient();
      const tasks: Promise<void>[] = [];

      if (unique.has('categories')) {
        tasks.push(
          client.categories
            .list({ includeArchived: true })
            .then(setCategories),
        );
      }
      if (unique.has('category_budgets')) {
        tasks.push(client.categoryBudgets.list().then(setCategoryBudgets));
      }
      if (unique.has('transactions')) {
        tasks.push(
          client.transactions
            .list({ includeDeleted: true })
            .then(setTransactions),
        );
      }
      if (unique.has('accounts')) {
        tasks.push(
          client.accounts.list({ includeArchived: true }).then(setAccounts),
        );
      }
      if (unique.has('holdings')) {
        tasks.push(
          client.holdings
            .list({ includeArchived: true })
            .then((holds) => {
              setHoldings(holds);
              setQuoteCache(hydrateQuoteCacheFromLegacyHoldings(holds));
            }),
        );
      }
      if (unique.has('monthly_snapshots')) {
        tasks.push(client.snapshots.listMonthly().then(setMonthlySnapshots));
      }
      if (unique.has('account_snapshots')) {
        tasks.push(
          client.snapshots.listAccountSnapshots().then(setAccountSnapshots),
        );
      }
      if (unique.has('holding_snapshots')) {
        tasks.push(
          client.snapshots.listHoldingSnapshots().then(setHoldingSnapshots),
        );
      }
      if (unique.has('financial_settings')) {
        tasks.push(client.settings.getAll().then(setSettings));
      }
      if (unique.has('_sync_meta')) {
        tasks.push(client.syncMeta.getAll().then(setSyncMeta));
      }

      await Promise.all(tasks);
    },
    [loadAllData],
  );

  // Initialize DB client, syncOrchestrator & subscribe to mutations
  useEffect(() => {
    let active = true;
    const client = getDbClient();

    client
      .init()
      .then(async (backend) => {
        if (!active) return;
        setStorageBackend(backend);
        await loadAllData();
        await syncOrchestrator.init();
        if (active) setDbReady(true);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof OpfsTabLockError) {
          setTabLockError(err.message);
        } else {
          setTabLockError(
            err instanceof Error ? err.message : 'Failed to initialize database',
          );
        }
      });

    const unsubMutate = client.onMutate((changedTables) => {
      void reloadChangedTables(changedTables);
      if (changedTables.some((t) => t !== '_sync_meta')) {
        backupManager.notifyMutation();
      }
    });
    let lastLoadedSyncAt: number | null = null;
    const unsubSync = syncOrchestrator.subscribeSyncState((next) => {
      setSyncState(next);
      if (
        next.status === 'SYNCED' &&
        next.lastSyncedAtMs &&
        next.lastSyncedAtMs !== lastLoadedSyncAt
      ) {
        lastLoadedSyncAt = next.lastSyncedAtMs;
        void loadAllData();
      }
      if (next.status === 'CONFLICT' && next.conflicts.length > 0) {
        setConflictModalOpen(true);
      }
    });

    return () => {
      active = false;
      unsubMutate();
      unsubSync();
    };
  }, [loadAllData, reloadChangedTables, backupManager]);

  // Schedule post-ready GFS backup 3s after DB ready
  useEffect(() => {
    if (!dbReady) return;
    return backupManager.schedulePostReadyBackup(3000);
  }, [dbReady, backupManager]);

  // Desktop keyboard shortcuts: 'N' -> Quick-Add, '/' -> focus Ledger search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!pinUnlocked) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTyping =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setEditingTx(null);
        setQuickAddOpen(true);
      } else if (e.key === '/') {
        e.preventDefault();
        setActiveTab('ledger');
        requestAnimationFrame(() => {
          ledgerSearchRef.current?.focus();
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pinUnlocked]);

  const currency = settings.currency_symbol || '€';

  const syncPillState: SidebarSyncPillState = useMemo(() => {
    if (!isOnline || syncState.status === 'OFFLINE') return 'offline';
    if (syncState.status === 'SYNCING') return 'syncing';
    if (
      syncState.status === 'NEEDS_RECONNECT' ||
      syncState.status === 'CONFLICT'
    ) {
      return 'reconnect';
    }
    return 'synced';
  }, [isOnline, syncState.status]);

  const handleRefreshQuotes = useCallback(async (): Promise<BatchQuoteResult> => {
    const cfg = getQuoteConfig();
    if (!cfg.apiKey) {
      throw new Error(
        'No API key configured. Set a TwelveData or Finnhub key in Vault.',
      );
    }
    const res = await refreshHoldingsQuotes(holdings, cfg);
    setQuoteCache(getQuoteCache());
    return res;
  }, [holdings]);

  const handleUnlockWithPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const stored = getStoredPinHash();
    if (!stored) {
      setPinSessionUnlocked(true);
      setPinUnlocked(true);
      return;
    }
    const ok = await verifyPin(pinInput, stored);
    if (ok) {
      setPinSessionUnlocked(true);
      setPinUnlocked(true);
      setPinInput('');
    } else {
      setPinError('Incorrect PIN.');
    }
  };

  const handleUnlockWithBiometric = async () => {
    setPinError(null);
    const ok = await verifyBiometricLock();
    if (ok) {
      setPinSessionUnlocked(true);
      setPinUnlocked(true);
    } else {
      setPinError('Biometric verification failed.');
    }
  };

  const handleResolveAllConflicts = async () => {
    const resolutions: RowConflict[] = syncState.conflicts.map((c) => ({
      ...c,
      resolution: conflictChoices[c.rowId] ?? 'local',
    }));
    await syncOrchestrator.resolveConflicts(resolutions);
    setConflictModalOpen(false);
    setConflictChoices({});
  };

  // Repository mutation handlers
  const handleSubmitTransaction = async (
    payload: QuickAddTransactionPayload,
  ) => {
    const client = getDbClient();
    const isSplit =
      payload.type === 'split_parent' &&
      Array.isArray(payload.splits) &&
      payload.splits.length > 0;

    if (payload.id) {
      const parentId = payload.id;
      const now = Date.now();
      const statements: { sql: string; bind: (string | number | null)[] }[] = [
        {
          sql: `UPDATE transactions
                SET date = ?, type = ?, amount = ?, category_id = ?, primary_category = ?, secondary_category = ?, notes = ?, refund_of_tx_id = ?, exclude_from_stats = ?, updated_at_ms = ?
                WHERE id = ?`,
          bind: [
            payload.date,
            payload.type,
            payload.amount,
            payload.category_id,
            payload.primary_category,
            payload.secondary_category,
            payload.notes,
            payload.refund_of_tx_id ?? null,
            payload.exclude_from_stats ?? 0,
            now,
            parentId,
          ],
        },
        {
          sql: `DELETE FROM transactions WHERE parent_tx_id = ?`,
          bind: [parentId],
        },
      ];

      if (isSplit && payload.splits) {
        const childType = payload.amount < 0 ? 'withdrawal' : 'deposit';
        for (const split of payload.splits) {
          statements.push({
            sql: `INSERT INTO transactions
                  (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL)`,
            bind: [
              createUuid(),
              payload.date,
              childType,
              split.amount,
              split.category_id,
              split.primary_category,
              split.secondary_category,
              split.notes,
              parentId,
              payload.exclude_from_stats ?? 0,
              now,
              now,
            ],
          });
        }
      }

      await client.executeBatch(statements);
      await client.syncMeta.setLocalDirty(true);
    } else if (isSplit && payload.splits) {
      const parentId = createUuid();
      const now = Date.now();
      const childType = payload.amount < 0 ? 'withdrawal' : 'deposit';
      const statements: { sql: string; bind: (string | number | null)[] }[] = [
        {
          sql: `INSERT INTO transactions
                (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
                VALUES (?, ?, 'split_parent', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL)`,
          bind: [
            parentId,
            payload.date,
            payload.amount,
            payload.category_id,
            payload.primary_category,
            payload.secondary_category,
            payload.notes,
            payload.refund_of_tx_id ?? null,
            payload.exclude_from_stats ?? 0,
            now,
            now,
          ],
        },
      ];

      for (const split of payload.splits) {
        statements.push({
          sql: `INSERT INTO transactions
                (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL)`,
          bind: [
            createUuid(),
            payload.date,
            childType,
            split.amount,
            split.category_id,
            split.primary_category,
            split.secondary_category,
            split.notes,
            parentId,
            payload.exclude_from_stats ?? 0,
            now,
            now,
          ],
        });
      }

      await client.executeBatch(statements);
      await client.syncMeta.setLocalDirty(true);
    } else {
      await client.transactions.create({
        date: payload.date,
        type: payload.type,
        amount: payload.amount,
        category_id: payload.category_id,
        primary_category: payload.primary_category,
        secondary_category: payload.secondary_category,
        notes: payload.notes,
        parent_tx_id: null,
        refund_of_tx_id: payload.refund_of_tx_id ?? null,
        exclude_from_stats: payload.exclude_from_stats ?? 0,
      });
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    const client = getDbClient();
    await client.transactions.softDelete(id);
  };

  const handleRestoreTransaction = async (id: string) => {
    const client = getDbClient();
    await client.transactions.restore(id);
  };

  const handleHardDeleteTransaction = async (id: string) => {
    const client = getDbClient();
    await client.transactions.hardDelete(id);
  };

  const handleImportCsv = async (rows: CsvImportRowInput[]) => {
    if (rows.length === 0) return;
    const client = getDbClient();
    const now = Date.now();
    const statements = rows.map((r, idx) => ({
      sql: `INSERT INTO transactions
            (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?, NULL)`,
      bind: [
        createUuid(),
        r.date,
        r.type,
        r.amount,
        r.category_id,
        r.primary_category,
        r.secondary_category,
        r.notes,
        now + idx,
        now + idx,
      ],
    }));
    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
  };

  const handleBulkUpdateCategory = async (
    ids: string[],
    category: {
      category_id: string | null;
      primary_category: string;
      secondary_category: string;
    },
  ) => {
    if (ids.length === 0) return;
    const client = getDbClient();
    const now = Date.now();
    const statements = ids.map((id) => ({
      sql: `UPDATE transactions
            SET category_id = ?, primary_category = ?, secondary_category = ?, updated_at_ms = ?
            WHERE id = ?`,
      bind: [
        category.category_id,
        category.primary_category,
        category.secondary_category,
        now,
        id,
      ],
    }));
    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
  };

  const handleBulkToggleExclude = async (ids: string[], exclude: boolean) => {
    if (ids.length === 0) return;
    const client = getDbClient();
    const now = Date.now();
    const statements = ids.map((id) => ({
      sql: `UPDATE transactions
            SET exclude_from_stats = ?, updated_at_ms = ?
            WHERE id = ?`,
      bind: [exclude ? 1 : 0, now, id],
    }));
    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
  };

  const handleBulkMoveToTrash = async (ids: string[]) => {
    if (ids.length === 0) return;
    const client = getDbClient();
    const now = Date.now();
    const statements = ids.map((id) => ({
      sql: `UPDATE transactions
            SET deleted_at_ms = ?, updated_at_ms = ?
            WHERE id = ?`,
      bind: [now, now, id],
    }));
    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
  };

  const handleSaveAccountSnapshot = async (
    yearMonth: string,
    accountId: string,
    balance: number,
  ) => {
    const client = getDbClient();
    await client.snapshots.upsertAccountSnapshot(yearMonth, accountId, balance);
  };

  const handleSaveEtfSnapshot = async (
    yearMonth: string,
    holdingId: string,
    shares: number,
    unitPrice: number,
  ) => {
    const client = getDbClient();
    await client.snapshots.upsertHoldingSnapshot(
      yearMonth,
      holdingId,
      shares,
      unitPrice,
    );
  };

  const handleSaveBatchCheckIn = async (payload: {
    yearMonth: string;
    accounts: { accountId: string; balance: number }[];
    etfs: { holdingId: string; shares: number; unitPrice: number }[];
  }) => {
    const client = getDbClient();
    await client.snapshots.upsertMonthly({ year_month: payload.yearMonth });
    for (const acc of payload.accounts) {
      await client.snapshots.upsertAccountSnapshot(
        payload.yearMonth,
        acc.accountId,
        acc.balance,
      );
    }
    for (const etf of payload.etfs) {
      await client.snapshots.upsertHoldingSnapshot(
        payload.yearMonth,
        etf.holdingId,
        etf.shares,
        etf.unitPrice,
      );
    }
  };

  const handleAddAccount = async (payload: AddAccountPayload) => {
    const client = getDbClient();
    await client.accounts.create({
      name: payload.name,
      group_type: payload.group_type,
      is_liability: payload.is_liability,
      country_code: payload.country_code,
      currency: payload.currency,
      metadata_json: payload.metadata_json,
      sort_order: accounts.length,
    });
  };

  const handleAddEtf = async (payload: AddEtfPayload) => {
    const client = getDbClient();
    await client.holdings.create({
      symbol: payload.symbol,
      quote_ticker: payload.quote_ticker,
      exchange_label: payload.exchange_label,
      name: payload.name,
      asset_class: payload.asset_class,
      portfolio_group: payload.portfolio_group,
      currency: payload.currency,
      metadata_json: payload.metadata_json,
      sort_order: holdings.length,
    });
  };

  const handleUpsertCategoryBudget = async (input: {
    primary_category: string;
    is_watchlisted: number;
    monthly_budget: number | null;
  }) => {
    const client = getDbClient();
    await client.categoryBudgets.upsert(input);
  };

  const handleSaveSetting = async (key: string, value: string) => {
    const client = getDbClient();
    await client.settings.set(key, value);
  };

  const handleCreateCategory = async (
    input: CreateCategoryInput,
  ): Promise<Category> => {
    const client = getDbClient();
    const created = await client.categories.create(input);
    return created;
  };

  const handleToggleArchiveCategory = async (cat: Category): Promise<void> => {
    const client = getDbClient();
    await client.categories.update(cat.id, {
      is_archived: cat.is_archived ? 0 : 1,
    });
  };

  const cycleTheme = () => {
    setTheme((prev) =>
      prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system',
    );
  };

  const existingPortfolioGroups = useMemo(
    () =>
      Array.from(
        new Set(holdings.map((h) => h.portfolio_group).filter(Boolean)),
      ),
    [holdings],
  );

  const editingSplits = useMemo(() => {
    if (!editingTx || editingTx.type !== 'split_parent') return [];
    return transactions.filter(
      (t) => t.parent_tx_id === editingTx.id && t.deleted_at_ms === null,
    );
  }, [editingTx, transactions]);

  if (tabLockError) {
    return (
      <div className="min-h-screen bg-canvas-light dark:bg-canvas-dark text-ink-light dark:text-ink-dark flex items-center justify-center p-6">
        <Card padding="lg" className="max-w-md w-full text-center space-y-3">
          <ValoraLogo size={36} className="mx-auto" />
          <h1 className="text-lg font-semibold">
            <ValoraWordmark /> database open elsewhere
          </h1>
          <p className="text-sm text-ink-muted-light dark:text-ink-muted-dark">
            {tabLockError}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-full px-5 py-2 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
          >
            Retry
          </button>
        </Card>
      </div>
    );
  }

  if (isPinEnabled() && !pinUnlocked) {
    const hasBio = Boolean(getStoredCredentialId());
    return (
      <div className="min-h-screen bg-canvas-light dark:bg-canvas-dark text-ink-light dark:text-ink-dark flex items-center justify-center p-6">
        <Card padding="lg" className="max-w-sm w-full space-y-4 text-center">
          <div className="w-12 h-12 rounded-2xl bg-sage-mint/15 text-sage-mint flex items-center justify-center mx-auto">
            <ValoraLogo size={28} />
          </div>
          <div>
            <h1 className="text-lg font-semibold">
              Unlock <ValoraWordmark />
            </h1>
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-1">
              Enter your device PIN to access your local vault.
            </p>
          </div>
          <form onSubmit={handleUnlockWithPin} className="space-y-3">
            <input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="PIN"
              autoFocus
              className="w-full text-center tracking-widest rounded-xl px-4 py-2.5 text-base bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
            />
            {pinError && <p className="text-xs text-coral-pastel">{pinError}</p>}
            <button
              type="submit"
              className="w-full rounded-full py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
            >
              Unlock
            </button>
          </form>
          {hasBio && (
            <button
              type="button"
              onClick={() => void handleUnlockWithBiometric()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-full py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              <Fingerprint className="w-4 h-4 text-sage-mint" />
              Use Biometric Unlock
            </button>
          )}
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas-light text-ink-light dark:bg-canvas-dark dark:text-ink-dark">
      <AppSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onAddTransaction={() => {
          setEditingTx(null);
          setQuickAddOpen(true);
        }}
        onAddAccount={() => setAddAccountOpen(true)}
        onAddHolding={() => setAddEtfOpen(true)}
        accounts={accounts}
        holdings={holdings}
        accountSnapshots={accountSnapshots}
        holdingSnapshots={holdingSnapshots}
        currency={currency}
        privacyMask={privacyMask}
        onTogglePrivacyMask={togglePrivacyMask}
        theme={theme}
        onCycleTheme={cycleTheme}
        syncState={syncPillState}
        dirtyCount={
          syncState.pendingChanges || syncMeta.local_dirty === '1' ? 1 : 0
        }
        storageBackend={storageBackend}
      >
        {!dbReady ? (
          <div className="py-20 text-center text-sm text-ink-muted-light dark:text-ink-muted-dark">
            Initializing local SQLite vault…
          </div>
        ) : (
          <>
            {activeTab === 'home' && (
              <HomeScreen
                monthlySnapshots={monthlySnapshots}
                accountSnapshots={accountSnapshots}
                holdingSnapshots={holdingSnapshots}
                transactions={transactions}
                accounts={accounts}
                holdings={holdings}
                categories={categories}
                categoryBudgets={categoryBudgets}
                settings={settings}
                privacyMask={privacyMask}
                onRefreshQuotes={handleRefreshQuotes}
                onDataReload={loadAllData}
                onNavigate={setActiveTab}
                onAddTransaction={() => {
                  setEditingTx(null);
                  setQuickAddOpen(true);
                }}
                onAddAccount={() => setAddAccountOpen(true)}
                onAddEtf={() => setAddEtfOpen(true)}
                onUpsertCategoryBudget={handleUpsertCategoryBudget}
              />
            )}

            {activeTab === 'ledger' && (
              <LedgerScreen
                transactions={transactions}
                categories={categories}
                currency={currency}
                privacyMask={privacyMask}
                searchInputRef={ledgerSearchRef}
                onAddTransaction={() => {
                  setEditingTx(null);
                  setQuickAddOpen(true);
                }}
                onEditTransaction={(tx) => {
                  setEditingTx(tx);
                  setQuickAddOpen(true);
                }}
                onDeleteTransaction={handleDeleteTransaction}
                onManageCategories={() => setManageCategoriesOpen(true)}
                onImportCsv={handleImportCsv}
                onBulkUpdateCategory={handleBulkUpdateCategory}
                onBulkToggleExclude={handleBulkToggleExclude}
                onBulkMoveToTrash={handleBulkMoveToTrash}
                onRestoreTransaction={handleRestoreTransaction}
                onHardDeleteTransaction={handleHardDeleteTransaction}
              />
            )}

            {activeTab === 'snapshots' && (
              <SnapshotsMatrixScreen
                accounts={accounts}
                holdings={holdings}
                monthlySnapshots={monthlySnapshots}
                accountSnapshots={accountSnapshots}
                holdingSnapshots={holdingSnapshots}
                transactions={transactions}
                currency={currency}
                onSaveAccountSnapshot={handleSaveAccountSnapshot}
                onSaveEtfSnapshot={handleSaveEtfSnapshot}
                onSaveBatchCheckIn={handleSaveBatchCheckIn}
                onAddAccount={handleAddAccount}
                onAddEtf={handleAddEtf}
              />
            )}

            {activeTab === 'insights' && (
              <InsightsScreen
                transactions={transactions}
                categories={categories}
                monthlySnapshots={monthlySnapshots}
                settings={settings}
                onSaveSetting={handleSaveSetting}
                accounts={accounts}
                holdings={holdings}
                accountSnapshots={accountSnapshots}
                holdingSnapshots={holdingSnapshots}
                quoteCache={quoteCache}
                privacyMask={privacyMask}
              />
            )}

            {activeTab === 'vault' && (
              <VaultScreen
                storageBackend={storageBackend}
                theme={theme}
                onThemeChange={setTheme}
                settings={settings}
                onSaveSetting={handleSaveSetting}
                categories={categories}
                accounts={accounts}
                holdings={holdings}
                transactions={transactions}
                monthlySnapshots={monthlySnapshots}
                accountSnapshots={accountSnapshots}
                holdingSnapshots={holdingSnapshots}
                quoteCache={quoteCache}
                syncState={syncState}
                backupManager={backupManager}
                onConnectDrive={(clientId) =>
                  syncOrchestrator.connectDrive(clientId)
                }
                onPickDriveFile={async (apiKey) => {
                  await syncOrchestrator.pickDriveFile({ apiKey, mode: 'file' });
                }}
                onSyncNow={async () => {
                  await syncOrchestrator.syncNow();
                }}
                onOpenConflicts={() => setConflictModalOpen(true)}
                onRefreshQuotes={handleRefreshQuotes}
                onLockApp={() => {
                  setPinSessionUnlocked(false);
                  setPinUnlocked(false);
                }}
                onDataReload={loadAllData}
              />
            )}
          </>
        )}
      </AppSidebar>

      {/* Global Quick-Add / Edit Transaction Modal */}
      <QuickAddTransactionModal
        open={quickAddOpen}
        onClose={() => {
          setQuickAddOpen(false);
          setEditingTx(null);
        }}
        categories={categories}
        transactions={transactions}
        currency={currency}
        initialTransaction={editingTx}
        initialSplits={editingSplits}
        onSubmit={handleSubmitTransaction}
        onDelete={handleDeleteTransaction}
        onCreateCategory={handleCreateCategory}
      />

      {/* Category Management Modal */}
      <ManageCategoriesModal
        open={manageCategoriesOpen}
        onClose={() => setManageCategoriesOpen(false)}
        categories={categories}
        onCreateCategory={handleCreateCategory}
        onToggleArchiveCategory={handleToggleArchiveCategory}
      />

      {/* Home Onboarding Modals */}
      <AddAccountModal
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
        defaultCurrency={settings.currency_code || 'EUR'}
        onSubmit={handleAddAccount}
      />

      <AddEtfModal
        open={addEtfOpen}
        onClose={() => setAddEtfOpen(false)}
        defaultCurrency={settings.currency_code || 'EUR'}
        existingPortfolioGroups={existingPortfolioGroups}
        onSubmit={handleAddEtf}
      />

      {/* Smart Row-Level Sync Conflict Resolution Modal */}
      <BottomSheetOrModal
        open={conflictModalOpen && syncState.conflicts.length > 0}
        onClose={() => setConflictModalOpen(false)}
        title={`Resolve Sync Conflicts (${syncState.conflicts.length})`}
      >
        <div className="space-y-4">
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            The following records were edited on both this device and Google
            Drive since your last sync. Choose which version to keep.
          </p>
          <div className="max-h-80 overflow-y-auto space-y-3 pr-1">
            {syncState.conflicts.map((conflict) => {
              const choice = conflictChoices[conflict.rowId] ?? 'local';
              return (
                <div
                  key={`${conflict.table}-${conflict.rowId}`}
                  className="rounded-xl p-3 bg-surface-muted-light dark:bg-surface-muted-dark space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>
                      {conflict.table} · {conflict.rowId.slice(0, 8)}…
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="rounded-lg p-2 bg-surface-light dark:bg-surface-dark border border-black/5 dark:border-white/5">
                      <div className="font-semibold mb-1">This Device</div>
                      <pre className="text-[10px] overflow-x-auto whitespace-pre-wrap break-all opacity-80">
                        {JSON.stringify(conflict.localRow, null, 2)}
                      </pre>
                    </div>
                    <div className="rounded-lg p-2 bg-surface-light dark:bg-surface-dark border border-black/5 dark:border-white/5">
                      <div className="font-semibold mb-1">Google Drive</div>
                      <pre className="text-[10px] overflow-x-auto whitespace-pre-wrap break-all opacity-80">
                        {JSON.stringify(conflict.remoteRow, null, 2)}
                      </pre>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {(['local', 'remote', ...(conflict.table === 'transactions' ? ['both'] : [])] as ConflictResolutionChoice[]).map(
                      (opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setConflictChoices((prev) => ({
                              ...prev,
                              [conflict.rowId]: opt,
                            }))
                          }
                          className={[
                            'rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer',
                            choice === opt
                              ? 'bg-sage-mint text-white'
                              : 'bg-surface-light dark:bg-surface-dark',
                          ].join(' ')}
                        >
                          {opt === 'local'
                            ? 'Keep This Device'
                            : opt === 'remote'
                              ? 'Keep Google Drive'
                              : 'Keep Both'}
                        </button>
                      ),
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConflictModalOpen(false)}
              className="rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              Later
            </button>
            <button
              type="button"
              onClick={() => void handleResolveAllConflicts()}
              className="rounded-full px-5 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
            >
              Apply Resolutions
            </button>
          </div>
        </div>
      </BottomSheetOrModal>
      <PwaUpdateBanner />
    </div>
  );
}

export default App;
