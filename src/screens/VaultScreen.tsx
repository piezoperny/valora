import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  Download,
  FileSpreadsheet,
  Fingerprint,
  FolderOpen,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { getDbClient } from '../db';
import type { BackupManager } from '../backup/backupManager';
import type { BackupMetadata, BackupTier } from '../backup/localBackupStore';
import { exportTransactionsToCsv } from '../importers/csvExporter';
import { getCurrentYearMonth } from '../domain/analytics';
import { parseLifecycleMeta } from '../domain/wealth';
import { RetireEntityModal, type RetireEntityTarget } from '../components/forms';
import { decodeSetupBundle, encodeSetupBundle } from '../sync/setupBundle';
import {
  getStoredClientSecret,
  hasRefreshToken,
  saveStoredClientSecret,
} from '../sync/googleAuth';
import {
  AUTO_SYNC_STORAGE_KEY,
  CSV_MIRROR_STORAGE_KEY,
  syncOrchestrator,
} from '../sync/syncOrchestrator';
import { forceCheckAndReloadPwa } from '../components/ui/PwaUpdateBanner';
import {
  decryptBackupJson,
  encryptBackupJson,
} from '../security/encryptedBackup';
import {
  clearPinHash,
  hashPin,
  isPinEnabled,
  savePinHash,
} from '../security/pinLock';
import {
  clearWebAuthnCredential,
  getStoredCredentialId,
  isPlatformAuthenticatorAvailable,
  registerBiometricLock,
} from '../security/webAuthn';
import type { SyncState } from '../sync';
import type {
  Account,
  AccountSnapshot,
  Category,
  CategoryBudget,
  FinancialSetting,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import type { StorageBackend } from '../db';
import {
  BottomSheetOrModal,
  Card,
  PillBadge,
  SegmentedControl,
} from '../components/ui';

export type ThemeMode = 'light' | 'dark' | 'system';

const GDRIVE_CLIENT_ID_KEY = 'valora_gdrive_client_id';
const GDRIVE_PICKER_KEY = 'valora_gdrive_picker_key';
const AUTO_SYNC_KEY = 'valora_auto_sync';
const EMPTY_HOLDING_TRADES: readonly HoldingTrade[] = [];

const CURRENCY_CODE_BY_SYMBOL: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
  CHF: 'CHF',
};

