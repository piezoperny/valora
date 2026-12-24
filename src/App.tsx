import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CloudOff, Fingerprint, X } from 'lucide-react';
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
  ToastHost,
  ValoraLogo,
  ValoraWordmark,
  type ToastItem,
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
import { PortfolioScreen } from './screens/PortfolioScreen';
const LedgerScreen = React.lazy(() =>
  import('./screens/LedgerScreen').then((m) => ({ default: m.LedgerScreen })),
);
const SnapshotsMatrixScreen = React.lazy(() =>
  import('./screens/SnapshotsMatrixScreen').then((m) => ({
    default: m.SnapshotsMatrixScreen,
  })),
);
const InsightsScreen = React.lazy(() =>
  import('./screens/InsightsScreen').then((m) => ({ default: m.InsightsScreen })),
);
const VaultScreen = React.lazy(() =>
  import('./screens/VaultScreen').then((m) => ({ default: m.VaultScreen })),
);
import { computeSnapshotAfterTrade } from './domain/portfolio';
import type { HoldingTrade } from './types/models';
import { RetireEntityModal } from './components/forms';
import type { LogTradePayload } from './components/forms/LogTradeModal';
import {
  getStoredPinHash,
  isPinEnabled,
  isPinSessionUnlocked,
  setPinSessionUnlocked,
  verifyPin,
} from './security/pinLock';
import { getStoredCredentialId, verifyBiometricLock } from './security/webAuthn';
import {
  AUTO_SYNC_STORAGE_KEY,
  getStoredClientId,
  hasRefreshToken,
  isTokenValid,
  syncOrchestrator,
  type SyncState,
} from './sync';

export type NavTab = 'home' | 'ledger' | 'portfolio' | 'snapshots' | 'insights' | 'vault';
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

  const color = isDark ? '#111312' : '#FAF8F5';
  const metaThemes = document.querySelectorAll('meta[name="theme-color"]');
  metaThemes.forEach((meta) => {
    meta.setAttribute('content', color);
  });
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

