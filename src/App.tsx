import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  CloudOff,
  Fingerprint,
  Home,
  LayoutGrid,
  ListOrdered,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  WifiOff,
} from 'lucide-react';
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
  ConflictResolutionChoice,
  EtfHolding,
  EtfSnapshot,
  MonthlySnapshot,
  RowConflict,
  Transaction,
} from './types/models';
import {
  BottomSheetOrModal,
  Card,
  PillBadge,
  ValoraLogo,
  ValoraWordmark,
} from './components/ui';
import { PwaUpdateBanner } from './components/ui/PwaUpdateBanner';
import {
  AddAccountModal,
  AddEtfModal,
  ManageCategoriesModal,
  QuickAddTransactionModal,
  type AddAccountPayload,
  type AddEtfPayload,
  type QuickAddTransactionPayload,
} from './components/forms';
import { HomeScreen } from './screens/HomeScreen';
import { LedgerScreen } from './screens/LedgerScreen';
import { SnapshotsMatrixScreen } from './screens/SnapshotsMatrixScreen';
import { InsightsScreen } from './screens/InsightsScreen';
import { VaultScreen } from './screens/VaultScreen';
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

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // ignore storage errors
  }
  return 'system';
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

type SyncPillState = 'synced' | 'offline' | 'syncing' | 'reconnect';

const SyncStatusPill: React.FC<{
  state: SyncPillState;
  dirtyCount?: number;
  onClick?: () => void;
}> = ({ state, dirtyCount = 0, onClick }) => {
  if (state === 'offline') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer"
        data-testid="sync-status-pill"
      >
        <PillBadge variant="amber" icon={<WifiOff className="w-3 h-3" />}>
          Offline{dirtyCount > 0 ? ' · unsaved' : ''}
        </PillBadge>
      </button>
    );
  }
  if (state === 'syncing') {
    return (
      <PillBadge
        variant="lavender"
        icon={<RefreshCw className="w-3 h-3 animate-spin" />}
        data-testid="sync-status-pill"
      >
        Syncing…
      </PillBadge>
    );
  }
  if (state === 'reconnect') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer"
        data-testid="sync-status-pill"
      >
        <PillBadge variant="coral" icon={<CloudOff className="w-3 h-3" />}>
          Reconnect Drive
        </PillBadge>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={
        dirtyCount > 0 ? 'Auto-syncs 1 minute after your last edit' : undefined
      }
      className="cursor-pointer"
      data-testid="sync-status-pill"
    >
      {dirtyCount > 0 ? (
        <PillBadge variant="amber" icon={<CheckCircle2 className="w-3 h-3" />}>
          Synced · pending
        </PillBadge>
      ) : (
        <PillBadge variant="mint" icon={<CheckCircle2 className="w-3 h-3" />}>
          Synced
        </PillBadge>
      )}
    </button>
  );
};