export interface VaultScreenProps {
  storageBackend: StorageBackend | null;
  theme: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
  settings: Record<string, string>;
  onSaveSetting: (key: string, value: string) => Promise<void>;
  categories: readonly Category[];
  accounts: readonly Account[];
  holdings: readonly Holding[];
  holdingTrades?: readonly HoldingTrade[];
  transactions: readonly Transaction[];
  monthlySnapshots: readonly MonthlySnapshot[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  syncState: SyncState;
  backupManager?: BackupManager;
  onConnectDrive: (clientId: string) => Promise<void>;
  onPickDriveFile: (apiKey?: string) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onOpenConflicts: () => void;
  onLockApp: () => void;
  onDataReload: () => Promise<void>;
  onUpdateAccountMetadata?: (
    accountId: string,
    metadataJson: string,
  ) => Promise<void> | void;
  onUpdateHoldingMetadata?: (
    holdingId: string,
    metadataJson: string,
  ) => Promise<void> | void;
  onUpdateHoldingPrice?: (
    holdingId: string,
    yearMonth: string,
    unitPrice: number,
  ) => Promise<void> | void;
}

interface BackupBundle {
  version: 1 | 2 | 3;
  exportedAt: string;
  categories: readonly Category[];
  categoryBudgets?: readonly CategoryBudget[];
  accounts: readonly Account[];
  holdings?: readonly Holding[];
  etfHoldings?: readonly (Holding & {
    current_shares?: number;
    last_unit_price?: number;
    ytd_start_price?: number;
  })[];
  holdingTrades?: readonly HoldingTrade[];
  monthlySnapshots: readonly MonthlySnapshot[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  etfSnapshots?: readonly HoldingSnapshot[];
  transactions: readonly Transaction[];
  settings: Record<string, string>;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const VaultScreen: React.FC<VaultScreenProps> = ({
  storageBackend,
  theme,
  onThemeChange,
  settings,
  onSaveSetting,
  categories,
  accounts,
  holdings,
  holdingTrades = EMPTY_HOLDING_TRADES,
  transactions,
  monthlySnapshots,
  accountSnapshots,
  holdingSnapshots,
  syncState,
  backupManager,
  onConnectDrive,
  onPickDriveFile,
  onSyncNow,
  onOpenConflicts,
  onLockApp,
  onDataReload,
  onUpdateAccountMetadata,
  onUpdateHoldingMetadata,
  onUpdateHoldingPrice,
}) => {
  // Google Drive state (localStorage only)
  const [driveClientId, setDriveClientId] = useState<string>(() => {
    try {
      return (
        localStorage.getItem(GDRIVE_CLIENT_ID_KEY) ||
        (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
        ''
      );
    } catch {
      return '';
    }
  });
  const [driveClientSecret, setDriveClientSecret] = useState<string>(() =>
    getStoredClientSecret(),
  );
  const [pickerApiKey, setPickerApiKey] = useState<string>(() => {
    try {
      return localStorage.getItem(GDRIVE_PICKER_KEY) || '';
    } catch {
      return '';
    }
  });
  const [autoSync, setAutoSync] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_SYNC_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [driveActionFeedback, setDriveActionFeedback] = useState<string | null>(null);
  const [setupBundleInput, setSetupBundleInput] = useState<string>('');
  const [driveBusy, setDriveBusy] = useState(false);
  const [reconfigureMode, setReconfigureMode] = useState(false);
  const [step1Tab, setStep1Tab] = useState<'bundle' | 'manual'>('bundle');
  const [csvMirrorEnabled, setCsvMirrorEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(CSV_MIRROR_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [syncLogOpen, setSyncLogOpen] = useState(false);
  const [confirmForceAction, setConfirmForceAction] = useState<'push' | 'pull' | null>(null);

  const [retireTarget, setRetireTarget] = useState<RetireEntityTarget | null>(null);

  // Importer / Backup state
  const [dragActive, setDragActive] = useState(false);
  const [ioMsg, setIoMsg] = useState<string | null>(null);
  const [ioError, setIoError] = useState<string | null>(null);
  const [ioBusy, setIoBusy] = useState(false);
  const dbInputRef = useRef<HTMLInputElement | null>(null);
  const encBackupInputRef = useRef<HTMLInputElement | null>(null);

  // Encrypted backup modal
  const [backupModalMode, setBackupModalMode] = useState<
    'export' | 'import' | null
  >(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [pendingEncryptedText, setPendingEncryptedText] = useState<string | null>(
    null,
  );

  // Security (PIN & WebAuthn)
  const [pinConfigured, setPinConfigured] = useState<boolean>(() =>
    isPinEnabled(),
  );
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState<boolean>(() =>
    Boolean(getStoredCredentialId()),
  );

  // Currency
  const [currencyInput, setCurrencyInput] = useState(
    settings.currency_symbol || '€',
  );

  // Manage Entities tab
  const [manageTab, setManageTab] = useState<'etfs' | 'accounts' | 'categories'>(
    'etfs',
  );
  const [newCatPrimary, setNewCatPrimary] = useState('');
  const [newCatSecondary, setNewCatSecondary] = useState('');
  const [newCatType, setNewCatType] = useState<'expense' | 'income'>('expense');
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [savingPriceId, setSavingPriceId] = useState<string | null>(null);
  const [manageError, setManageError] = useState<string | null>(null);
  const [manageMsg, setManageMsg] = useState<string | null>(null);

  const visibleHoldings = useMemo(
    () => holdings.filter((h) => h.deleted_at_ms === null),
    [holdings],
  );
  const visibleAccounts = useMemo(
    () => accounts.filter((a) => a.deleted_at_ms === null),
    [accounts],
  );
  const visibleCategories = useMemo(
    () => categories.filter((c) => c.deleted_at_ms === null),
    [categories],
  );
  const activeTransactions = useMemo(
    () => transactions.filter((t) => t.deleted_at_ms === null),
    [transactions],
  );

  useEffect(() => {
    setCurrencyInput(settings.currency_symbol || '€');
  }, [settings.currency_symbol]);

  useEffect(() => {
    void isPlatformAuthenticatorAvailable().then(setBiometricAvailable);
  }, []);

  // Recursive GFS Backups state
  const [backupTierTab, setBackupTierTab] = useState<BackupTier>('daily');
  const [backupsByTier, setBackupsByTier] = useState<
    Record<BackupTier, BackupMetadata[]>
  >({
    daily: [],
    monthly: [],
    yearly: [],
  });
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [pendingRestoreBackup, setPendingRestoreBackup] = useState<{
    tier: BackupTier;
    fileName: string;
  } | null>(null);

  const refreshBackupsList = async () => {
    if (!backupManager) return;
    try {
      const all = await backupManager.listAllBackups();
      setBackupsByTier(all);
    } catch {
      // ignore listing errors
    }
  };

  useEffect(() => {
    void refreshBackupsList();
  }, [backupManager]);

  const latestBackupTimestamp = useMemo(() => {
    const all = [
      ...backupsByTier.daily,
      ...backupsByTier.monthly,
      ...backupsByTier.yearly,
    ];
    if (all.length === 0) return null;
    return all.reduce((max, item) => Math.max(max, item.createdAtMs), 0);
  }, [backupsByTier]);

  const handleBackupNow = async () => {
    if (!backupManager) return;
    setBackupBusy(true);
    setBackupFeedback(null);
    setBackupError(null);
    try {
      const res = await backupManager.runBackupCycle({ force: true });
      await refreshBackupsList();
      setBackupFeedback(
        `Saved ${res.written.length} snapshot${res.written.length === 1 ? '' : 's'}${
          res.pruned.length > 0 ? `, pruned ${res.pruned.length} expired` : ''
        }.`,
      );
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'Failed to create backup.',
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadRecursiveBackup = async (
    tier: BackupTier,
    fileName: string,
  ) => {
    if (!backupManager) return;
    setBackupError(null);
    try {
      const bytes = await backupManager.readBackupBytes(tier, fileName);
      if (!bytes) {
        setBackupError(`Backup ${fileName} not found.`);
        return;
      }
      const copy = new Uint8Array(bytes);
      triggerDownload(
        new Blob([copy], { type: 'application/x-sqlite3' }),
        fileName,
      );
      setBackupFeedback(`Downloaded ${fileName}.`);
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'Failed to download backup.',
      );
    }
  };

  const handleRestoreRecursiveBackup = async (
    tier: BackupTier,
    fileName: string,
  ) => {
    if (!backupManager) return;
    setBackupBusy(true);
    setBackupFeedback(null);
    setBackupError(null);
    try {
      const wasDriveLinked = Boolean(syncState.driveFileId);
      await backupManager.restoreFromBackup(tier, fileName);
      const refreshed = await syncOrchestrator.refreshStateFromDb();
      const restoredDriveLinked = Boolean(refreshed.driveFileId);
      if (wasDriveLinked || restoredDriveLinked) {
        await syncOrchestrator.pauseSyncAfterRestore();
      }
      await onDataReload();
      await refreshBackupsList();
      setBackupFeedback(
        wasDriveLinked || restoredDriveLinked
          ? `Restored database from ${fileName}. Drive auto-sync is paused until you push, unlink, or resume.`
          : `Restored database from ${fileName}.`,
      );
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'Failed to restore backup.',
      );
    } finally {
      setBackupBusy(false);
    }
  };

  // -------------------------------------------------------------------------
  // Google Drive handlers
  // -------------------------------------------------------------------------
  const handleSaveDriveConfig = (
    clientId: string,
    apiKey: string,
    clientSecret = driveClientSecret,
  ) => {
    try {
      if (clientId.trim()) {
        localStorage.setItem(GDRIVE_CLIENT_ID_KEY, clientId.trim());
      } else {
        localStorage.removeItem(GDRIVE_CLIENT_ID_KEY);
      }
      if (apiKey.trim()) {
        localStorage.setItem(GDRIVE_PICKER_KEY, apiKey.trim());
      } else {
        localStorage.removeItem(GDRIVE_PICKER_KEY);
      }
      saveStoredClientSecret(clientSecret);
    } catch {
      // ignore
    }
  };

  const handleConnectDrive = async () => {
    setDriveActionFeedback(null);
    if (!driveClientId.trim()) {
      setDriveActionFeedback('Enter your Google OAuth Web Client ID first.');
      return;
    }
    handleSaveDriveConfig(driveClientId, pickerApiKey, driveClientSecret);
    setDriveBusy(true);
    try {
      await onConnectDrive(driveClientId.trim());
    } catch (err) {
      setDriveActionFeedback(
        err instanceof Error ? err.message : 'Failed to connect to Google Drive.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handlePickFile = async () => {
    setDriveActionFeedback(null);
    handleSaveDriveConfig(driveClientId, pickerApiKey, driveClientSecret);
    setDriveBusy(true);
    try {
      await onPickDriveFile(pickerApiKey.trim() || undefined);
      setReconfigureMode(false);
    } catch (err) {
      setDriveActionFeedback(
        err instanceof Error ? err.message : 'Failed to pick Drive file.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setDriveActionFeedback(null);
    setDriveBusy(true);
    try {
      await onSyncNow();
    } catch (err) {
      setDriveActionFeedback(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleForcePull = async () => {
    setDriveActionFeedback(null);
    setConfirmForceAction(null);
    setDriveBusy(true);
    try {
      await syncOrchestrator.forcePullFromDrive();
      await onDataReload();
    } catch (err) {
      setDriveActionFeedback(err instanceof Error ? err.message : 'Force pull failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleForcePush = async () => {
    setDriveActionFeedback(null);
    setConfirmForceAction(null);
    setDriveBusy(true);
    try {
      await syncOrchestrator.forcePushToDrive();
    } catch (err) {
      setDriveActionFeedback(err instanceof Error ? err.message : 'Force push failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const toggleCsvMirror = () => {
    const next = !csvMirrorEnabled;
    setCsvMirrorEnabled(next);
    try {
      localStorage.setItem(CSV_MIRROR_STORAGE_KEY, next ? 'true' : 'false');
    } catch {
      // ignore
    }
  };

  const handleRestoreBundle = async () => {
    setDriveActionFeedback(null);
    try {
      const decoded = decodeSetupBundle(setupBundleInput);
      if (decoded.clientId) {
        setDriveClientId(decoded.clientId);
        window.localStorage.setItem(GDRIVE_CLIENT_ID_KEY, decoded.clientId);
      }
      if (decoded.clientSecret) {
        setDriveClientSecret(decoded.clientSecret);
        saveStoredClientSecret(decoded.clientSecret);
      }
      if (decoded.pickerApiKey) {
        setPickerApiKey(decoded.pickerApiKey);
        window.localStorage.setItem(GDRIVE_PICKER_KEY, decoded.pickerApiKey);
      }
      if (decoded.driveFileId) {
        await syncOrchestrator.linkDriveFileId(
          decoded.driveFileId,
          decoded.driveFileName,
        );
      }
      // Clear input immediately so bundle is never shown again
      setSetupBundleInput('');
      setDriveActionFeedback(
        'Restored setup bundle! Sign in with Google to sync valora.db.',
      );
    } catch (err) {
      setDriveActionFeedback(
        err instanceof Error ? err.message : 'Invalid setup bundle.',
      );
    }
  };

  const toggleAutoSync = () => {
    const next = !autoSync;
    setAutoSync(next);
    try {
      localStorage.setItem(AUTO_SYNC_KEY, next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  // -------------------------------------------------------------------------
  // Database Payload Import Helper
  // -------------------------------------------------------------------------
  const importPayloadToDb = async (payload: {
    categories: readonly Category[];
    categoryBudgets?: readonly CategoryBudget[];
    accounts: readonly Account[];
    holdings: readonly (Holding & {
      current_shares?: number;
      last_unit_price?: number;
      ytd_start_price?: number;
    })[];
    holdingTrades?: readonly HoldingTrade[];
    monthlySnapshots: readonly MonthlySnapshot[];
    accountSnapshots: readonly AccountSnapshot[];
    holdingSnapshots: readonly HoldingSnapshot[];
    transactions: readonly Transaction[];
    financialSettings: readonly FinancialSetting[];
  }) => {
    const client = getDbClient();
    const statements: { sql: string; bind: (string | number | null)[] }[] = [];

    for (const c of payload.categories) {
      statements.push({
        sql: `INSERT INTO categories (id, primary_name, secondary_name, type, icon_key, color_hex, sort_order, is_archived, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                primary_name=excluded.primary_name,
                secondary_name=excluded.secondary_name,
                type=excluded.type,
                icon_key=excluded.icon_key,
                color_hex=excluded.color_hex,
                sort_order=excluded.sort_order,
                is_archived=excluded.is_archived,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          c.id,
          c.primary_name,
          c.secondary_name,
          c.type,
          c.icon_key,
          c.color_hex,
          c.sort_order,
          c.is_archived,
          c.updated_at_ms,
          c.deleted_at_ms,
        ],
      });
    }

    for (const cb of payload.categoryBudgets ?? []) {
      statements.push({
        sql: `INSERT INTO category_budgets (id, primary_category, is_watchlisted, monthly_budget, sort_order, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                primary_category=excluded.primary_category,
                is_watchlisted=excluded.is_watchlisted,
                monthly_budget=excluded.monthly_budget,
                sort_order=excluded.sort_order,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          cb.id,
          cb.primary_category,
          cb.is_watchlisted,
          cb.monthly_budget,
          cb.sort_order,
          cb.updated_at_ms,
          cb.deleted_at_ms,
        ],
      });
    }

    for (const a of payload.accounts) {
      statements.push({
        sql: `INSERT INTO accounts (id, name, group_type, is_liability, country_code, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                name=excluded.name,
                group_type=excluded.group_type,
                is_liability=excluded.is_liability,
                country_code=excluded.country_code,
                currency=excluded.currency,
                metadata_json=excluded.metadata_json,
                sort_order=excluded.sort_order,
                is_archived=excluded.is_archived,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          a.id,
          a.name,
          a.group_type,
          a.is_liability ?? 0,
          a.country_code,
          a.currency,
          a.metadata_json ?? '{}',
          a.sort_order,
          a.is_archived,
          a.updated_at_ms,
          a.deleted_at_ms,
        ],
      });
    }

    for (const e of payload.holdings) {
      const metaJson =
        e.metadata_json ??
        JSON.stringify({
          ...(e.current_shares !== undefined ? { legacyCurrentShares: e.current_shares } : {}),
          ...(e.last_unit_price !== undefined ? { legacyLastUnitPrice: e.last_unit_price } : {}),
          ...(e.ytd_start_price !== undefined ? { legacyYtdStartPrice: e.ytd_start_price } : {}),
        });
      statements.push({
        sql: `INSERT INTO holdings (id, symbol, quote_ticker, exchange_label, name, asset_class, portfolio_group, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                symbol=excluded.symbol,
                quote_ticker=excluded.quote_ticker,
                exchange_label=excluded.exchange_label,
                name=excluded.name,
                asset_class=excluded.asset_class,
                portfolio_group=excluded.portfolio_group,
                currency=excluded.currency,
                metadata_json=excluded.metadata_json,
                sort_order=excluded.sort_order,
                is_archived=excluded.is_archived,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          e.id,
          e.symbol,
          e.quote_ticker,
          e.exchange_label,
          e.name,
          e.asset_class ?? 'etf',
          e.portfolio_group ?? 'Core Portfolio',
          e.currency ?? 'EUR',
          metaJson,
          e.sort_order,
          e.is_archived,
          e.updated_at_ms,
          e.deleted_at_ms,
        ],
      });
    }

    for (const ht of payload.holdingTrades ?? []) {
      statements.push({
        sql: `INSERT INTO holding_trades (id, holding_id, date, type, shares, unit_price, fees, notes, created_at_ms, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                holding_id=excluded.holding_id,
                date=excluded.date,
                type=excluded.type,
                shares=excluded.shares,
                unit_price=excluded.unit_price,
                fees=excluded.fees,
                notes=excluded.notes,
                created_at_ms=excluded.created_at_ms,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          ht.id,
          ht.holding_id,
          ht.date,
          ht.type,
          ht.shares,
          ht.unit_price,
          ht.fees ?? 0,
          ht.notes ?? '',
          ht.created_at_ms,
          ht.updated_at_ms,
          ht.deleted_at_ms,
        ],
      });
    }

    for (const m of payload.monthlySnapshots) {
      statements.push({
        sql: `INSERT INTO monthly_snapshots (id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                year_month=excluded.year_month,
                override_income=excluded.override_income,
                override_expenses=excluded.override_expenses,
                notes=excluded.notes,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          m.id,
          m.year_month,
          m.override_income,
          m.override_expenses,
          m.notes,
          m.updated_at_ms,
          m.deleted_at_ms,
        ],
      });
    }

    for (const as of payload.accountSnapshots) {
      statements.push({
        sql: `INSERT INTO account_snapshots (id, year_month, account_id, balance, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                year_month=excluded.year_month,
                account_id=excluded.account_id,
                balance=excluded.balance,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          as.id,
          as.year_month,
          as.account_id,
          as.balance,
          as.updated_at_ms,
          as.deleted_at_ms,
        ],
      });
    }

    for (const es of payload.holdingSnapshots) {
      statements.push({
        sql: `INSERT INTO holding_snapshots (id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                year_month=excluded.year_month,
                holding_id=excluded.holding_id,
                shares=excluded.shares,
                unit_price=excluded.unit_price,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          es.id,
          es.year_month,
          es.holding_id,
          es.shares,
          es.unit_price,
          es.updated_at_ms,
          es.deleted_at_ms,
        ],
      });
    }

    for (const t of payload.transactions) {
      statements.push({
        sql: `INSERT INTO transactions (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                date=excluded.date,
                type=excluded.type,
                amount=excluded.amount,
                category_id=excluded.category_id,
                primary_category=excluded.primary_category,
                secondary_category=excluded.secondary_category,
                notes=excluded.notes,
                parent_tx_id=excluded.parent_tx_id,
                refund_of_tx_id=excluded.refund_of_tx_id,
                exclude_from_stats=excluded.exclude_from_stats,
                created_at_ms=excluded.created_at_ms,
                updated_at_ms=excluded.updated_at_ms,
                deleted_at_ms=excluded.deleted_at_ms`,
        bind: [
          t.id,
          t.date,
          t.type,
          t.amount,
          t.category_id,
          t.primary_category,
          t.secondary_category,
          t.notes,
          t.parent_tx_id ?? null,
          t.refund_of_tx_id ?? null,
          t.exclude_from_stats ?? 0,
          t.created_at_ms,
          t.updated_at_ms,
          t.deleted_at_ms,
        ],
      });
    }

    for (const s of payload.financialSettings) {
      statements.push({
        sql: `INSERT INTO financial_settings (key, value, updated_at_ms)
              VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET
                value=excluded.value,
                updated_at_ms=excluded.updated_at_ms`,
        bind: [s.key, s.value, s.updated_at_ms],
      });
    }

    await client.executeBatch(statements);
    await client.syncMeta.setLocalDirty(true);
    await onDataReload();
  };

  const handleDownloadRawDb = async () => {
    setIoMsg(null);
    setIoError(null);
    try {
      const bytes = await getDbClient().exportDatabaseBytes();
      const copy = new Uint8Array(bytes);
      triggerDownload(
        new Blob([copy], { type: 'application/x-sqlite3' }),
        'valora.db',
      );
      setIoMsg('Downloaded valora.db.');
    } catch (err) {
      setIoError(
        err instanceof Error ? err.message : 'Failed to export valora.db.',
      );
    }
  };

  const handleLoadRawDb = async (file: File) => {
    setIoMsg(null);
    setIoError(null);
    setIoBusy(true);
    try {
      const wasDriveLinked = Boolean(syncState.driveFileId);
      const bytes = new Uint8Array(await file.arrayBuffer());
      await getDbClient().importDatabaseBytes(bytes);
      const refreshed = await syncOrchestrator.refreshStateFromDb();
      const importedDriveLinked = Boolean(refreshed.driveFileId);
      if (wasDriveLinked || importedDriveLinked) {
        await syncOrchestrator.pauseSyncAfterRestore();
      }
      await onDataReload();
      setIoMsg(
        wasDriveLinked || importedDriveLinked
          ? 'Loaded valora.db successfully. Drive auto-sync is paused until you push, unlink, or resume.'
          : 'Loaded valora.db successfully.',
      );
    } catch (err) {
      setIoError(
        err instanceof Error
          ? err.message
          : 'Invalid SQLite database file (rolled back safely).',
      );
    } finally {
      setIoBusy(false);
    }
  };

  const handleExportCsv = () => {
    setIoMsg(null);
    setIoError(null);
    const csv = exportTransactionsToCsv([...activeTransactions]);
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      'transactions.csv',
    );
    setIoMsg(`Exported ${activeTransactions.length} transactions to transactions.csv.`);
  };

  const handleEncryptedBackupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIoMsg(null);
    setIoError(null);
    if (!backupPassphrase) {
      setIoError('Passphrase is required.');
      return;
    }

    setIoBusy(true);
    try {
      if (backupModalMode === 'export') {
        const client = getDbClient();
        const categoryBudgets = await client.categoryBudgets.list({
          includeDeleted: true,
        });
        const allHoldingTrades = await client.holdingTrades
          .list({ includeDeleted: true })
          .catch(() => holdingTrades);
        const bundle: BackupBundle = {
          version: 3,
          exportedAt: new Date().toISOString(),
          categories,
          categoryBudgets,
          accounts,
          holdings,
          holdingTrades: allHoldingTrades,
          monthlySnapshots,
          accountSnapshots,
          holdingSnapshots,
          transactions,
          settings,
        };
        const envelope = await encryptBackupJson(bundle, backupPassphrase);
        triggerDownload(
          new Blob([JSON.stringify(envelope, null, 2)], {
            type: 'application/json',
          }),
          `valora-backup-${new Date().toISOString().slice(0, 10)}.enc.json`,
        );
        setIoMsg('Exported AES-256-GCM encrypted backup.');
      } else if (backupModalMode === 'import' && pendingEncryptedText) {
        const bundle = await decryptBackupJson<BackupBundle>(
          pendingEncryptedText,
          backupPassphrase,
        );
        const now = Date.now();
        const financialSettings: FinancialSetting[] = Object.entries(
          bundle.settings ?? {},
        ).map(([key, value]) => ({
          key,
          value,
          updated_at_ms: now,
        }));
        await importPayloadToDb({
          categories: bundle.categories ?? [],
          categoryBudgets: bundle.categoryBudgets ?? [],
          accounts: bundle.accounts ?? [],
          holdings: bundle.holdings ?? bundle.etfHoldings ?? [],
          holdingTrades: bundle.holdingTrades ?? [],
          monthlySnapshots: bundle.monthlySnapshots ?? [],
          accountSnapshots: bundle.accountSnapshots ?? [],
          holdingSnapshots: bundle.holdingSnapshots ?? bundle.etfSnapshots ?? [],
          transactions: bundle.transactions ?? [],
          financialSettings,
        });
        setIoMsg('Restored AES-256-GCM encrypted backup.');
      }
      setBackupModalMode(null);
      setBackupPassphrase('');
      setPendingEncryptedText(null);
    } catch (err) {
      setIoError(
        err instanceof Error ? err.message : 'Encrypted backup operation failed.',
      );
    } finally {
      setIoBusy(false);
    }
  };

  // -------------------------------------------------------------------------
  // Security (PIN & WebAuthn)
  // -------------------------------------------------------------------------
  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    if (newPin.length < 4) {
      setPinMsg('PIN must be at least 4 digits/characters.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinMsg('PIN entries do not match.');
      return;
    }
    try {
      const hash = await hashPin(newPin);
      savePinHash(hash);
      setPinConfigured(true);
      setNewPin('');
      setConfirmPin('');
      setPinMsg('Device PIN lock enabled (stored locally only).');
    } catch (err) {
      setPinMsg(err instanceof Error ? err.message : 'Failed to save PIN.');
    }
  };

  const handleDisablePin = () => {
    clearPinHash();
    clearWebAuthnCredential();
    setPinConfigured(false);
    setBiometricEnabled(false);
    setPinMsg('PIN & biometric lock disabled.');
  };

  const handleToggleBiometric = async () => {
    setPinMsg(null);
    if (biometricEnabled) {
      clearWebAuthnCredential();
      setBiometricEnabled(false);
      setPinMsg('Biometric unlock removed.');
      return;
    }
    try {
      await registerBiometricLock();
      setBiometricEnabled(true);
      setPinMsg('Biometric unlock registered.');
    } catch (err) {
      setPinMsg(
        err instanceof Error
          ? err.message
          : 'Biometric registration cancelled or unavailable.',
      );
    }
  };

  // -------------------------------------------------------------------------
  // Manage Entities handlers
  // -------------------------------------------------------------------------
  const handleSaveEtfPrice = async (holding: Holding) => {
    const raw = priceEdits[holding.id];
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setManageError(`Enter a valid positive unit price for ${holding.symbol}.`);
      return;
    }
    setManageError(null);
    setManageMsg(null);
    setSavingPriceId(holding.id);
    const currentYm = getCurrentYearMonth();
    try {
      if (onUpdateHoldingPrice) {
        await onUpdateHoldingPrice(holding.id, currentYm, parsed);
      } else {
        const client = getDbClient();
        const priorSnaps = holdingSnapshots
          .filter(
            (s) =>
              s.deleted_at_ms === null &&
              s.holding_id === holding.id &&
              s.year_month <= currentYm,
          )
          .sort((a, b) => b.year_month.localeCompare(a.year_month));
        const currentShares = priorSnaps[0]?.shares ?? 0;
        await client.snapshots.upsertHoldingSnapshot(
          currentYm,
          holding.id,
          currentShares,
          parsed,
        );
        let metaObj: Record<string, unknown> = {};
        try {
          const parsedMeta = JSON.parse(holding.metadata_json || '{}');
          if (parsedMeta && typeof parsedMeta === 'object' && !Array.isArray(parsedMeta)) {
            metaObj = { ...(parsedMeta as Record<string, unknown>) };
          }
        } catch {
          metaObj = {};
        }
        metaObj.manualUnitPrice = parsed;
        metaObj.manualPriceUpdatedAt = new Date().toISOString();
        await client.holdings.update(holding.id, {
          metadata_json: JSON.stringify(metaObj),
        });
        await onDataReload();
      }
      setPriceEdits((prev) => {
        const next = { ...prev };
        delete next[holding.id];
        return next;
      });
      setManageMsg(`Updated ${holding.symbol} price for ${currentYm}.`);
    } catch (err) {
      setManageError(
        err instanceof Error
          ? err.message
          : `Failed to save price for ${holding.symbol}.`,
      );
    } finally {
      setSavingPriceId(null);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatPrimary.trim() || !newCatSecondary.trim()) return;
    setManageError(null);
    setManageMsg(null);
    try {
      await getDbClient().categories.create({
        primary_name: newCatPrimary.trim().toLowerCase(),
        secondary_name: newCatSecondary.trim().toLowerCase(),
        type: newCatType,
        sort_order: visibleCategories.length,
      });
      setNewCatPrimary('');
      setNewCatSecondary('');
      await onDataReload();
    } catch (err) {
      setManageError(
        err instanceof Error ? err.message : 'Failed to create category.',
      );
    }
  };

  const syncStatusBadge = () => {
    switch (syncState.status) {
      case 'SYNCED':
        return (
          <PillBadge variant="mint" icon={<CheckCircle2 className="w-3 h-3" />}>
            Synced
          </PillBadge>
        );
      case 'SYNCING':
        return (
          <PillBadge
            variant="lavender"
            icon={<RefreshCw className="w-3 h-3 animate-spin" />}
          >
            Syncing…
          </PillBadge>
        );
      case 'CONFLICT':
        return (
          <PillBadge variant="coral" icon={<AlertTriangle className="w-3 h-3" />}>
            {syncState.conflicts.length} Conflict(s)
          </PillBadge>
        );
      case 'NEEDS_RECONNECT':
        return (
          <PillBadge variant="coral" icon={<Cloud className="w-3 h-3" />}>
            Reconnect Drive
          </PillBadge>
        );
      case 'OFFLINE':
        return <PillBadge variant="amber">Offline</PillBadge>;
      default:
        return <PillBadge variant="neutral">Unlinked</PillBadge>;
    }
  };

  return (
    <div className="space-y-5" data-testid="vault-screen">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-sage-mint/15 text-sage-mint flex items-center justify-center">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Vault &amp; Settings
            </h1>
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              Storage: {storageBackend ?? 'initializing'} · {activeTransactions.length}{' '}
              transactions · {visibleCategories.length} categories
            </p>
          </div>
        </div>
        {pinConfigured && (
          <button
            type="button"
            onClick={onLockApp}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            Lock App
          </button>
        )}
      </div>

      {/* =================================================================== */}
      {/* 1. GOOGLE DRIVE SYNC CARD                                           */}
      {/* =================================================================== */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-sage-mint" />
            <h2 className="text-base font-semibold">Google Drive SQLite Sync</h2>
          </div>
          <div className="flex items-center gap-2">
            {syncState.driveFileId && !reconfigureMode && (
              <button
                type="button"
                onClick={() => setReconfigureMode(true)}
                className="rounded-full px-3 py-1 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
              >
                Reconfigure
              </button>
            )}
            {syncStatusBadge()}
          </div>
        </div>

        <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
          Your canonical <code className="font-mono">valora.db</code> lives in
          your Google Drive (<code className="font-mono">drive.file</code> scope
          only) and merges row-by-row across devices. Credentials stay strictly
          on this device and are never stored in <code className="font-mono">valora.db</code>.
        </p>

        {/* Truthful Sync Error & Status Banners */}
        {syncState.error && (
          <div className="rounded-xl p-3 bg-coral/15 border border-coral/30 flex items-start gap-2 text-xs text-coral">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-all">{syncState.error}</span>
          </div>
        )}
        {driveActionFeedback && (
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            {driveActionFeedback}
          </p>
        )}

        {syncState.conflicts.length > 0 && (
          <div className="rounded-xl p-3 bg-coral/15 border border-coral/30 flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-coral">
              {syncState.conflicts.length} row conflict(s) require resolution.
            </span>
            <button
              type="button"
              onClick={onOpenConflicts}
              className="rounded-full px-3 py-1 text-xs font-semibold bg-coral text-white cursor-pointer"
            >
              Resolve Conflicts
            </button>
          </div>
        )}

        {/* GUIDED 3-STEP SETUP WIZARD (shown when unlinked or Reconfigure clicked) */}
        {(!syncState.driveFileId || reconfigureMode) ? (
          <div className="space-y-4 pt-1">
            {reconfigureMode && syncState.driveFileId && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setReconfigureMode(false)}
                  className="rounded-full px-3 py-1 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
                >
                  Back to Dashboard
                </button>
              </div>
            )}

            {/* Step 1 — Credentials */}
            <div className="rounded-2xl p-3.5 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 border border-black/[0.06] dark:border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">
                  Step 1 — Credentials
                </span>
                <div className="inline-flex rounded-full p-0.5 bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setStep1Tab('bundle')}
                    className={[
                      'rounded-full px-3 py-1 text-[11px] font-medium cursor-pointer',
                      step1Tab === 'bundle'
                        ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                        : 'text-ink-muted-light dark:text-ink-muted-dark',
                    ].join(' ')}
                  >
                    Paste KeePass Bundle
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep1Tab('manual')}
                    className={[
                      'rounded-full px-3 py-1 text-[11px] font-medium cursor-pointer',
                      step1Tab === 'manual'
                        ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                        : 'text-ink-muted-light dark:text-ink-muted-dark',
                    ].join(' ')}
                  >
                    Manual Keys
                  </button>
                </div>
              </div>

              {step1Tab === 'bundle' ? (
                <div className="space-y-2">
                  <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Paste your <code className="font-mono">valora-setup:v1:...</code> bundle from KeePass. Keys are masked &amp; cleared immediately after restore.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      autoComplete="off"
                      value={setupBundleInput}
                      onChange={(e) => setSetupBundleInput(e.target.value)}
                      placeholder="Paste valora-setup:v1:... from KeePass"
                      className="flex-1 min-w-0 rounded-xl px-3 py-2 text-xs font-mono bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08]"
                    />
                    <button
                      type="button"
                      disabled={!setupBundleInput.trim()}
                      onClick={() => void handleRestoreBundle()}
                      className="shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold bg-sage-mint text-white disabled:opacity-40 cursor-pointer"
                    >
                      Restore
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium mb-1 text-ink-muted-light dark:text-ink-muted-dark">
                      OAuth Client ID
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={driveClientId}
                      onChange={(e) => {
                        setDriveClientId(e.target.value);
                        handleSaveDriveConfig(e.target.value, pickerApiKey, driveClientSecret);
                      }}
                      placeholder="1234567890-xxxx.apps.googleusercontent.com"
                      className="w-full rounded-xl px-3 py-2 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium mb-1 text-ink-muted-light dark:text-ink-muted-dark">
                      OAuth Client Secret (Silent Refresh)
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={driveClientSecret}
                      onChange={(e) => {
                        setDriveClientSecret(e.target.value);
                        handleSaveDriveConfig(driveClientId, pickerApiKey, e.target.value);
                      }}
                      placeholder="GOCSPX-... (optional)"
                      className="w-full rounded-xl px-3 py-2 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium mb-1 text-ink-muted-light dark:text-ink-muted-dark">
                      Picker API Key
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={pickerApiKey}
                      onChange={(e) => {
                        setPickerApiKey(e.target.value);
                        handleSaveDriveConfig(driveClientId, e.target.value, driveClientSecret);
                      }}
                      placeholder="AIzaSy..."
                      className="w-full rounded-xl px-3 py-2 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Step 2 — Sign in to Google */}
            <div className="rounded-2xl p-3.5 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 border border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold">Step 2 — Sign in to Google</p>
                <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  {syncState.status === 'SYNCED' || syncState.status === 'SYNCING'
                    ? 'Connected · Active session'
                    : syncState.status === 'NEEDS_RECONNECT'
                      ? 'Session expired — sign in again'
                      : 'Authorize Drive access for this session'}
                </p>
              </div>
              <button
                type="button"
                disabled={driveBusy}
                onClick={handleConnectDrive}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                Sign in with Google
              </button>
            </div>

            {/* Step 3 — Link valora.db */}
            <div className="rounded-2xl p-3.5 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 border border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold">Step 3 — Link valora.db</p>
                <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  {syncState.driveFileId
                    ? `✓ Linked: ${syncState.driveFileName || 'valora.db'}`
                    : 'Pick valora.db from your custom Google Drive folder'}
                </p>
              </div>
              <button
                type="button"
                disabled={driveBusy}
                onClick={handlePickFile}
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08] hover:opacity-85 disabled:opacity-50 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Pick valora.db
              </button>
            </div>
          </div>
        ) : (
          /* CONNECTED SYNC DASHBOARD (once linked) */
          <div className="space-y-4 pt-1">
            {/* Metadata & Status Row */}
            <div className="rounded-2xl p-3.5 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 border border-black/[0.06] dark:border-white/[0.08] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                  Linked File
                </div>
                <div className="font-semibold truncate">
                  {syncState.driveFileName || 'valora.db'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                  Drive Modified
                </div>
                <div className="font-medium">
                  {syncState.driveModifiedTime
                    ? new Date(syncState.driveModifiedTime).toLocaleString()
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                  File Size
                </div>
                <div className="font-medium tabular-nums">
                  {syncState.driveFileSizeBytes != null
                    ? `${(syncState.driveFileSizeBytes / 1024).toFixed(1)} KB`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                  Session Token
                </div>
                <div className="font-medium">
                  {syncState.status === 'NEEDS_RECONNECT'
                    ? 'Sign in needed'
                    : syncState.status === 'SYNCED' || syncState.status === 'SYNCING'
                      ? hasRefreshToken()
                        ? 'Active (silent refresh)'
                        : 'Active (1h session)'
                      : 'Ready'}
                </div>
              </div>
            </div>

            {syncState.pendingChanges && (
              <div className="flex items-center gap-2">
                <PillBadge variant="amber">
                  Local pending changes
                </PillBadge>
              </div>
            )}

            {/* Primary & Force Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={driveBusy}
                onClick={handleSyncNow}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold bg-sage-mint text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Smart Sync
              </button>

              <button
                type="button"
                disabled={driveBusy}
                onClick={() => setConfirmForceAction('pull')}
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Force Pull
              </button>

              <button
                type="button"
                disabled={driveBusy}
                onClick={() => setConfirmForceAction('push')}
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Force Push
              </button>

              {syncState.status === 'NEEDS_RECONNECT' && (
                <button
                  type="button"
                  disabled={driveBusy}
                  onClick={handleConnectDrive}
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  Sign in with Google
                </button>
              )}
            </div>

            {/* Inline Confirmation for Force Pull / Force Push */}
            {confirmForceAction && (
              <div className="rounded-xl p-3 bg-coral/15 border border-coral/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-coral">
                  {confirmForceAction === 'pull'
                    ? 'Overwrite local database with Google Drive version?'
                    : 'Overwrite Google Drive valora.db with local database?'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmForceAction(null)}
                    className="rounded-full px-3 py-1 font-medium bg-surface-light dark:bg-surface-dark cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void (confirmForceAction === 'pull'
                        ? handleForcePull()
                        : handleForcePush())
                    }
                    className="rounded-full px-3 py-1 font-semibold bg-coral text-white cursor-pointer"
                  >
                    Confirm {confirmForceAction === 'pull' ? 'Force Pull' : 'Force Push'}
                  </button>
                </div>
              </div>
            )}

            {/* Toggles */}
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={toggleAutoSync}
                  className="accent-sage-mint"
                />
                Auto-sync (30s after changes &amp; on leave)
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={csvMirrorEnabled}
                  onChange={toggleCsvMirror}
                  className="accent-sage-mint"
                />
                Mirror transactions.csv alongside valora.db
              </label>
            </div>

            {/* Copy Setup Bundle + Checklist */}
            <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">Setup Bundle</span>
                <button
                  type="button"
                  onClick={async () => {
                    const bundle = encodeSetupBundle({
                      clientId: driveClientId,
                      clientSecret: driveClientSecret,
                      pickerApiKey,
                      driveFileId: syncState.driveFileId ?? undefined,
                      driveFileName: syncState.driveFileName ?? undefined,
                    });
                    try {
                      await navigator.clipboard.writeText(bundle);
                      setDriveActionFeedback(
                        'Copied deterministic Valora Setup Bundle to clipboard — save it in KeePass!',
                      );
                    } catch {
                      setDriveActionFeedback(
                        'Clipboard blocked by browser — please copy from a secure HTTPS context.',
                      );
                    }
                  }}
                  className="rounded-full px-3.5 py-1.5 text-xs font-semibold bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
                >
                  Copy Setup Bundle
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <PillBadge variant={driveClientId.trim() ? 'mint' : 'neutral'}>
                  Client ID {driveClientId.trim() ? '✓' : '—'}
                </PillBadge>
                <PillBadge
                  variant={
                    hasRefreshToken()
                      ? 'mint'
                      : driveClientSecret.trim()
                        ? 'amber'
                        : 'neutral'
                  }
                >
                  Silent Refresh{' '}
                  {hasRefreshToken()
                    ? '✓'
                    : driveClientSecret.trim()
                      ? 'Sign in once'
                      : '—'}
                </PillBadge>
                <PillBadge variant={pickerApiKey.trim() ? 'mint' : 'neutral'}>
                  Picker Key {pickerApiKey.trim() ? '✓' : '—'}
                </PillBadge>
                <PillBadge variant={syncState.driveFileId ? 'mint' : 'neutral'}>
                  Drive File {syncState.driveFileId ? '✓' : '—'}
                </PillBadge>
              </div>
            </div>

            {/* Collapsible Live Sync Log */}
            <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
              <button
                type="button"
                onClick={() => setSyncLogOpen((prev) => !prev)}
                className="text-xs font-semibold hover:underline cursor-pointer"
              >
                {syncLogOpen ? '▾' : '▸'} Live Sync Log ({syncState.syncLog.length})
              </button>
              {syncLogOpen && (
                <div className="overflow-x-auto rounded-xl border border-black/[0.06] dark:border-white/[0.08]">
                  {syncState.syncLog.length === 0 ? (
                    <p className="p-3 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                      No sync events recorded yet.
                    </p>
                  ) : (
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark">
                        <tr>
                          <th className="px-2.5 py-1.5 font-medium">Time</th>
                          <th className="px-2.5 py-1.5 font-medium">Action</th>
                          <th className="px-2.5 py-1.5 font-medium">HTTP</th>
                          <th className="px-2.5 py-1.5 font-medium">Bytes</th>
                          <th className="px-2.5 py-1.5 font-medium">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.05]">
                        {syncState.syncLog.map((entry, idx) => (
                          <tr key={`${entry.timestampMs}-${idx}`}>
                            <td className="px-2.5 py-1.5 whitespace-nowrap tabular-nums">
                              {new Date(entry.timestampMs).toLocaleTimeString()}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono font-semibold">
                              {entry.action}
                            </td>
                            <td className="px-2.5 py-1.5 tabular-nums">
                              {entry.statusCode ?? '—'}
                            </td>
                            <td className="px-2.5 py-1.5 tabular-nums">
                              {entry.bytes != null ? `${entry.bytes}` : '—'}
                            </td>
                            <td className="px-2.5 py-1.5 break-all">
                              {entry.message}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* =================================================================== */}
      {/* 2. IMPORT / EXPORT & ENCRYPTED BACKUP                               */}
      {/* =================================================================== */}
      <Card padding="lg" className="space-y-4">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4 text-sage-mint" />
          <h2 className="text-base font-semibold">
            Data Migration, Import &amp; Backup
          </h2>
        </div>

        {/* Drag-and-drop valora.db zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleLoadRawDb(file);
          }}
          onClick={() => dbInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              dbInputRef.current?.click();
            }
          }}
          data-testid="db-dropzone"
          className={[
            'rounded-2xl border-2 border-dashed p-5 text-center transition-colors cursor-pointer',
            dragActive
              ? 'border-sage-mint bg-sage-mint/10'
              : 'border-black/15 dark:border-white/15 hover:border-sage-mint/60',
          ].join(' ')}
        >
          <Upload className="w-6 h-6 mx-auto mb-2 text-sage-mint" />
          <p className="text-sm font-medium">
            Drop <code className="font-mono">valora.db</code> here or click to
            load
          </p>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-1">
            Validated with SQLite header + PRAGMA quick_check and automatic
            rollback on error.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            type="button"
            disabled={ioBusy}
            onClick={handleDownloadRawDb}
            className="flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download valora.db
          </button>

          <button
            type="button"
            disabled={ioBusy}
            onClick={() => dbInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Load valora.db
          </button>
          <input
            ref={dbInputRef}
            type="file"
            accept=".db,.sqlite,.sqlite3"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleLoadRawDb(file);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            disabled={ioBusy}
            onClick={handleExportCsv}
            className="flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          <button
            type="button"
            disabled={ioBusy}
            onClick={() => {
              setBackupPassphrase('');
              setBackupModalMode('export');
            }}
            className="flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-medium bg-sage-mint/15 text-[#2C7A56] dark:text-[#7CD9AA] hover:opacity-85 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            AES-256 Backup
          </button>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            Have an encrypted <code className="font-mono">.enc.json</code>{' '}
            backup?
          </span>
          <button
            type="button"
            disabled={ioBusy}
            onClick={() => encBackupInputRef.current?.click()}
            className="text-xs font-semibold text-sage-mint hover:underline cursor-pointer"
          >
            Restore Encrypted JSON
          </button>
          <input
            ref={encBackupInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                setIoError(null);
                const text = await file.text();
                setPendingEncryptedText(text);
                setBackupPassphrase('');
                setBackupModalMode('import');
              } catch (err) {
                setIoError(
                  err instanceof Error
                    ? err.message
                    : 'Failed to read encrypted backup file.',
                );
              }
            }}
          />
        </div>

        {ioMsg && (
          <p className="text-xs text-[#2C7A56] dark:text-[#7CD9AA]">{ioMsg}</p>
        )}
        {ioError && <p className="text-xs text-coral">{ioError}</p>}
      </Card>

      {/* =================================================================== */}
      {/* 3. APPEARANCE / CURRENCY & SECURITY                                 */}
      {/* =================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card padding="lg" className="space-y-4">
          <h2 className="text-base font-semibold">Appearance &amp; Currency</h2>

          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
              Theme
            </label>
            <SegmentedControl<ThemeMode>
              size="sm"
              value={theme}
              onChange={onThemeChange}
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'system', label: 'System' },
              ]}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
              Display Currency Symbol
            </label>
            <div className="flex items-center gap-2">
              {['€', '$', '£', 'CHF'].map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    setCurrencyInput(sym);
                    void onSaveSetting('currency_symbol', sym);
                    void onSaveSetting(
                      'currency_code',
                      CURRENCY_CODE_BY_SYMBOL[sym] ?? 'EUR',
                    );
                  }}
                  className={[
                    'px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer',
                    currencyInput === sym
                      ? 'bg-sage-mint text-white'
                      : 'bg-surface-muted-light dark:bg-surface-muted-dark',
                  ].join(' ')}
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* =================================================================== */}
      {/* 4. LOCAL SECURITY (PBKDF2 PIN + WEBAUTHN BIOMETRICS)                */}
      {/* =================================================================== */}
      <Card padding="lg" className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sage-mint" />
            <h2 className="text-base font-semibold">
              Device Lock (PIN &amp; Biometrics)
            </h2>
          </div>
          <PillBadge variant={pinConfigured ? 'mint' : 'neutral'}>
            {pinConfigured ? 'PIN Active' : 'Unlocked'}
          </PillBadge>
        </div>

        <form onSubmit={handleSavePin} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input
            type="password"
            inputMode="numeric"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            placeholder={pinConfigured ? 'New PIN (4+ chars)' : 'Set PIN (4+ chars)'}
            className="rounded-xl px-3 py-2 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
          />
          <input
            type="password"
            inputMode="numeric"
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value)}
            placeholder="Confirm PIN"
            className="rounded-xl px-3 py-2 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="rounded-full px-4 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
            >
              {pinConfigured ? 'Update PIN' : 'Enable PIN'}
            </button>
            {pinConfigured && (
              <button
                type="button"
                onClick={handleDisablePin}
                className="rounded-full px-3 py-2 text-xs font-medium text-coral hover:bg-coral/10 cursor-pointer"
              >
                Disable
              </button>
            )}
          </div>
        </form>

        {biometricAvailable && pinConfigured && (
          <div className="flex items-center justify-between pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
            <div className="flex items-center gap-2 text-xs">
              <Fingerprint className="w-4 h-4 text-sage-mint" />
              <span>
                WebAuthn Biometric Unlock (Fingerprint / Touch ID / Windows
                Hello)
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleBiometric}
              className="rounded-full px-3.5 py-1.5 text-xs font-semibold bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              {biometricEnabled ? 'Remove Biometric' : 'Enable Biometric'}
            </button>
          </div>
        )}

        {pinMsg && (
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            {pinMsg}
          </p>
        )}
      </Card>

      {/* =================================================================== */}
      {/* 5. RECURSIVE GFS BACKUPS (LOCAL + GOOGLE DRIVE)                     */}
      {/* =================================================================== */}
      <Card padding="lg" className="space-y-4" data-testid="vault-recursive-backups-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Archive className="w-4 h-4 text-sage-mint" />
              Recursive Backups
            </h2>
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-0.5">
              Automatic daily (30), monthly (24), and yearly SQLite snapshots in{' '}
              {backupManager ? backupManager.getStore().backend.toUpperCase() : 'local storage'}
              {Boolean(syncState.driveFileId) ? ' + Google Drive' : ''}.
            </p>
          </div>
          <button
            type="button"
            disabled={!backupManager || backupBusy}
            onClick={() => void handleBackupNow()}
            data-testid="backup-now-btn"
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-pine text-white hover:bg-pine-deep disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${backupBusy ? 'animate-spin' : ''}`} />
            {backupBusy ? 'Backing up…' : 'Backup Now'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <PillBadge variant="mint" data-testid="backup-badge-daily">
              Daily: {backupsByTier.daily.length}/30
            </PillBadge>
            <PillBadge variant="lavender" data-testid="backup-badge-monthly">
              Monthly: {backupsByTier.monthly.length}/24
            </PillBadge>
            <PillBadge variant="neutral" data-testid="backup-badge-yearly">
              Yearly: {backupsByTier.yearly.length}
            </PillBadge>
          </div>
          <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Last backup:{' '}
            {latestBackupTimestamp
              ? new Date(latestBackupTimestamp).toLocaleString()
              : 'None yet'}
          </span>
        </div>

        <SegmentedControl<'daily' | 'monthly' | 'yearly'>
          size="sm"
          value={backupTierTab}
          onChange={setBackupTierTab}
          options={[
            { value: 'daily', label: `Daily (${backupsByTier.daily.length})` },
            { value: 'monthly', label: `Monthly (${backupsByTier.monthly.length})` },
            { value: 'yearly', label: `Yearly (${backupsByTier.yearly.length})` },
          ]}
        />

        {backupFeedback && (
          <p className="text-xs text-sage-mint font-medium" data-testid="backup-feedback">
            {backupFeedback}
          </p>
        )}
        {backupError && (
          <p className="text-xs text-coral font-medium">{backupError}</p>
        )}

        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
          {backupsByTier[backupTierTab].length === 0 ? (
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark py-3 text-center">
              No {backupTierTab} backups yet. Click Backup Now to create one.
            </p>
          ) : (
            backupsByTier[backupTierTab].map((b) => (
              <div
                key={`${b.tier}-${b.fileName}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-xs"
                data-testid={`backup-row-${b.tier}-${b.fileName}`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold font-mono text-[11px]">
                      {b.fileName}
                    </span>
                    <PillBadge variant={Boolean(syncState.driveFileId) ? 'mint' : 'neutral'}>
                      {Boolean(syncState.driveFileId) ? 'Local + Drive' : 'Local'}
                    </PillBadge>
                  </div>
                  <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark mt-0.5 tabular-nums">
                    {new Date(b.createdAtMs).toLocaleString()} ·{' '}
                    {b.sizeBytes >= 1024 * 1024
                      ? `${(b.sizeBytes / (1024 * 1024)).toFixed(2)} MB`
                      : `${Math.max(1, Math.round(b.sizeBytes / 1024))} KB`}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => void handleDownloadRecursiveBackup(b.tier, b.fileName)}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08] cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Download .db
                  </button>
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() =>
                      setPendingRestoreBackup({ tier: b.tier, fileName: b.fileName })
                    }
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
                  >
                    Restore
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* =================================================================== */}
      {/* 6. MANAGE HOLDINGS, ACCOUNTS & CATEGORIES                           */}
      {/* =================================================================== */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            Manage Holdings, Accounts &amp; Categories
          </h2>
          <SegmentedControl<'etfs' | 'accounts' | 'categories'>
            size="sm"
            value={manageTab}
            onChange={(tab) => {
              setManageTab(tab);
              setManageError(null);
              setManageMsg(null);
            }}
            options={[
              { value: 'etfs', label: `Holdings (${visibleHoldings.length})` },
              { value: 'accounts', label: `Accounts (${visibleAccounts.length})` },
              { value: 'categories', label: `Categories (${visibleCategories.length})` },
            ]}
          />
        </div>

        {manageError && (
          <div className="rounded-xl border border-coral/30 bg-coral/10 px-3 py-2 text-xs text-coral font-medium">
            {manageError}
          </div>
        )}
        {manageMsg && !manageError && (
          <div className="rounded-xl border border-sage-mint/30 bg-sage-mint/10 px-3 py-2 text-xs text-sage-mint font-medium">
            {manageMsg}
          </div>
        )}

        {manageTab === 'etfs' && (
          <div className="space-y-2">
            {visibleHoldings.length === 0 ? (
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                No investment holdings yet. Add one from Snapshots.
              </p>
            ) : (
              visibleHoldings.map((h) => {
                const { retiredAfterYm } = parseLifecycleMeta(h.metadata_json);
                return (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{h.symbol}</span>
                      <span className="text-ink-muted-light dark:text-ink-muted-dark">
                        ({h.exchange_label || h.asset_class}) · {h.portfolio_group}
                      </span>
                      {retiredAfterYm && (
                        <PillBadge variant="neutral">
                          Retired after {retiredAfterYm}
                        </PillBadge>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.01"
                        value={priceEdits[h.id] ?? ''}
                        placeholder="Price"
                        onChange={(e) =>
                          setPriceEdits((prev) => ({
                            ...prev,
                            [h.id]: e.target.value,
                          }))
                        }
                        aria-label={`Manual unit price for ${h.symbol}`}
                        className="w-24 rounded-lg px-2 py-1 text-xs bg-surface-light dark:bg-surface-dark border border-black/10 dark:border-white/10 tabular-nums"
                      />
                      {priceEdits[h.id] !== undefined && (
                        <button
                          type="button"
                          disabled={savingPriceId === h.id}
                          onClick={() => void handleSaveEtfPrice(h)}
                          className="rounded-full px-2.5 py-1 text-[11px] font-semibold bg-sage-mint text-white cursor-pointer disabled:opacity-50"
                        >
                          {savingPriceId === h.id ? 'Saving…' : 'Save'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setRetireTarget({ kind: 'holding', holding: h })}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                      >
                        Lifecycle / Retire
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setManageError(null);
                          setManageMsg(null);
                          try {
                            await getDbClient().holdings.update(h.id, {
                              is_archived: h.is_archived ? 0 : 1,
                            });
                            await onDataReload();
                          } catch (err) {
                            setManageError(
                              err instanceof Error
                                ? err.message
                                : `Failed to update ${h.symbol}.`,
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                      >
                        <Archive className="w-3 h-3" />
                        {h.is_archived ? 'Unarchive' : 'Archive'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {manageTab === 'accounts' && (
          <div className="space-y-2">
            {visibleAccounts.map((a) => {
              const { retiredAfterYm } = parseLifecycleMeta(a.metadata_json);
              return (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{a.name}</span>
                    <span className="text-ink-muted-light dark:text-ink-muted-dark">
                      ({a.group_type})
                    </span>
                    {retiredAfterYm && (
                      <PillBadge variant="neutral">
                        Retired after {retiredAfterYm}
                      </PillBadge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRetireTarget({ kind: 'account', account: a })}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                    >
                      Lifecycle / Retire
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setManageError(null);
                        setManageMsg(null);
                        try {
                          await getDbClient().accounts.update(a.id, {
                            is_archived: a.is_archived ? 0 : 1,
                          });
                          await onDataReload();
                        } catch (err) {
                          setManageError(
                            err instanceof Error
                              ? err.message
                              : `Failed to update ${a.name}.`,
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                    >
                      <Archive className="w-3 h-3" />
                      {a.is_archived ? 'Unarchive' : 'Archive'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {manageTab === 'categories' && (
          <div className="space-y-3">
            <form
              onSubmit={handleAddCategory}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={newCatPrimary}
                onChange={(e) => setNewCatPrimary(e.target.value)}
                placeholder="Primary (e.g. food)"
                aria-label="New category primary name"
                className="rounded-xl px-3 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
              />
              <input
                type="text"
                value={newCatSecondary}
                onChange={(e) => setNewCatSecondary(e.target.value)}
                placeholder="Secondary (e.g. bakery)"
                aria-label="New category secondary name"
                className="rounded-xl px-3 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
              />
              <select
                value={newCatType}
                onChange={(e) =>
                  setNewCatType(e.target.value as 'expense' | 'income')
                }
                aria-label="New category type"
                className="rounded-xl px-3 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>

            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {visibleCategories.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl px-3 py-1.5 bg-surface-muted-light/50 dark:bg-surface-muted-dark/50 text-xs"
                >
                  <span>
                    <span className="font-medium capitalize">
                      {c.primary_name}
                    </span>{' '}
                    ·{' '}
                    <span className="text-ink-muted-light dark:text-ink-muted-dark capitalize">
                      {c.secondary_name}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      setManageError(null);
                      setManageMsg(null);
                      try {
                        await getDbClient().categories.update(c.id, {
                          is_archived: c.is_archived ? 0 : 1,
                        });
                        await onDataReload();
                      } catch (err) {
                        setManageError(
                          err instanceof Error
                            ? err.message
                            : `Failed to update ${c.primary_name}.`,
                        );
                      }
                    }}
                    className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark hover:underline cursor-pointer"
                  >
                    {c.is_archived ? 'Unarchive' : 'Archive'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* GFS Backup Restore Confirmation Modal */}
      <BottomSheetOrModal
        open={pendingRestoreBackup !== null}
        onClose={() => setPendingRestoreBackup(null)}
        title="Restore Local Backup?"
        subtitle="This will overwrite your current local database."
        maxWidthClass="sm:max-w-md"
      >
        <div className="space-y-4">
          <div className="rounded-2xl border border-coral/30 bg-coral/10 p-3 text-xs text-coral">
            Restoring{' '}
            <span className="font-mono font-semibold">
              {pendingRestoreBackup?.fileName}
            </span>{' '}
            will replace all current local transactions, snapshots, accounts,
            and holdings with the backup state.
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => setPendingRestoreBackup(null)}
              className="rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={backupBusy}
              onClick={async () => {
                if (!pendingRestoreBackup) return;
                const { tier, fileName } = pendingRestoreBackup;
                setPendingRestoreBackup(null);
                await handleRestoreRecursiveBackup(tier, fileName);
              }}
              className="rounded-full px-5 py-2 text-xs font-semibold bg-coral text-white disabled:opacity-50 cursor-pointer"
            >
              {backupBusy ? 'Restoring…' : 'Confirm Restore'}
            </button>
          </div>
        </div>
      </BottomSheetOrModal>

      {/* Encrypted Backup Passphrase Modal */}
      <BottomSheetOrModal
        open={backupModalMode !== null}
        onClose={() => {
          setBackupModalMode(null);
          setIoError(null);
        }}
        title={
          backupModalMode === 'export'
            ? 'Encrypt Backup (AES-256-GCM)'
            : 'Decrypt Encrypted Backup'
        }
      >
        <form onSubmit={handleEncryptedBackupSubmit} className="space-y-4">
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            {backupModalMode === 'export'
              ? 'Choose a strong passphrase. Your backup will be encrypted locally using PBKDF2-SHA256 + AES-256-GCM.'
              : 'Enter the passphrase used to encrypt this backup file.'}
          </p>
          <input
            type="password"
            value={backupPassphrase}
            onChange={(e) => setBackupPassphrase(e.target.value)}
            placeholder="Passphrase"
            aria-label="Backup passphrase"
            autoFocus
            className="w-full rounded-xl px-3 py-2.5 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
          />
          {ioError && (
            <p className="text-xs text-coral font-medium">{ioError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setBackupModalMode(null);
                setIoError(null);
              }}
              className="rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={ioBusy || !backupPassphrase}
              className="rounded-full px-5 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark disabled:opacity-50 cursor-pointer"
            >
              {backupModalMode === 'export' ? 'Encrypt & Download' : 'Decrypt & Restore'}
            </button>
          </div>
        </form>
      </BottomSheetOrModal>

      {/* Version & Cache Footer */}
      <Card padding="md" className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
          <span className="font-semibold text-ink-light dark:text-ink-dark">
            Version &amp; Cache
          </span>{' '}
          · Build{' '}
          <code className="font-mono text-[11px]">{__APP_BUILD_ID__}</code>
        </div>
        <button
          type="button"
          onClick={() => void forceCheckAndReloadPwa()}
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Check for Update / Force Reload
        </button>
      </Card>
      <RetireEntityModal
        open={retireTarget !== null}
        entity={retireTarget}
        onClose={() => setRetireTarget(null)}
        onSave={async (nextMeta) => {
          if (!retireTarget) return;
          if (retireTarget.kind === 'account') {
            if (onUpdateAccountMetadata) {
              await onUpdateAccountMetadata(retireTarget.account.id, nextMeta);
            } else {
              await getDbClient().accounts.update(retireTarget.account.id, {
                metadata_json: nextMeta,
              });
              await onDataReload();
            }
          } else {
            if (onUpdateHoldingMetadata) {
              await onUpdateHoldingMetadata(retireTarget.holding.id, nextMeta);
            } else {
              await getDbClient().holdings.update(retireTarget.holding.id, {
                metadata_json: nextMeta,
              });
              await onDataReload();
            }
          }
        }}
      />
    </div>
  );
};