const ConflictRowSummary: React.FC<{
  table: string;
  row: Record<string, unknown>;
  updatedAtMs: number;
  currency: string;
}> = ({ table, row, updatedAtMs, currency }) => {
  const modifiedLabel = updatedAtMs
    ? new Date(updatedAtMs).toLocaleString()
    : 'Unknown';
  const isDeleted = row.deleted_at_ms !== null && row.deleted_at_ms !== undefined;

  const lines: { label: string; value: string }[] = [];
  if (table === 'transactions') {
    if (row.date) lines.push({ label: 'Date', value: String(row.date) });
    if (row.amount !== undefined) {
      const amt = Number(row.amount);
      lines.push({
        label: 'Amount',
        value: Number.isFinite(amt) ? `${currency}${amt.toFixed(2)}` : String(row.amount),
      });
    }
    const cat = [row.primary_category, row.secondary_category]
      .filter(Boolean)
      .join(' · ');
    if (cat) lines.push({ label: 'Category', value: cat });
    if (row.notes) lines.push({ label: 'Notes', value: String(row.notes) });
  } else if (table === 'account_snapshots') {
    if (row.year_month) lines.push({ label: 'Month', value: String(row.year_month) });
    if (row.balance !== undefined) {
      lines.push({ label: 'Balance', value: `${currency}${Number(row.balance).toFixed(2)}` });
    }
  } else if (table === 'holding_snapshots') {
    if (row.year_month) lines.push({ label: 'Month', value: String(row.year_month) });
    if (row.shares !== undefined) lines.push({ label: 'Shares', value: String(row.shares) });
    if (row.unit_price !== undefined) {
      lines.push({ label: 'Price', value: `${currency}${Number(row.unit_price).toFixed(2)}` });
    }
  } else if (table === 'accounts' || table === 'holdings') {
    if (row.name) lines.push({ label: 'Name', value: String(row.name) });
    if (row.symbol) lines.push({ label: 'Symbol', value: String(row.symbol) });
    if (row.group_type) lines.push({ label: 'Group', value: String(row.group_type) });
    if (row.currency) lines.push({ label: 'Currency', value: String(row.currency) });
  } else {
    for (const [k, v] of Object.entries(row)) {
      if (k === 'id' || k === 'updated_at_ms' || k === 'created_at_ms' || k === 'deleted_at_ms') {
        continue;
      }
      if (v !== null && v !== undefined && String(v) !== '') {
        lines.push({ label: k, value: String(v) });
      }
    }
  }

  return (
    <div className="space-y-1 text-[11px]">
      {isDeleted && (
        <span className="inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold bg-coral/15 text-coral">
          Deleted
        </span>
      )}
      {lines.slice(0, 6).map((item) => (
        <div key={item.label} className="flex items-baseline justify-between gap-2">
          <span className="text-ink-muted-light dark:text-ink-muted-dark shrink-0">
            {item.label}
          </span>
          <span className="font-medium text-right break-words min-w-0">
            {item.value}
          </span>
        </div>
      ))}
      <div className="pt-1 border-t border-black/[0.05] dark:border-white/[0.06] flex items-baseline justify-between gap-2 text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
        <span>Modified</span>
        <span className="tabular-nums">{modifiedLabel}</span>
      </div>
    </div>
  );
};

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [pendingCheckInYm, setPendingCheckInYm] = useState<string | null>(null);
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
  const [holdingTrades, setHoldingTrades] = useState<HoldingTrade[]>([]);
  const [retireTarget, setRetireTarget] = useState<{
    kind: 'account' | 'holding';
    entity: Account | Holding;
  } | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [syncMeta, setSyncMeta] = useState<Record<string, string>>({});
  const [restoreSyncBusy, setRestoreSyncBusy] = useState(false);
  const [restoreSyncError, setRestoreSyncError] = useState<string | null>(null);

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
  const [txModalMode, setTxModalMode] = useState<'create' | 'edit' | 'duplicate'>('create');
  const [manageCategoriesOpen, setManageCategoriesOpen] = useState(false);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [addEtfOpen, setAddEtfOpen] = useState(false);
  const [toast, setToast] = useState<ToastItem | null>(null);
  const toastSeqRef = useRef(0);

  const showToast = useCallback((item: Omit<ToastItem, 'id'>) => {
    toastSeqRef.current += 1;
    setToast({
      ...item,
      id: `toast-${toastSeqRef.current}-${Date.now()}`,
    });
  }, []);

  // Sync Orchestrator & Conflict Resolution Modal
  const [syncState, setSyncState] = useState<SyncState>(() =>
    syncOrchestrator.getSyncState(),
  );
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [conflictChoices, setConflictChoices] = useState<
    Record<string, ConflictResolutionChoice>
  >({});
  const [reconnectBannerDismissed, setReconnectBannerDismissed] = useState(false);
  const [conflictActionBusy, setConflictActionBusy] = useState(false);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const startupSyncAttemptedRef = useRef(false);
  const reloadSeqRef = useRef<Record<string, number>>({});

  // PIN / WebAuthn Lock Gate
  const [pinUnlocked, setPinUnlocked] = useState<boolean>(() =>
    isPinSessionUnlocked(),
  );
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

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
    const tableNames = [
      'categories',
      'category_budgets',
      'transactions',
      'accounts',
      'holdings',
      'holding_trades',
      'monthly_snapshots',
      'account_snapshots',
      'holding_snapshots',
      'financial_settings',
      '_sync_meta',
    ] as const;
    const expectedSeq: Record<string, number> = {};
    for (const t of tableNames) {
      const next = (reloadSeqRef.current[t] ?? 0) + 1;
      reloadSeqRef.current[t] = next;
      expectedSeq[t] = next;
    }

    const [
      cats,
      budgets,
      txs,
      accs,
      holds,
      mSnaps,
      aSnaps,
      hSnaps,
      hTrades,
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
      client.holdingTrades.list(),
      client.settings.getAll(),
      client.syncMeta.getAll(),
    ]);

    if (reloadSeqRef.current.categories === expectedSeq.categories) setCategories(cats);
    if (reloadSeqRef.current.category_budgets === expectedSeq.category_budgets) setCategoryBudgets(budgets);
    if (reloadSeqRef.current.transactions === expectedSeq.transactions) setTransactions(txs);
    if (reloadSeqRef.current.accounts === expectedSeq.accounts) setAccounts(accs);
    if (reloadSeqRef.current.holdings === expectedSeq.holdings) setHoldings(holds);
    if (reloadSeqRef.current.monthly_snapshots === expectedSeq.monthly_snapshots) setMonthlySnapshots(mSnaps);
    if (reloadSeqRef.current.account_snapshots === expectedSeq.account_snapshots) setAccountSnapshots(aSnaps);
    if (reloadSeqRef.current.holding_snapshots === expectedSeq.holding_snapshots) setHoldingSnapshots(hSnaps);
    if (reloadSeqRef.current.holding_trades === expectedSeq.holding_trades) setHoldingTrades(hTrades);
    if (reloadSeqRef.current.financial_settings === expectedSeq.financial_settings) setSettings(allSettings);
    if (reloadSeqRef.current._sync_meta === expectedSeq._sync_meta) setSyncMeta(allSyncMeta);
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

      const nextSeq = (table: string): number => {
        const next = (reloadSeqRef.current[table] ?? 0) + 1;
        reloadSeqRef.current[table] = next;
        return next;
      };

      if (unique.has('categories')) {
        const seq = nextSeq('categories');
        tasks.push(
          client.categories
            .list({ includeArchived: true })
            .then((rows) => {
              if (reloadSeqRef.current.categories === seq) setCategories(rows);
            }),
        );
      }
      if (unique.has('category_budgets')) {
        const seq = nextSeq('category_budgets');
        tasks.push(
          client.categoryBudgets.list().then((rows) => {
            if (reloadSeqRef.current.category_budgets === seq) setCategoryBudgets(rows);
          }),
        );
      }
      if (unique.has('transactions')) {
        const seq = nextSeq('transactions');
        tasks.push(
          client.transactions
            .list({ includeDeleted: true })
            .then((rows) => {
              if (reloadSeqRef.current.transactions === seq) setTransactions(rows);
            }),
        );
      }
      if (unique.has('accounts')) {
        const seq = nextSeq('accounts');
        tasks.push(
          client.accounts.list({ includeArchived: true }).then((rows) => {
            if (reloadSeqRef.current.accounts === seq) setAccounts(rows);
          }),
        );
      }
      if (unique.has('holdings')) {
        const seq = nextSeq('holdings');
        tasks.push(
          client.holdings.list({ includeArchived: true }).then((rows) => {
            if (reloadSeqRef.current.holdings === seq) setHoldings(rows);
          }),
        );
      }
      if (unique.has('holding_trades')) {
        const seq = nextSeq('holding_trades');
        tasks.push(
          client.holdingTrades.list().then((rows) => {
            if (reloadSeqRef.current.holding_trades === seq) setHoldingTrades(rows);
          }),
        );
      }
      if (unique.has('monthly_snapshots')) {
        const seq = nextSeq('monthly_snapshots');
        tasks.push(
          client.snapshots.listMonthly().then((rows) => {
            if (reloadSeqRef.current.monthly_snapshots === seq) setMonthlySnapshots(rows);
          }),
        );
      }
      if (unique.has('account_snapshots')) {
        const seq = nextSeq('account_snapshots');
        tasks.push(
          client.snapshots.listAccountSnapshots().then((rows) => {
            if (reloadSeqRef.current.account_snapshots === seq) setAccountSnapshots(rows);
          }),
        );
      }
      if (unique.has('holding_snapshots')) {
        const seq = nextSeq('holding_snapshots');
        tasks.push(
          client.snapshots.listHoldingSnapshots().then((rows) => {
            if (reloadSeqRef.current.holding_snapshots === seq) setHoldingSnapshots(rows);
          }),
        );
      }
      if (unique.has('financial_settings')) {
        const seq = nextSeq('financial_settings');
        tasks.push(
          client.settings.getAll().then((rows) => {
            if (reloadSeqRef.current.financial_settings === seq) setSettings(rows);
          }),
        );
      }
      if (unique.has('_sync_meta')) {
        const seq = nextSeq('_sync_meta');
        tasks.push(
          client.syncMeta.getAll().then((rows) => {
            if (reloadSeqRef.current._sync_meta === seq) setSyncMeta(rows);
          }),
        );
      }

      await Promise.all(tasks);
    },
    [loadAllData],
  );

  // Initialize DB client, syncOrchestrator & subscribe to mutations
  useEffect(() => {
    let active = true;
    const client = getDbClient();
    let unsubMutate: (() => void) | null = null;

    syncOrchestrator.setBeforeMutateLocalDbHandler(async () => {
      await backupManager.runPreSyncBackup();
    });

    client
      .init()
      .then(async (backend) => {
        if (!active) return;
        setStorageBackend(backend);

        // One-time Local Storage Hydration for synced UI settings
        try {
          const existingSettings = await client.settings.getAll();
          const legacyMigrations: Array<[string, string]> = [
            ['valora_dashboard_layout_v1', 'dashboard_layout_json'],
            ['valora_ledger_saved_views_v1', 'ledger_saved_views_json'],
            ['valora_pivot_views_v1', 'pivot_saved_views_json'],
          ];
          for (const [lsKey, dbKey] of legacyMigrations) {
            const raw = localStorage.getItem(lsKey);
            if (raw && !existingSettings[dbKey]) {
              await client.settings.set(dbKey, raw);
            }
            if (raw !== null) {
              localStorage.removeItem(lsKey);
            }
          }
        } catch {
          // Ignore hydration errors so DB init never fails
        }

        await loadAllData();
        await syncOrchestrator.init();
        if (!active) return;

        unsubMutate = client.onMutate((changedTables) => {
          void reloadChangedTables(changedTables);
          if (changedTables.some((t) => t !== '_sync_meta')) {
            backupManager.notifyMutation();
          }
        });
        setDbReady(true);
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

    let lastLoadedSyncAt: number | null = null;
    const unsubSync = syncOrchestrator.subscribeSyncState((next) => {
      setSyncState(next);
      if (next.status !== 'NEEDS_RECONNECT') {
        setReconnectBannerDismissed(false);
      }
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
      unsubMutate?.();
      unsubSync();
      syncOrchestrator.setBeforeMutateLocalDbHandler(undefined);
    };
  }, [loadAllData, reloadChangedTables, backupManager]);

  // Schedule post-ready GFS backup 3s after DB ready
  useEffect(() => {
    if (!dbReady) return;
    return backupManager.schedulePostReadyBackup(3000);
  }, [dbReady, backupManager]);

  // Auto-sync once on app open (after DB ready & PIN unlocked)
  useEffect(() => {
    if (!dbReady || !pinUnlocked || startupSyncAttemptedRef.current) return;
    startupSyncAttemptedRef.current = true;
    let autoSyncEnabled = true;
    try {
      autoSyncEnabled = localStorage.getItem(AUTO_SYNC_STORAGE_KEY) !== '0';
    } catch {
      autoSyncEnabled = true;
    }
    if (!autoSyncEnabled) return;
    const state = syncOrchestrator.getSyncState();
    if (
      state.driveFileId &&
      navigator.onLine !== false &&
      (isTokenValid() || hasRefreshToken())
    ) {
      void syncOrchestrator.syncNow();
    }
  }, [dbReady, pinUnlocked]);

  // Desktop keyboard shortcuts: 'N' -> Quick-Add, '/' -> focus Ledger search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!dbReady || !pinUnlocked) return;
      if (
        quickAddOpen ||
        manageCategoriesOpen ||
        addAccountOpen ||
        addEtfOpen ||
        conflictModalOpen ||
        Boolean(retireTarget) ||
        Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))
      ) {
        return;
      }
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
        setTxModalMode('create');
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
  }, [
    dbReady,
    pinUnlocked,
    quickAddOpen,
    manageCategoriesOpen,
    addAccountOpen,
    addEtfOpen,
    conflictModalOpen,
    retireTarget,
  ]);

  const currency = settings.currency_symbol || '€';

  const syncPillState: SidebarSyncPillState = useMemo(() => {
    if (!isOnline || syncState.status === 'OFFLINE') return 'offline';
    if (syncState.status === 'SYNCING') return 'syncing';
    if (syncState.status === 'CONFLICT') return 'conflict';
    if (syncState.status === 'NEEDS_RECONNECT') return 'reconnect';
    if (syncState.status === 'UNLINKED' || !syncState.driveFileId) return 'unlinked';
    return 'synced';
  }, [isOnline, syncState.status, syncState.driveFileId]);

  const handleSyncPillClick = useCallback(() => {
    if (syncState.status === 'CONFLICT') {
      setConflictError(null);
      setConflictModalOpen(true);
      return;
    }
    if (syncState.status === 'UNLINKED' || !syncState.driveFileId) {
      setActiveTab('vault');
      return;
    }
    if (syncState.status === 'NEEDS_RECONNECT') {
      const clientId = getStoredClientId();
      if (clientId) {
        void syncOrchestrator.connectDrive(clientId).catch(() => {
          // Error state is surfaced via syncState.error
        });
      } else {
        setActiveTab('vault');
      }
      return;
    }
    if (syncState.status === 'SYNCED') {
      void syncOrchestrator.syncNow();
      return;
    }
    if (syncState.status === 'OFFLINE') {
      setActiveTab('vault');
    }
  }, [syncState.status, syncState.driveFileId]);

  const handleUnlockWithPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlockBusy) return;
    setPinError(null);
    setUnlockBusy(true);
    try {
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
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Failed to verify PIN.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleUnlockWithBiometric = async () => {
    if (unlockBusy) return;
    setPinError(null);
    setUnlockBusy(true);
    try {
      const ok = await verifyBiometricLock();
      if (ok) {
        setPinSessionUnlocked(true);
        setPinUnlocked(true);
      } else {
        setPinError('Biometric verification failed.');
      }
    } catch (err) {
      setPinError(
        err instanceof Error ? err.message : 'Biometric verification failed.',
      );
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleResolveAllConflicts = async () => {
    if (conflictActionBusy) return;
    setConflictError(null);
    setConflictActionBusy(true);
    try {
      const resolutions: RowConflict[] = syncState.conflicts.map((c) => ({
        ...c,
        resolution: conflictChoices[`${c.table}::${c.rowId}`] ?? 'local',
      }));
      await syncOrchestrator.resolveConflicts(resolutions);
      setConflictModalOpen(false);
      setConflictChoices({});
    } catch (err) {
      setConflictError(
        err instanceof Error
          ? err.message
          : 'Failed to apply conflict resolutions.',
      );
    } finally {
      setConflictActionBusy(false);
    }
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
          sql: `UPDATE transactions
                SET deleted_at_ms = ?, updated_at_ms = ?
                WHERE parent_tx_id = ? AND deleted_at_ms IS NULL`,
          bind: [now, now, parentId],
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
      showToast({
        message: 'Transaction updated',
        tone: 'success',
      });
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
      showToast({
        message: payload.id ? 'Split transaction updated' : 'Split transaction saved',
        tone: 'success',
      });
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
      showToast({
        message:
          payload.type === 'deposit' ? 'Income saved' : 'Expense saved',
        tone: 'success',
      });
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    const client = getDbClient();
    await client.transactions.softDelete(id);
    showToast({
      message: 'Moved to Trash',
      tone: 'danger',
      actionLabel: 'Undo',
      onAction: async () => {
        await client.transactions.restore(id);
        showToast({ message: 'Transaction restored', tone: 'success' });
      },
    });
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
    showToast({
      message: `Imported ${rows.length} ${rows.length === 1 ? 'transaction' : 'transactions'}`,
      tone: 'success',
    });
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
    const idSet = new Set(ids);
    const previousRows = transactions
      .filter((t) => idSet.has(t.id) && t.type !== 'split_parent')
      .map((t) => ({
        id: t.id,
        category_id: t.category_id,
        primary_category: t.primary_category,
        secondary_category: t.secondary_category,
      }));
    const client = getDbClient();
    const now = Date.now();
    const statements = ids.map((id) => ({
      sql: `UPDATE transactions
            SET category_id = ?, primary_category = ?, secondary_category = ?, updated_at_ms = ?
            WHERE id = ? AND type != 'split_parent'`,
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
    const count = previousRows.length || ids.length;
    showToast({
      message:
        count === 1
          ? `Category set to ${category.primary_category}`
          : `Updated category for ${count} transactions`,
      tone: 'success',
      actionLabel: previousRows.length > 0 ? 'Undo' : undefined,
      onAction:
        previousRows.length > 0
          ? async () => {
              const undoNow = Date.now();
              await client.executeBatch(
                previousRows.map((prev) => ({
                  sql: `UPDATE transactions
                        SET category_id = ?, primary_category = ?, secondary_category = ?, updated_at_ms = ?
                        WHERE id = ? AND type != 'split_parent'`,
                  bind: [
                    prev.category_id,
                    prev.primary_category,
                    prev.secondary_category,
                    undoNow,
                    prev.id,
                  ],
                })),
              );
              await client.syncMeta.setLocalDirty(true);
            }
          : undefined,
    });
  };

  const handleBulkToggleExclude = async (ids: string[], exclude: boolean) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const previousRows = transactions
      .filter((t) => idSet.has(t.id))
      .map((t) => ({
        id: t.id,
        exclude_from_stats: t.exclude_from_stats,
      }));
    const client = getDbClient();
    const now = Date.now();
    const statements = ids.map((id) => ({
      sql: `UPDATE transactions
            SET exclude_from_stats = ?, updated_at_ms = ?
            WHERE id = ? OR parent_tx_id = ?`,
      bind: [exclude ? 1 : 0, now, id, id],
    }));
    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
    showToast({
      message: exclude
        ? `Excluded ${ids.length} ${ids.length === 1 ? 'transaction' : 'transactions'} from stats`
        : `Included ${ids.length} ${ids.length === 1 ? 'transaction' : 'transactions'} in stats`,
      tone: 'default',
      actionLabel: previousRows.length > 0 ? 'Undo' : undefined,
      onAction:
        previousRows.length > 0
          ? async () => {
              const undoNow = Date.now();
              await client.executeBatch(
                previousRows.map((prev) => ({
                  sql: `UPDATE transactions
                        SET exclude_from_stats = ?, updated_at_ms = ?
                        WHERE id = ? OR parent_tx_id = ?`,
                  bind: [prev.exclude_from_stats, undoNow, prev.id, prev.id],
                })),
              );
              await client.syncMeta.setLocalDirty(true);
            }
          : undefined,
    });
  };

  const handleBulkMoveToTrash = async (ids: string[]) => {
    if (ids.length === 0) return;
    const client = getDbClient();
    const now = Date.now();
    const statements = ids.map((id) => ({
      sql: `UPDATE transactions
            SET deleted_at_ms = ?, updated_at_ms = ?
            WHERE id = ? OR parent_tx_id = ?`,
      bind: [now, now, id, id],
    }));
    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
    showToast({
      message: `Moved ${ids.length} ${ids.length === 1 ? 'transaction' : 'transactions'} to Trash`,
      tone: 'danger',
      actionLabel: 'Undo',
      onAction: async () => {
        const undoNow = Date.now();
        await client.executeBatch(
          ids.map((id) => ({
            sql: `UPDATE transactions
                  SET deleted_at_ms = NULL, updated_at_ms = ?
                  WHERE id = ? OR parent_tx_id = ?`,
            bind: [undoNow, id, id],
          })),
        );
        await client.syncMeta.setLocalDirty(true);
        showToast({
          message: `Restored ${ids.length} ${ids.length === 1 ? 'transaction' : 'transactions'}`,
          tone: 'success',
        });
      },
    });
  };

  const handleSaveAccountSnapshot = async (
    yearMonth: string,
    accountId: string,
    balance: number,
  ) => {
    const client = getDbClient();
    await client.snapshots.upsertAccountSnapshot(yearMonth, accountId, balance);
  };

  const handleDeleteAccountSnapshot = async (
    yearMonth: string,
    accountId: string,
  ) => {
    const client = getDbClient();
    await client.snapshots.softDeleteAccountSnapshot(yearMonth, accountId);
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
    const now = Date.now();
    const statements: { sql: string; bind: (string | number | null)[] }[] = [
      {
        sql: `INSERT INTO monthly_snapshots
                (id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, NULL, NULL, '', ?, NULL)
              ON CONFLICT(year_month) DO UPDATE SET
                deleted_at_ms = NULL,
                updated_at_ms = CASE WHEN monthly_snapshots.deleted_at_ms IS NOT NULL THEN excluded.updated_at_ms ELSE monthly_snapshots.updated_at_ms END`,
        bind: [payload.yearMonth, payload.yearMonth, now],
      },
    ];

    for (const acc of payload.accounts) {
      statements.push({
        sql: `INSERT INTO account_snapshots
                (id, year_month, account_id, balance, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, NULL)
              ON CONFLICT(year_month, account_id) DO UPDATE SET
                balance = excluded.balance,
                updated_at_ms = excluded.updated_at_ms,
                deleted_at_ms = NULL`,
        bind: [
          `${payload.yearMonth}:${acc.accountId}`,
          payload.yearMonth,
          acc.accountId,
          acc.balance,
          now,
        ],
      });
    }

    for (const etf of payload.etfs) {
      statements.push({
        sql: `INSERT INTO holding_snapshots
                (id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, NULL)
              ON CONFLICT(year_month, holding_id) DO UPDATE SET
                shares = excluded.shares,
                unit_price = excluded.unit_price,
                updated_at_ms = excluded.updated_at_ms,
                deleted_at_ms = NULL`,
        bind: [
          `${payload.yearMonth}:${etf.holdingId}`,
          payload.yearMonth,
          etf.holdingId,
          etf.shares,
          etf.unitPrice,
          now,
        ],
      });
    }

    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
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

  const handleReorderCategoryBudgets = async (orderedIds: string[]) => {
    const client = getDbClient();
    await client.categoryBudgets.reorder(orderedIds);
  };

  const handleUpdateAccountMetadata = async (
    accountId: string,
    metadataJson: string,
  ) => {
    const client = getDbClient();
    await client.accounts.update(accountId, { metadata_json: metadataJson });
  };

  const handleUpdateHoldingMetadata = async (
    holdingId: string,
    metadataJson: string,
  ) => {
    const client = getDbClient();
    await client.holdings.update(holdingId, { metadata_json: metadataJson });
  };

  const syncHoldingSnapshotsFromTrades = async (
    holdingId: string,
    fromYearMonth: string,
  ) => {
    const client = getDbClient();
    const [freshTrades, freshSnapshots] = await Promise.all([
      client.holdingTrades.list(),
      client.snapshots.listHoldingSnapshots(),
    ]);
    const holdingSnaps = freshSnapshots.filter(
      (s) => s.holding_id === holdingId && s.deleted_at_ms === null,
    );
    const affectedMonths = Array.from(
      new Set([
        fromYearMonth,
        ...holdingSnaps
          .map((s) => s.year_month)
          .filter((ym) => ym >= fromYearMonth),
      ]),
    ).sort((a, b) => a.localeCompare(b));

    let runningSnapshots = freshSnapshots;
    for (const ym of affectedMonths) {
      const snapPayload = computeSnapshotAfterTrade({
        holdingId,
        yearMonth: ym,
        existingSnapshots: runningSnapshots,
        tradesInMonth: freshTrades.filter(
          (t) =>
            t.holding_id === holdingId &&
            t.date.startsWith(ym) &&
            t.deleted_at_ms === null,
        ),
      });
      const updated = await client.snapshots.upsertHoldingSnapshot(
        snapPayload.year_month,
        snapPayload.holding_id,
        snapPayload.shares,
        snapPayload.unit_price,
      );
      runningSnapshots = [
        ...runningSnapshots.filter(
          (s) => !(s.holding_id === holdingId && s.year_month === ym),
        ),
        updated,
      ];
    }
  };

  const handleLogTrade = async (payload: LogTradePayload) => {
    const client = getDbClient();
    const newYm = payload.date.slice(0, 7);
    let oldYm = newYm;
    let oldHoldingId = payload.holding_id;

    if (payload.id) {
      const freshTrades = await client.holdingTrades.list();
      const existingTrade = freshTrades.find((t) => t.id === payload.id);
      if (existingTrade) {
        oldYm = existingTrade.date.slice(0, 7);
        oldHoldingId = existingTrade.holding_id;
      }
      await client.holdingTrades.update(payload.id, {
        holding_id: payload.holding_id,
        date: payload.date,
        type: payload.type,
        shares: payload.shares,
        unit_price: payload.unit_price,
        fees: payload.fees,
        notes: payload.notes,
      });
    } else {
      await client.holdingTrades.create({
        holding_id: payload.holding_id,
        date: payload.date,
        type: payload.type,
        shares: payload.shares,
        unit_price: payload.unit_price,
        fees: payload.fees,
        notes: payload.notes,
      });
    }

    if (oldHoldingId !== payload.holding_id) {
      await syncHoldingSnapshotsFromTrades(oldHoldingId, oldYm);
      await syncHoldingSnapshotsFromTrades(payload.holding_id, newYm);
    } else {
      const startYm = oldYm < newYm ? oldYm : newYm;
      await syncHoldingSnapshotsFromTrades(payload.holding_id, startYm);
    }
  };

  const handleDeleteTrade = async (tradeId: string) => {
    const client = getDbClient();
    const target = holdingTrades.find((t) => t.id === tradeId);
    await client.holdingTrades.softDelete(tradeId);
    if (target) {
      await syncHoldingSnapshotsFromTrades(
        target.holding_id,
        target.date.slice(0, 7),
      );
    }
  };

  const handleUpdateHoldingPrice = async (
    holdingId: string,
    yearMonth: string,
    unitPrice: number,
  ) => {
    const client = getDbClient();
    const [freshSnapshots, freshHoldings] = await Promise.all([
      client.snapshots.listHoldingSnapshots(),
      client.holdings.list({ includeArchived: true }),
    ]);
    const existing = freshSnapshots.find(
      (s) =>
        s.holding_id === holdingId &&
        s.year_month === yearMonth &&
        s.deleted_at_ms === null,
    );
    let shares = existing?.shares ?? 0;
    if (!existing) {
      const prior = freshSnapshots
        .filter(
          (s) =>
            s.holding_id === holdingId &&
            s.deleted_at_ms === null &&
            s.year_month <= yearMonth,
        )
        .sort((a, b) => b.year_month.localeCompare(a.year_month))[0];
      shares = prior?.shares ?? 0;
    }
    await client.snapshots.upsertHoldingSnapshot(
      yearMonth,
      holdingId,
      shares,
      unitPrice,
    );
    const holding = freshHoldings.find((h) => h.id === holdingId);
    if (holding) {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(holding.metadata_json || '{}') as Record<string, unknown>;
      } catch {
        meta = {};
      }
      await client.holdings.update(holdingId, {
        metadata_json: JSON.stringify({
          ...meta,
          manualUnitPrice: unitPrice,
          manualPriceUpdatedAt: new Date().toISOString(),
        }),
      });
    }
  };

  const handleCreateCategory = async (
    input: CreateCategoryInput,
  ): Promise<Category> => {
    const client = getDbClient();
    const created = await client.categories.create(input);
    await reloadChangedTables(['categories']);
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
          <ValoraLogo size={48} variant="tile" className="mx-auto" />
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
              disabled={unlockBusy}
              className="w-full text-center tracking-widest rounded-xl px-4 py-2.5 text-base bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
            />
            {pinError && <p className="text-xs text-coral">{pinError}</p>}
            <button
              type="submit"
              disabled={unlockBusy}
              className="w-full rounded-full py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark disabled:opacity-50 cursor-pointer"
            >
              {unlockBusy ? 'Unlocking…' : 'Unlock'}
            </button>
          </form>
          {hasBio && (
            <button
              type="button"
              disabled={unlockBusy}
              onClick={() => void handleUnlockWithBiometric()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-full py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark disabled:opacity-50 cursor-pointer"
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
          setTxModalMode('create');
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
        lastSyncedAtMs={syncState.lastSyncedAtMs}
        onSyncPillClick={handleSyncPillClick}
        storageBackend={storageBackend}
      >
        {!dbReady ? (
          <div className="py-20 text-center text-sm text-ink-muted-light dark:text-ink-muted-dark">
            Initializing local SQLite vault…
          </div>
        ) : (
          <>
            {syncState.syncPausedReason === 'restore' && (
              <div
                data-testid="restore-sync-paused-banner"
                role="status"
                className="mb-4 rounded-2xl px-4 py-3 bg-amber-pastel/12 border border-amber-pastel/35 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <CloudOff className="w-4 h-4 text-amber-pastel shrink-0" />
                    <span className="font-medium text-ink-light dark:text-ink-dark">
                      Restored local database — Google Drive auto-sync is paused so cloud data won&apos;t overwrite your restore.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={restoreSyncBusy}
                      data-testid="restore-banner-force-push-btn"
                      onClick={async () => {
                        setRestoreSyncBusy(true);
                        setRestoreSyncError(null);
                        try {
                          await syncOrchestrator.forcePushToDrive();
                          await loadAllData();
                        } catch (err) {
                          setRestoreSyncError(
                            err instanceof Error
                              ? err.message
                              : 'Failed to push restored database to Google Drive.',
                          );
                        } finally {
                          setRestoreSyncBusy(false);
                        }
                      }}
                      className="rounded-full px-3 py-1 text-[11px] font-semibold bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {restoreSyncBusy ? 'Working…' : 'Push to Drive'}
                    </button>
                    <button
                      type="button"
                      disabled={restoreSyncBusy}
                      data-testid="restore-banner-unlink-btn"
                      onClick={async () => {
                        setRestoreSyncBusy(true);
                        setRestoreSyncError(null);
                        try {
                          await syncOrchestrator.unlinkDrive();
                          await loadAllData();
                        } catch (err) {
                          setRestoreSyncError(
                            err instanceof Error
                              ? err.message
                              : 'Failed to unlink Google Drive.',
                          );
                        } finally {
                          setRestoreSyncBusy(false);
                        }
                      }}
                      className="rounded-full px-3 py-1 text-[11px] font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] hover:opacity-85 transition-opacity cursor-pointer disabled:opacity-50"
                    >
                      Unlink Drive
                    </button>
                    <button
                      type="button"
                      disabled={restoreSyncBusy}
                      data-testid="restore-banner-resume-btn"
                      onClick={async () => {
                        setRestoreSyncBusy(true);
                        setRestoreSyncError(null);
                        try {
                          await syncOrchestrator.resumeSyncAfterRestore();
                          await loadAllData();
                        } catch (err) {
                          setRestoreSyncError(
                            err instanceof Error
                              ? err.message
                              : 'Failed to resume Google Drive sync.',
                          );
                        } finally {
                          setRestoreSyncBusy(false);
                        }
                      }}
                      className="rounded-full px-3 py-1 text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark cursor-pointer disabled:opacity-50"
                    >
                      Resume Sync
                    </button>
                  </div>
                </div>
                {restoreSyncError && (
                  <p role="alert" className="text-[11px] text-coral font-medium">
                    {restoreSyncError}
                  </p>
                )}
              </div>
            )}
            {syncState.status === 'NEEDS_RECONNECT' &&
              (syncState.pendingChanges || syncMeta.local_dirty === '1') &&
              isOnline &&
              !reconnectBannerDismissed && (
                <div
                  data-testid="reconnect-unsaved-banner"
                  className="mb-4 rounded-2xl px-4 py-2.5 bg-coral/12 border border-coral/30 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CloudOff className="w-4 h-4 text-coral shrink-0" />
                    <span className="font-medium">
                      You have unsaved local changes — reconnect Google Drive to sync.
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleSyncPillClick}
                      className="rounded-full px-3 py-1 text-[11px] font-semibold bg-coral text-white hover:opacity-90 cursor-pointer"
                    >
                      Reconnect &amp; Sync
                    </button>
                    <button
                      type="button"
                      aria-label="Dismiss reconnect notice"
                      onClick={() => setReconnectBannerDismissed(true)}
                      className="p-1 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            {activeTab === 'home' && (
              <HomeScreen
                monthlySnapshots={monthlySnapshots}
                accountSnapshots={accountSnapshots}
                holdingSnapshots={holdingSnapshots}
                holdingTrades={holdingTrades}
                transactions={transactions}
                accounts={accounts}
                holdings={holdings}
                categories={categories}
                categoryBudgets={categoryBudgets}
                settings={settings}
                privacyMask={privacyMask}
                onDataReload={loadAllData}
                onNavigate={setActiveTab}
                onStartMonthlyCheckIn={(ym) => {
                  setPendingCheckInYm(ym);
                  setActiveTab('snapshots');
                }}
                onAddTransaction={() => {
                  setTxModalMode('create');
                  setEditingTx(null);
                  setQuickAddOpen(true);
                }}
                onAddAccount={() => setAddAccountOpen(true)}
                onAddEtf={() => setAddEtfOpen(true)}
                onUpsertCategoryBudget={handleUpsertCategoryBudget}
                onReorderCategoryBudgets={handleReorderCategoryBudgets}
                onSaveSetting={handleSaveSetting}
              />
            )}

            <React.Suspense
              fallback={
                <div className="py-16 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
                  Loading view…
                </div>
              }
            >
              {activeTab === 'ledger' && (
                <LedgerScreen
                  transactions={transactions}
                  categories={categories}
                  settings={settings}
                  onSaveSetting={handleSaveSetting}
                  currency={currency}
                  privacyMask={privacyMask}
                  searchInputRef={ledgerSearchRef}
                  onAddTransaction={() => {
                    setTxModalMode('create');
                    setEditingTx(null);
                    setQuickAddOpen(true);
                  }}
                  onEditTransaction={(tx) => {
                    setTxModalMode('edit');
                    setEditingTx(tx);
                    setQuickAddOpen(true);
                  }}
                  onDuplicateTransaction={(tx) => {
                    setTxModalMode('duplicate');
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
                  onNotify={(message) => showToast({ message, tone: 'success' })}
                />
              )}

              {activeTab === 'portfolio' && (
                <PortfolioScreen
                  holdings={holdings}
                  holdingSnapshots={holdingSnapshots}
                  holdingTrades={holdingTrades}
                  currency={currency}
                  privacyMask={privacyMask}
                  onDisablePrivacyMask={() => setPrivacyMask(false)}
                  onLogTrade={handleLogTrade}
                  onDeleteTrade={handleDeleteTrade}
                  onUpdateHoldingPrice={handleUpdateHoldingPrice}
                  onOpenAddHolding={() => setAddEtfOpen(true)}
                  onRetireHolding={(h) =>
                    setRetireTarget({ kind: 'holding', entity: h })
                  }
                />
              )}

              {activeTab === 'snapshots' && (
                <SnapshotsMatrixScreen
                  accounts={accounts}
                  holdings={holdings}
                  monthlySnapshots={monthlySnapshots}
                  accountSnapshots={accountSnapshots}
                  holdingSnapshots={holdingSnapshots}
                  holdingTrades={holdingTrades}
                  transactions={transactions}
                  currency={currency}
                  privacyMask={privacyMask}
                  onDisablePrivacyMask={() => setPrivacyMask(false)}
                  onSaveAccountSnapshot={handleSaveAccountSnapshot}
                  onDeleteAccountSnapshot={handleDeleteAccountSnapshot}
                  onDeleteMonthlySnapshot={async (yearMonth) => {
                    await getDbClient().snapshots.softDeleteMonthly(yearMonth);
                    await loadAllData();
                  }}
                  onSaveEtfSnapshot={handleSaveEtfSnapshot}
                  onSaveBatchCheckIn={handleSaveBatchCheckIn}
                  onAddAccount={handleAddAccount}
                  onAddEtf={handleAddEtf}
                  onUpdateAccountMetadata={handleUpdateAccountMetadata}
                  onUpdateHoldingMetadata={handleUpdateHoldingMetadata}
                  initialOpenCheckInYm={pendingCheckInYm}
                  onConsumeInitialOpenCheckIn={() => setPendingCheckInYm(null)}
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
                  holdingTrades={holdingTrades}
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
                  holdingTrades={holdingTrades}
                  transactions={transactions}
                  monthlySnapshots={monthlySnapshots}
                  accountSnapshots={accountSnapshots}
                  holdingSnapshots={holdingSnapshots}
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
                  onOpenConflicts={() => {
                    setConflictError(null);
                    setConflictModalOpen(true);
                  }}
                  onLockApp={() => {
                    setPinSessionUnlocked(false);
                    setPinUnlocked(false);
                  }}
                  onUpdateAccountMetadata={handleUpdateAccountMetadata}
                  onUpdateHoldingMetadata={handleUpdateHoldingMetadata}
                  onUpdateHoldingPrice={handleUpdateHoldingPrice}
                  onDataReload={loadAllData}
                />
              )}
            </React.Suspense>

            {retireTarget && (
              <RetireEntityModal
                open={true}
                onClose={() => setRetireTarget(null)}
                entity={
                  retireTarget.kind === 'holding'
                    ? { kind: 'holding', holding: retireTarget.entity as Holding }
                    : { kind: 'account', account: retireTarget.entity as Account }
                }
                onSave={async (nextMetadataJson) => {
                  if (retireTarget.kind === 'holding') {
                    await handleUpdateHoldingMetadata(
                      retireTarget.entity.id,
                      nextMetadataJson,
                    );
                  } else {
                    await handleUpdateAccountMetadata(
                      retireTarget.entity.id,
                      nextMetadataJson,
                    );
                  }
                  setRetireTarget(null);
                }}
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
          setTxModalMode('create');
        }}
        categories={categories}
        transactions={transactions}
        currency={currency}
        privacyMask={privacyMask}
        settings={settings}
        onSaveSetting={handleSaveSetting}
        initialTransaction={editingTx}
        initialSplits={editingSplits}
        mode={txModalMode}
        onSubmit={handleSubmitTransaction}
        onDelete={handleDeleteTransaction}
        onDuplicate={(tx) => {
          setTxModalMode('duplicate');
          setEditingTx(tx);
        }}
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
        onClose={() => {
          setConflictError(null);
          setConflictModalOpen(false);
        }}
        title={`Resolve Sync Conflicts (${syncState.conflicts.length})`}
      >
        <div className="space-y-4">
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            The following records were edited on both this device and Google
            Drive since your last sync. Choose which version to keep (an
            automatic local backup was saved before merging).
          </p>
          {conflictError && (
            <p className="text-xs text-coral" role="alert">
              {conflictError}
            </p>
          )}
          <div className="max-h-80 overflow-y-auto space-y-3 pr-1">
            {syncState.conflicts.map((conflict) => {
              const choiceKey = `${conflict.table}::${conflict.rowId}`;
              const choice = conflictChoices[choiceKey] ?? 'local';
              return (
                <div
                  key={choiceKey}
                  className="rounded-xl p-3 bg-surface-muted-light dark:bg-surface-muted-dark space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>
                      {conflict.table.replace(/_/g, ' ')} · {conflict.rowId.slice(0, 8)}…
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="rounded-lg p-2.5 bg-surface-light dark:bg-surface-dark border border-black/5 dark:border-white/5">
                      <div className="font-semibold mb-1.5">This Device</div>
                      <ConflictRowSummary
                        table={conflict.table}
                        row={conflict.localRow}
                        updatedAtMs={conflict.localUpdatedAtMs}
                        currency={currency}
                      />
                    </div>
                    <div className="rounded-lg p-2.5 bg-surface-light dark:bg-surface-dark border border-black/5 dark:border-white/5">
                      <div className="font-semibold mb-1.5">Google Drive</div>
                      <ConflictRowSummary
                        table={conflict.table}
                        row={conflict.remoteRow}
                        updatedAtMs={conflict.remoteUpdatedAtMs}
                        currency={currency}
                      />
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
                              [choiceKey]: opt,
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
          <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={conflictActionBusy}
                onClick={async () => {
                  setConflictError(null);
                  setConflictActionBusy(true);
                  try {
                    await syncOrchestrator.forcePullFromDrive();
                    await loadAllData();
                    setConflictModalOpen(false);
                    setConflictChoices({});
                  } catch (err) {
                    setConflictError(
                      err instanceof Error
                        ? err.message
                        : 'Failed to pull database from Drive.',
                    );
                  } finally {
                    setConflictActionBusy(false);
                  }
                }}
                className="rounded-full px-3 py-1.5 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
              >
                Use Drive DB
              </button>
              <button
                type="button"
                disabled={conflictActionBusy}
                onClick={async () => {
                  setConflictError(null);
                  setConflictActionBusy(true);
                  try {
                    await syncOrchestrator.forcePushToDrive();
                    setConflictModalOpen(false);
                    setConflictChoices({});
                  } catch (err) {
                    setConflictError(
                      err instanceof Error
                        ? err.message
                        : 'Failed to push database to Drive.',
                    );
                  } finally {
                    setConflictActionBusy(false);
                  }
                }}
                className="rounded-full px-3 py-1.5 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
              >
                Use This Device DB
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={conflictActionBusy}
                onClick={() => {
                  setConflictError(null);
                  setConflictModalOpen(false);
                }}
                className="rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
              >
                Later
              </button>
              <button
                type="button"
                disabled={conflictActionBusy}
                onClick={() => void handleResolveAllConflicts()}
                className="rounded-full px-5 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark disabled:opacity-50 cursor-pointer"
              >
                {conflictActionBusy ? 'Applying…' : 'Apply Resolutions'}
              </button>
            </div>
          </div>
        </div>
      </BottomSheetOrModal>
      <ToastHost
        toast={toast}
        onDismiss={(id) => setToast((curr) => (curr?.id === id ? null : curr))}
      />
      <PwaUpdateBanner />
    </div>
  );
}

export default App;