const NAV_ITEMS: { id: NavTab; label: string; icon: React.ReactNode }[] = [
  { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
  { id: 'ledger', label: 'Ledger', icon: <ListOrdered className="w-4 h-4" /> },
  {
    id: 'snapshots',
    label: 'Snapshots',
    icon: <LayoutGrid className="w-4 h-4" />,
  },
  {
    id: 'insights',
    label: 'Insights',
    icon: <BarChart3 className="w-4 h-4" />,
  },
  { id: 'vault', label: 'Vault', icon: <Shield className="w-4 h-4" /> },
];

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);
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
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [holdings, setHoldings] = useState<EtfHolding[]>([]);
  const [monthlySnapshots, setMonthlySnapshots] = useState<MonthlySnapshot[]>(
    [],
  );
  const [accountSnapshots, setAccountSnapshots] = useState<AccountSnapshot[]>(
    [],
  );
  const [etfSnapshots, setEtfSnapshots] = useState<EtfSnapshot[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [syncMeta, setSyncMeta] = useState<Record<string, string>>({});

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
      txs,
      accs,
      etfs,
      mSnaps,
      aSnaps,
      eSnaps,
      allSettings,
      allSyncMeta,
    ] = await Promise.all([
      client.categories.list({ includeArchived: true }),
      client.transactions.list(),
      client.accounts.list({ includeArchived: true }),
      client.holdings.list({ includeArchived: true }),
      client.snapshots.listMonthly(),
      client.snapshots.listAccountSnapshots(),
      client.snapshots.listEtfSnapshots(),
      client.settings.getAll(),
      client.syncMeta.getAll(),
    ]);
    setCategories(cats);
    setTransactions(txs);
    setAccounts(accs);
    setHoldings(etfs);
    setMonthlySnapshots(mSnaps);
    setAccountSnapshots(aSnaps);
    setEtfSnapshots(eSnaps);
    setSettings(allSettings);
    setSyncMeta(allSyncMeta);
  }, []);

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

    const unsubMutate = client.onMutate(() => {
      void loadAllData();
    });
    let lastLoadedSyncAt: number | null = null;
    const unsubSync = syncOrchestrator.subscribeSyncState((next) => {
      setSyncState(next);
      if (next.status === 'SYNCED' && next.lastSyncedAtMs && next.lastSyncedAtMs !== lastLoadedSyncAt) {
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
  }, [loadAllData]);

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

  const syncPillState: SyncPillState = useMemo(() => {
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
    const client = getDbClient();
    const res = await refreshHoldingsQuotes(holdings, cfg);
    for (const item of res.updated) {
      await client.holdings.update(item.holdingId, {
        last_unit_price: item.price,
        last_price_updated_at: item.updatedAt,
      });
    }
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
    if (payload.id) {
      await client.transactions.update(payload.id, {
        date: payload.date,
        type: payload.type,
        amount: payload.amount,
        category_id: payload.category_id,
        primary_category: payload.primary_category,
        secondary_category: payload.secondary_category,
        notes: payload.notes,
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
      });
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    const client = getDbClient();
    await client.transactions.softDelete(id);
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
    totalValue?: number,
  ) => {
    const client = getDbClient();
    await client.snapshots.upsertEtfSnapshot(
      yearMonth,
      holdingId,
      shares,
      unitPrice,
      totalValue,
    );
  };

  const handleAddAccount = async (payload: AddAccountPayload) => {
    const client = getDbClient();
    await client.accounts.create({
      name: payload.name,
      group_type: payload.group_type,
      country_code: payload.country_code,
      currency: payload.currency,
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
      current_shares: payload.current_shares,
      last_unit_price: payload.last_unit_price,
      sort_order: holdings.length,
    });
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
    await loadAllData();
    return created;
  };

  const handleToggleArchiveCategory = async (cat: Category): Promise<void> => {
    const client = getDbClient();
    await client.categories.update(cat.id, {
      is_archived: cat.is_archived ? 0 : 1,
    });
    await loadAllData();
  };

  const cycleTheme = () => {
    setTheme((prev) =>
      prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system',
    );
  };

  const ThemeIcon =
    theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;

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
    <div className="min-h-screen bg-canvas-light text-ink-light dark:bg-canvas-dark dark:text-ink-dark flex">
      {/* ===================================================================== */}
      {/* DESKTOP LEFT NAVIGATION RAIL (>= 1024px)                              */}
      {/* ===================================================================== */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 border-r border-black/[0.06] dark:border-white/[0.08] bg-surface-light/70 dark:bg-surface-dark/70 backdrop-blur-md sticky top-0 h-screen p-4 justify-between">
        <div className="space-y-6">
          <div className="flex items-center justify-between px-2 pt-1">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-sage-mint/15 flex items-center justify-center">
                <ValoraLogo size={22} />
              </div>
              <div>
                <ValoraWordmark className="text-base block leading-none" />
                <span className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                  {storageBackend ? `SQLite (${storageBackend})` : 'Loading…'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingTx(null);
              setQuickAddOpen(true);
            }}
            data-testid="desktop-quick-add-btn"
            className="w-full flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer shadow-xs"
          >
            <span className="inline-flex items-center gap-2">
              <Plus className="w-4 h-4" />
              <span>Quick Add</span>
            </span>
            <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-white/15 dark:bg-black/15 font-mono">
              N
            </kbd>
          </button>

          <nav className="space-y-1" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  data-testid={`nav-${item.id}`}
                  className={[
                    'w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-sm font-medium transition-colors cursor-pointer',
                    active
                      ? 'bg-sage-mint/14 text-[#1F5C42] dark:bg-sage-mint/20 dark:text-[#66C298]'
                      : 'text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/[0.04] dark:hover:bg-white/[0.05] hover:text-ink-light dark:hover:text-ink-dark',
                  ].join(' ')}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 pt-4 border-t border-black/[0.05] dark:border-white/[0.06]">
          <div className="flex items-center justify-between px-1">
            <SyncStatusPill
              state={syncPillState}
              dirtyCount={
                syncState.pendingChanges || syncMeta.local_dirty === '1' ? 1 : 0
              }
              onClick={() => setActiveTab('vault')}
            />
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Theme: ${theme}`}
              title={`Theme: ${theme}`}
              className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <ThemeIcon className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark px-1">
            Shortcuts: <kbd className="font-mono">N</kbd> add ·{' '}
            <kbd className="font-mono">/</kbd> search
          </p>
        </div>
      </aside>

      {/* ===================================================================== */}
      {/* MAIN CONTENT AREA                                                     */}
      {/* ===================================================================== */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Top Bar (< 1024px) */}
        <header className="lg:hidden sticky top-0 z-30 bg-canvas-light/85 dark:bg-canvas-dark/85 backdrop-blur-md border-b border-black/[0.05] dark:border-white/[0.06] px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-sage-mint/15 flex items-center justify-center">
              <ValoraLogo size={20} />
            </div>
            <ValoraWordmark className="text-base" />
          </div>

          <div className="flex items-center gap-2">
            <SyncStatusPill
              state={syncPillState}
              dirtyCount={
                syncState.pendingChanges || syncMeta.local_dirty === '1' ? 1 : 0
              }
              onClick={() => setActiveTab('vault')}
            />
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Theme: ${theme}`}
              className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              <ThemeIcon className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 pb-28 lg:pb-8">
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
                  transactions={transactions}
                  accounts={accounts}
                  holdings={holdings}
                  settings={settings}
                  onRefreshQuotes={handleRefreshQuotes}
                  onDataReload={loadAllData}
                  onNavigate={setActiveTab}
                  onAddAccount={() => setAddAccountOpen(true)}
                  onAddEtf={() => setAddEtfOpen(true)}
                />
              )}

              {activeTab === 'ledger' && (
                <LedgerScreen
                  transactions={transactions}
                  categories={categories}
                  currency={currency}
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
                />
              )}

              {activeTab === 'snapshots' && (
                <SnapshotsMatrixScreen
                  accounts={accounts}
                  holdings={holdings}
                  monthlySnapshots={monthlySnapshots}
                  accountSnapshots={accountSnapshots}
                  etfSnapshots={etfSnapshots}
                  transactions={transactions}
                  currency={currency}
                  onSaveAccountSnapshot={handleSaveAccountSnapshot}
                  onSaveEtfSnapshot={handleSaveEtfSnapshot}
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
                  etfSnapshots={etfSnapshots}
                  privacyMask={settings.privacy_mask === '1'}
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
                  etfSnapshots={etfSnapshots}
                  syncState={syncState}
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
        </main>
      </div>

      {/* ===================================================================== */}
      {/* MOBILE FLOATING M3 EXPRESSIVE BOTTOM PILL + QUICK-ADD FAB (< 1024px)  */}
      {/* ===================================================================== */}
      <div className="lg:hidden fixed bottom-4 inset-x-0 z-40 px-4 flex items-center justify-center gap-2.5 pointer-events-none">
        <nav
          aria-label="Mobile navigation"
          className="pointer-events-auto flex items-center gap-1 rounded-full px-2 py-1.5 bg-surface-light/95 dark:bg-surface-dark/95 backdrop-blur-md border border-black/[0.08] dark:border-white/[0.1] shadow-lg"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                data-testid={`mobile-nav-${item.id}`}
                  className={[
                    'flex flex-col items-center justify-center px-3 py-1.5 rounded-full text-[10px] font-medium transition-colors cursor-pointer',
                    active
                      ? 'bg-sage-mint/18 text-[#1F5C42] dark:bg-sage-mint/25 dark:text-[#66C298]'
                      : 'text-ink-muted-light dark:text-ink-muted-dark',
                  ].join(' ')}
                >
                  {item.icon}
                  <span className="mt-0.5">{item.label}</span>
                </button>
              );
            })}
          </nav>

        <button
          type="button"
          aria-label="Quick Add Transaction"
          data-testid="mobile-quick-add-fab"
          onClick={() => {
            setEditingTx(null);
            setQuickAddOpen(true);
          }}
          className="pointer-events-auto w-13 h-13 rounded-2xl bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark shadow-lg flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
        >
          <Plus className="w-6 h-6" />
        </button>
      </div>

      {/* Global Quick-Add / Edit Transaction Modal */}
      <QuickAddTransactionModal
        open={quickAddOpen}
        onClose={() => {
          setQuickAddOpen(false);
          setEditingTx(null);
        }}
        categories={categories}
        currency={currency}
        initialTransaction={editingTx}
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
