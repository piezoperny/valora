import { getDbClient, type ValoraDbClient } from '../db/dbClient';
import { DEFAULT_CATEGORIES } from '../db/schema.sql';
import { exportTransactionsToCsv } from '../importers/csvExporter';
import type { RowConflict } from '../types/models';
import * as driveClient from './driveClient';
import * as googleAuth from './googleAuth';
import * as googlePicker from './googlePicker';
import { applyConflictResolutions, mergeRemoteDatabase } from './sqliteRowMerger';

const DEFAULT_CATEGORY_IDS = new Set(DEFAULT_CATEGORIES.map((c) => c.id));

export type SyncStatus =
  | 'SYNCED'
  | 'OFFLINE'
  | 'SYNCING'
  | 'CONFLICT'
  | 'NEEDS_RECONNECT'
  | 'UNLINKED';

export type SyncLogAction = 'PULL' | 'PUSH' | 'MERGE' | 'AUTH' | 'BACKUP' | 'ERROR';

export interface SyncLogEntry {
  timestampMs: number;
  action: SyncLogAction;
  statusCode?: number;
  driveModifiedTime?: string;
  bytes?: number;
  message: string;
}

export interface SyncState {
  status: SyncStatus;
  lastSyncedAtMs: number | null;
  pendingChanges: boolean;
  driveFileId: string | null;
  driveFileName: string | null;
  driveModifiedTime: string | null;
  driveFileSizeBytes: number | null;
  headRevisionId: string | null;
  syncLog: SyncLogEntry[];
  conflicts: RowConflict[];
  error: string | null;
  isOnline: boolean;
}

export type SyncStateListener = (state: SyncState) => void;

export interface SyncOrchestratorOptions {
  dbClient?: ValoraDbClient;
  debounceMs?: number;
  visibilityCooldownMs?: number;
  includeCsvMirror?: boolean;
  autoSync?: boolean;
  onAuthExpired?: () => void;
  onBeforeMutateLocalDb?: () => Promise<void> | void;
}

export const DEFAULT_DEBOUNCE_MS = 30_000;
export const DEFAULT_VISIBILITY_COOLDOWN_MS = 120_000;
const MAX_SYNC_LOG_ENTRIES = 20;
export const CSV_MIRROR_STORAGE_KEY = 'valora_gdrive_csv_mirror';
export const AUTO_SYNC_STORAGE_KEY = 'valora_auto_sync';

function readCsvMirrorToggle(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(CSV_MIRROR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readAutoSyncToggle(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(AUTO_SYNC_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function parseFileSizeBytes(size?: string, fallbackBytes?: number): number | null {
  if (size !== undefined && size !== null && size !== '') {
    const parsed = Number(size);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return fallbackBytes !== undefined ? fallbackBytes : null;
}

export class SyncOrchestrator {
  private readonly dbClient: ValoraDbClient;
  private readonly debounceMs: number;
  private readonly visibilityCooldownMs: number;
  private readonly includeCsvMirrorOverride?: boolean;
  private readonly autoSyncOverride?: boolean;
  private readonly onAuthExpired?: () => void;
  private onBeforeMutateLocalDb?: () => Promise<void> | void;

  private state: SyncState;
  private listeners = new Set<SyncStateListener>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubMutate: (() => void) | null = null;
  private initialized = false;
  private syncInFlight: Promise<SyncState> | null = null;
  private localMutationSeq = 0;
  private suppressMutateEvents = false;

  private boundOnlineHandler: (() => void) | null = null;
  private boundOfflineHandler: (() => void) | null = null;
  private boundVisibilityHandler: (() => void) | null = null;
  private boundPageHideHandler: (() => void) | null = null;

  constructor(options: SyncOrchestratorOptions = {}) {
    this.dbClient = options.dbClient ?? getDbClient();
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.visibilityCooldownMs = options.visibilityCooldownMs ?? DEFAULT_VISIBILITY_COOLDOWN_MS;
    this.includeCsvMirrorOverride = options.includeCsvMirror;
    this.autoSyncOverride = options.autoSync;
    this.onAuthExpired = options.onAuthExpired;
    this.onBeforeMutateLocalDb = options.onBeforeMutateLocalDb;

    const online = googleAuth.isNavigatorOnline();
    this.state = {
      status: online ? 'UNLINKED' : 'OFFLINE',
      lastSyncedAtMs: null,
      pendingChanges: false,
      driveFileId: null,
      driveFileName: null,
      driveModifiedTime: null,
      driveFileSizeBytes: null,
      headRevisionId: null,
      syncLog: [],
      conflicts: [],
      error: null,
      isOnline: online,
    };
  }

  setBeforeMutateLocalDbHandler(handler: (() => Promise<void> | void) | undefined): void {
    this.onBeforeMutateLocalDb = handler;
  }

  private isAutoSyncEnabled(): boolean {
    return this.autoSyncOverride ?? readAutoSyncToggle();
  }

  private hasAuthSessionOrRefresh(): boolean {
    return googleAuth.isTokenValid() || googleAuth.hasRefreshToken();
  }

  private async runPreMutateBackup(): Promise<void> {
    if (!this.onBeforeMutateLocalDb) return;
    try {
      await this.onBeforeMutateLocalDb();
    } catch {
      // non-fatal safety backup failure should not block sync
    }
  }

  private getIncludeCsvMirror(): boolean {
    return this.includeCsvMirrorOverride ?? readCsvMirrorToggle();
  }

  getSyncState(): SyncState {
    return {
      ...this.state,
      conflicts: [...this.state.conflicts],
      syncLog: [...this.state.syncLog],
    };
  }

  subscribeSyncState(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSyncState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private appendSyncLog(
    entry: Omit<SyncLogEntry, 'timestampMs'> & { timestampMs?: number },
  ): SyncLogEntry[] {
    const next: SyncLogEntry = {
      timestampMs: entry.timestampMs ?? Date.now(),
      action: entry.action,
      ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
      ...(entry.driveModifiedTime !== undefined
        ? { driveModifiedTime: entry.driveModifiedTime }
        : {}),
      ...(entry.bytes !== undefined ? { bytes: entry.bytes } : {}),
      message: entry.message,
    };
    return [...this.state.syncLog, next].slice(-MAX_SYNC_LOG_ENTRIES);
  }

  private setState(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch };
    const snapshot = this.getSyncState();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    const meta = await this.dbClient.syncMeta.getAll();
    const driveFileId = meta.last_synced_drive_file_id || null;
    const driveFileName = meta.last_synced_drive_file_name || null;
    const headRevisionId = meta.last_synced_revision_id || null;
    const lastSyncedAtMs = meta.last_synced_at_ms ? Number(meta.last_synced_at_ms) : null;
    const pendingChanges = meta.local_dirty === '1';
    const isOnline = googleAuth.isNavigatorOnline();

    let status: SyncStatus = 'UNLINKED';
    if (!isOnline) {
      status = 'OFFLINE';
    } else if (!driveFileId) {
      status = 'UNLINKED';
    } else if (!this.hasAuthSessionOrRefresh()) {
      status = 'NEEDS_RECONNECT';
    } else {
      status = 'SYNCED';
    }

    this.setState({
      status,
      driveFileId,
      driveFileName,
      headRevisionId,
      lastSyncedAtMs: Number.isFinite(lastSyncedAtMs) ? lastSyncedAtMs : null,
      pendingChanges,
      isOnline,
    });

    this.unsubMutate = this.dbClient.onMutate(() => {
      if (this.suppressMutateEvents) return;
      this.localMutationSeq++;
      this.setState({ pendingChanges: true });
      this.scheduleDebouncedSync();
    });

    if (typeof window !== 'undefined') {
      this.boundOnlineHandler = () => {
        this.setState({ isOnline: true });
        if (this.state.driveFileId) {
          if (this.hasAuthSessionOrRefresh()) {
            void this.syncNow();
          } else {
            this.setState({ status: 'NEEDS_RECONNECT' });
          }
        } else {
          this.setState({ status: 'UNLINKED' });
        }
      };
      this.boundOfflineHandler = () => {
        this.setState({ isOnline: false, status: 'OFFLINE' });
      };
      this.boundPageHideHandler = () => {
        if (
          this.isAutoSyncEnabled() &&
          googleAuth.isNavigatorOnline() &&
          this.state.driveFileId &&
          this.hasAuthSessionOrRefresh() &&
          this.state.pendingChanges &&
          this.state.status !== 'CONFLICT'
        ) {
          void this.syncNow();
        }
      };
      window.addEventListener('online', this.boundOnlineHandler);
      window.addEventListener('offline', this.boundOfflineHandler);
      window.addEventListener('pagehide', this.boundPageHideHandler);
    }

    if (typeof document !== 'undefined') {
      this.boundVisibilityHandler = () => {
        if (
          !this.isAutoSyncEnabled() ||
          !googleAuth.isNavigatorOnline() ||
          !this.state.driveFileId ||
          !this.hasAuthSessionOrRefresh() ||
          this.state.status === 'CONFLICT'
        ) {
          return;
        }
        if (document.visibilityState === 'hidden') {
          if (this.state.pendingChanges) {
            void this.syncNow();
          }
          return;
        }
        if (document.visibilityState === 'visible') {
          const lastSync = this.state.lastSyncedAtMs ?? 0;
          const elapsed = Date.now() - lastSync;
          if (this.state.pendingChanges || elapsed >= this.visibilityCooldownMs) {
            void this.syncNow();
          }
        }
      };
      document.addEventListener('visibilitychange', this.boundVisibilityHandler);
    }
  }

  destroy(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.unsubMutate) {
      this.unsubMutate();
      this.unsubMutate = null;
    }
    if (typeof window !== 'undefined') {
      if (this.boundOnlineHandler) {
        window.removeEventListener('online', this.boundOnlineHandler);
      }
      if (this.boundOfflineHandler) {
        window.removeEventListener('offline', this.boundOfflineHandler);
      }
      if (this.boundPageHideHandler) {
        window.removeEventListener('pagehide', this.boundPageHideHandler);
      }
    }
    if (typeof document !== 'undefined' && this.boundVisibilityHandler) {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
    }
    this.initialized = false;
  }

  handleHttpError(status: number, message?: string): void {
    if (status === 401 || status === 403) {
      googleAuth.invalidateAccessToken();
      const errMsg = message ?? `Google Drive API error (${status}): session expired. Please reconnect.`;
      // Preserve pendingChanges / local_dirty in DB
      this.setState({
        status: 'NEEDS_RECONNECT',
        error: errMsg,
        syncLog: this.appendSyncLog({
          action: 'ERROR',
          statusCode: status,
          message: errMsg,
        }),
      });
      this.onAuthExpired?.();
    }
  }

  async linkDriveFileId(fileId: string, fileName?: string): Promise<void> {
    const cleanId = fileId.trim();
    if (!cleanId) return;
    await this.dbClient.syncMeta.set('last_synced_drive_file_id', cleanId);
    if (fileName?.trim()) {
      await this.dbClient.syncMeta.set('last_synced_drive_file_name', fileName.trim());
    }
    const canSync = googleAuth.isNavigatorOnline() && this.hasAuthSessionOrRefresh();
    this.setState({
      driveFileId: cleanId,
      driveFileName: fileName?.trim() || this.state.driveFileName,
      status: !googleAuth.isNavigatorOnline()
        ? 'OFFLINE'
        : canSync
          ? 'SYNCING'
          : 'NEEDS_RECONNECT',
      error: null,
    });
    if (canSync) {
      await this.syncNow();
    }
  }

  async connectDrive(
    clientId: string,
    options: { clientSecret?: string } = {},
  ): Promise<void> {
    try {
      await googleAuth.requestAccessToken(clientId, options);
      this.setState({
        syncLog: this.appendSyncLog({
          action: 'AUTH',
          statusCode: 200,
          message: googleAuth.hasRefreshToken()
            ? 'Signed in to Google Drive (silent refresh enabled)'
            : 'Signed in to Google Drive',
        }),
      });
      const driveFileId =
        this.state.driveFileId ?? (await this.dbClient.syncMeta.get('last_synced_drive_file_id'));
      if (driveFileId) {
        this.setState({
          driveFileId,
          status: 'SYNCING',
          error: null,
        });
        await this.syncNow();
      } else {
        this.setState({
          driveFileId: null,
          status: 'UNLINKED',
          error: null,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isOffline =
        err instanceof googleAuth.GoogleAuthError && err.code === 'OFFLINE';
      this.setState({
        status: isOffline ? 'OFFLINE' : 'NEEDS_RECONNECT',
        error: message,
        syncLog: this.appendSyncLog({
          action: 'ERROR',
          message,
        }),
      });
      throw err;
    }
  }

  private async resolveTokenOrTransition(driveFileId: string | null): Promise<string | null> {
    const existing = googleAuth.getAccessToken();
    if (existing) {
      return existing;
    }
    try {
      const token = await googleAuth.ensureValidAccessToken();
      if (!token) {
        this.setState({
          status: 'NEEDS_RECONNECT',
          ...(driveFileId ? { driveFileId } : {}),
        });
        return null;
      }
      return token;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.setState({
        status: 'NEEDS_RECONNECT',
        ...(driveFileId ? { driveFileId } : {}),
        error: errMsg,
        syncLog: this.appendSyncLog({
          action: 'AUTH',
          message: errMsg,
        }),
      });
      this.onAuthExpired?.();
      return null;
    }
  }

  async pickDriveFile(options: {
    apiKey?: string;
    clientId?: string;
    mode?: 'file' | 'folder';
  } = {}): Promise<googlePicker.PickedDriveItem | null> {
    const token = await this.resolveTokenOrTransition(this.state.driveFileId);
    if (!token) {
      throw new googleAuth.GoogleAuthError(
        'TOKEN_EXPIRED',
        'Google Drive access token is missing or expired',
      );
    }

    const resolvedClientId =
      options.clientId ||
      (typeof window !== 'undefined'
        ? window.localStorage.getItem('valora_gdrive_client_id') || undefined
        : undefined);

    const picked = await googlePicker.openDrivePicker({
      accessToken: token,
      apiKey: options.apiKey,
      clientId: resolvedClientId,
      mode: options.mode ?? 'file',
    });

    if (!picked) {
      return null;
    }

    if (picked.isFolder) {
      const dbBytes = await this.dbClient.exportDatabaseBytes();
      const csv = this.getIncludeCsvMirror()
        ? exportTransactionsToCsv(await this.dbClient.transactions.list())
        : null;
      const { dbFile, csvWarning } = await driveClient.uploadValoraDbAndCsvMirror(token, {
        folderId: picked.id,
        dbBytes,
        transactionsCsv: csv,
      });
      await this.dbClient.syncMeta.set('last_synced_drive_file_id', dbFile.id);
      if (dbFile.headRevisionId) {
        await this.dbClient.syncMeta.set('last_synced_revision_id', dbFile.headRevisionId);
      }
      const now = Date.now();
      await this.dbClient.syncMeta.set('last_synced_at_ms', String(now));
      await this.dbClient.syncMeta.setLocalDirty(false);
      const driveFileSizeBytes = parseFileSizeBytes(dbFile.size, dbBytes.byteLength);
      this.setState({
        driveFileId: dbFile.id,
        driveFileName: dbFile.name,
        driveModifiedTime: dbFile.modifiedTime ?? null,
        driveFileSizeBytes,
        headRevisionId: dbFile.headRevisionId ?? null,
        lastSyncedAtMs: now,
        pendingChanges: false,
        status: 'SYNCED',
        error: null,
        syncLog: this.appendSyncLog({
          action: 'PUSH',
          statusCode: 200,
          driveModifiedTime: dbFile.modifiedTime,
          bytes: dbBytes.byteLength,
          message: csvWarning
            ? `Created ${dbFile.name} in Drive (CSV mirror warning: ${csvWarning})`
            : `Created ${dbFile.name} in Drive`,
        }),
      });
    } else {
      await this.dbClient.syncMeta.set('last_synced_drive_file_id', picked.id);
      this.setState({
        driveFileId: picked.id,
        driveFileName: picked.name,
        error: null,
      });
      await this.syncNow();
    }

    return picked;
  }

  scheduleDebouncedSync(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (!this.isAutoSyncEnabled()) {
      return;
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (
        this.isAutoSyncEnabled() &&
        googleAuth.isNavigatorOnline() &&
        this.state.driveFileId &&
        this.hasAuthSessionOrRefresh() &&
        this.state.status !== 'CONFLICT'
      ) {
        void this.syncNow();
      }
    }, this.debounceMs);
  }

  async syncNow(): Promise<SyncState> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.syncInFlight) {
      return this.syncInFlight;
    }
    this.syncInFlight = this.doSyncNow().finally(() => {
      this.syncInFlight = null;
    });
    return this.syncInFlight;
  }

  private isTransientDrive403(message: string): boolean {
    return /rate.?limit|userRateLimitExceeded|quotaExceeded|quota|tooManyRequests/i.test(
      message,
    );
  }

  private async runSuppressedMutate<T>(fn: () => Promise<T>): Promise<T> {
    this.suppressMutateEvents = true;
    try {
      return await fn();
    } finally {
      this.suppressMutateEvents = false;
    }
  }

  private runExclusive(fn: () => Promise<SyncState>): Promise<SyncState> {
    const prev = this.syncInFlight;
    const next = (prev ? prev.catch(() => {}) : Promise.resolve())
      .then(fn)
      .finally(() => {
        if (this.syncInFlight === next) {
          this.syncInFlight = null;
        }
      });
    this.syncInFlight = next;
    return next;
  }

  private handleSyncFailure(err: unknown): SyncState {
    if (err instanceof driveClient.DriveHttpError) {
      if (err.status === 401) {
        this.handleHttpError(err.status, err.message);
        return this.getSyncState();
      }
      if (err.status === 429 || err.status >= 500 || (err.status === 403 && this.isTransientDrive403(err.message))) {
        const nextStatus: SyncStatus = googleAuth.isNavigatorOnline()
          ? this.state.driveFileId
            ? 'SYNCED'
            : 'UNLINKED'
          : 'OFFLINE';
        this.setState({
          status: nextStatus,
          error: err.message,
          syncLog: this.appendSyncLog({
            action: 'ERROR',
            statusCode: err.status,
            message: err.message,
          }),
        });
        return this.getSyncState();
      }
      if (err.status === 403 || err.status === 404) {
        const errMsg =
          `${err.message} — ` +
          `Tap "Pick valora.db" once to grant access to the file.`;
        this.setState({
          status: 'UNLINKED',
          error: errMsg,
          syncLog: this.appendSyncLog({
            action: 'ERROR',
            statusCode: err.status,
            message: errMsg,
          }),
        });
        return this.getSyncState();
      }
      this.setState({
        status: googleAuth.isNavigatorOnline() ? 'NEEDS_RECONNECT' : 'OFFLINE',
        error: err.message,
        syncLog: this.appendSyncLog({
          action: 'ERROR',
          statusCode: err.status,
          message: err.message,
        }),
      });
      return this.getSyncState();
    }
    const message = err instanceof Error ? err.message : String(err);
    this.setState({
      status: googleAuth.isNavigatorOnline() ? 'NEEDS_RECONNECT' : 'OFFLINE',
      error: message,
      syncLog: this.appendSyncLog({
        action: 'ERROR',
        message,
      }),
    });
    return this.getSyncState();
  }

  private async doSyncNow(): Promise<SyncState> {
    if (!googleAuth.isNavigatorOnline()) {
      this.setState({ isOnline: false, status: 'OFFLINE' });
      return this.getSyncState();
    }

    const meta = await this.dbClient.syncMeta.getAll();
    const driveFileId = this.state.driveFileId ?? (meta.last_synced_drive_file_id || null);
    if (!driveFileId) {
      this.setState({ status: 'UNLINKED', driveFileId: null });
      return this.getSyncState();
    }

    const token = await this.resolveTokenOrTransition(driveFileId);
    if (!token) {
      return this.getSyncState();
    }

    this.setState({ status: 'SYNCING', error: null, driveFileId });

    try {
      const remoteMeta = await driveClient.getFileMetadata(token, driveFileId);
      const lastRevId = meta.last_synced_revision_id || null;
      const lastSyncedAtMs = meta.last_synced_at_ms ? Number(meta.last_synced_at_ms) : 0;
      const localDirty = meta.local_dirty === '1';
      const remoteChanged = !lastRevId || remoteMeta.headRevisionId !== lastRevId;

      if (!remoteChanged && !localDirty) {
        const now = Date.now();
        await this.dbClient.syncMeta.set('last_synced_at_ms', String(now));
        const driveFileSizeBytes = parseFileSizeBytes(remoteMeta.size);
        this.setState({
          status: 'SYNCED',
          lastSyncedAtMs: now,
          pendingChanges: false,
          driveFileName: remoteMeta.name,
          driveModifiedTime: remoteMeta.modifiedTime ?? null,
          driveFileSizeBytes,
          headRevisionId: remoteMeta.headRevisionId ?? lastRevId,
          syncLog: this.appendSyncLog({
            action: 'PULL',
            statusCode: 200,
            driveModifiedTime: remoteMeta.modifiedTime,
            ...(driveFileSizeBytes !== null ? { bytes: driveFileSizeBytes } : {}),
            message: 'Up to date with Google Drive',
          }),
        });
        return this.getSyncState();
      }

      if (!remoteChanged && localDirty) {
        await this.pushLocalToDrive(token, driveFileId);
        return this.getSyncState();
      }

      // Remote changed: download remote bytes
      const remoteBytes = await driveClient.downloadFileBytes(token, driveFileId);

      // If this device has never synced and has no local user data yet,
      // treat it as a clean initial pull so Drive's valora.db loads immediately.
      let treatAsCleanPull = !localDirty;
      if (!treatAsCleanPull && lastSyncedAtMs === 0) {
        const [
          localTxs,
          localSnaps,
          localAccounts,
          localHoldings,
          localHoldingTrades,
          localBudgets,
          localCategories,
        ] = await Promise.all([
          this.dbClient.transactions.list(),
          this.dbClient.snapshots.listMonthly(),
          this.dbClient.accounts?.list?.() ?? Promise.resolve([]),
          this.dbClient.holdings?.list?.() ?? Promise.resolve([]),
          this.dbClient.holdingTrades?.list?.() ?? Promise.resolve([]),
          this.dbClient.categoryBudgets?.list?.() ?? Promise.resolve([]),
          this.dbClient.categories?.list?.() ?? Promise.resolve([]),
        ]);
        const hasCustomCategories = localCategories.some(
          (c) => !DEFAULT_CATEGORY_IDS.has(c.id),
        );
        if (
          localTxs.length === 0 &&
          localSnaps.length === 0 &&
          localAccounts.length === 0 &&
          localHoldings.length === 0 &&
          localHoldingTrades.length === 0 &&
          localBudgets.length === 0 &&
          !hasCustomCategories
        ) {
          treatAsCleanPull = true;
        }
      }

      if (treatAsCleanPull) {
        // Local clean: replace local DB with validated remote DB
        await this.runPreMutateBackup();
        await this.runSuppressedMutate(() =>
          this.dbClient.importDatabaseBytes(remoteBytes),
        );
        const now = Date.now();
        await this.dbClient.syncMeta.set('last_synced_drive_file_id', driveFileId);
        if (remoteMeta.headRevisionId) {
          await this.dbClient.syncMeta.set('last_synced_revision_id', remoteMeta.headRevisionId);
        }
        await this.dbClient.syncMeta.set('last_synced_at_ms', String(now));
        await this.dbClient.syncMeta.setLocalDirty(false);
        const driveFileSizeBytes = parseFileSizeBytes(remoteMeta.size, remoteBytes.byteLength);
        this.setState({
          status: 'SYNCED',
          lastSyncedAtMs: now,
          pendingChanges: false,
          driveFileName: remoteMeta.name,
          driveModifiedTime: remoteMeta.modifiedTime ?? null,
          driveFileSizeBytes,
          headRevisionId: remoteMeta.headRevisionId ?? null,
          error: null,
          syncLog: this.appendSyncLog({
            action: 'PULL',
            statusCode: 200,
            driveModifiedTime: remoteMeta.modifiedTime,
            bytes: remoteBytes.byteLength,
            message: `Pulled ${remoteMeta.name} (${remoteBytes.byteLength} B)`,
          }),
        });
        void this.mirrorDriveBackups(token, remoteBytes, remoteMeta.parents?.[0]);
        return this.getSyncState();
      }

      // Both local dirty AND remote changed -> Smart Row-Level Merge
      await this.runPreMutateBackup();
      const mergeResult = await this.runSuppressedMutate(() =>
        mergeRemoteDatabase(
          this.dbClient,
          remoteBytes,
          lastSyncedAtMs,
        ),
      );

      if (mergeResult.conflicts.length > 0) {
        const driveFileSizeBytes = parseFileSizeBytes(remoteMeta.size, remoteBytes.byteLength);
        this.setState({
          status: 'CONFLICT',
          conflicts: mergeResult.conflicts,
          pendingChanges: true,
          driveFileName: remoteMeta.name,
          driveModifiedTime: remoteMeta.modifiedTime ?? null,
          driveFileSizeBytes,
          headRevisionId: remoteMeta.headRevisionId ?? null,
          syncLog: this.appendSyncLog({
            action: 'MERGE',
            statusCode: 200,
            driveModifiedTime: remoteMeta.modifiedTime,
            bytes: remoteBytes.byteLength,
            message: `Merge detected ${mergeResult.conflicts.length} conflict(s)`,
          }),
        });
        return this.getSyncState();
      }

      this.setState({
        syncLog: this.appendSyncLog({
          action: 'MERGE',
          statusCode: 200,
          driveModifiedTime: remoteMeta.modifiedTime,
          bytes: remoteBytes.byteLength,
          message: 'Merged remote changes cleanly',
        }),
      });
      await this.pushLocalToDrive(token, driveFileId);
      return this.getSyncState();
    } catch (err) {
      return this.handleSyncFailure(err);
    }
  }

  async forcePushToDrive(): Promise<SyncState> {
    return this.runExclusive(async () => {
      if (!googleAuth.isNavigatorOnline()) {
        const errMsg = 'Device is offline.';
        this.setState({
          isOnline: false,
          status: 'OFFLINE',
          error: errMsg,
          syncLog: this.appendSyncLog({ action: 'ERROR', message: errMsg }),
        });
        return this.getSyncState();
      }

      const driveFileId =
        this.state.driveFileId ?? (await this.dbClient.syncMeta.get('last_synced_drive_file_id'));
      if (!driveFileId) {
        const errMsg = 'No Google Drive file linked.';
        this.setState({
          status: 'UNLINKED',
          driveFileId: null,
          error: errMsg,
          syncLog: this.appendSyncLog({ action: 'ERROR', message: errMsg }),
        });
        return this.getSyncState();
      }

      const token = await this.resolveTokenOrTransition(driveFileId);
      if (!token) {
        return this.getSyncState();
      }

      this.setState({ status: 'SYNCING', error: null, driveFileId });
      try {
        await this.pushLocalToDrive(token, driveFileId);
        return this.getSyncState();
      } catch (err) {
        return this.handleSyncFailure(err);
      }
    });
  }

  async forcePullFromDrive(): Promise<SyncState> {
    return this.runExclusive(async () => {
      if (!googleAuth.isNavigatorOnline()) {
        const errMsg = 'Device is offline.';
        this.setState({
          isOnline: false,
          status: 'OFFLINE',
          error: errMsg,
          syncLog: this.appendSyncLog({ action: 'ERROR', message: errMsg }),
        });
        return this.getSyncState();
      }

      const driveFileId =
        this.state.driveFileId ?? (await this.dbClient.syncMeta.get('last_synced_drive_file_id'));
      if (!driveFileId) {
        const errMsg = 'No Google Drive file linked.';
        this.setState({
          status: 'UNLINKED',
          driveFileId: null,
          error: errMsg,
          syncLog: this.appendSyncLog({ action: 'ERROR', message: errMsg }),
        });
        return this.getSyncState();
      }

      const token = await this.resolveTokenOrTransition(driveFileId);
      if (!token) {
        return this.getSyncState();
      }

      this.setState({ status: 'SYNCING', error: null, driveFileId });
      try {
        const remoteMeta = await driveClient.getFileMetadata(token, driveFileId);
        const remoteBytes = await driveClient.downloadFileBytes(token, driveFileId);
        await this.runPreMutateBackup();
        await this.runSuppressedMutate(() =>
          this.dbClient.importDatabaseBytes(remoteBytes),
        );

        const now = Date.now();
        await this.dbClient.syncMeta.set('last_synced_drive_file_id', driveFileId);
        if (remoteMeta.headRevisionId) {
          await this.dbClient.syncMeta.set('last_synced_revision_id', remoteMeta.headRevisionId);
        }
        await this.dbClient.syncMeta.set('last_synced_at_ms', String(now));
        await this.dbClient.syncMeta.setLocalDirty(false);

        const driveFileSizeBytes = parseFileSizeBytes(remoteMeta.size, remoteBytes.byteLength);
        this.setState({
          status: 'SYNCED',
          lastSyncedAtMs: now,
          pendingChanges: false,
          conflicts: [],
          driveFileId,
          driveFileName: remoteMeta.name,
          driveModifiedTime: remoteMeta.modifiedTime ?? null,
          driveFileSizeBytes,
          headRevisionId: remoteMeta.headRevisionId ?? null,
          error: null,
          syncLog: this.appendSyncLog({
            action: 'PULL',
            statusCode: 200,
            driveModifiedTime: remoteMeta.modifiedTime,
            bytes: remoteBytes.byteLength,
            message: `Force pulled ${remoteMeta.name} (${remoteBytes.byteLength} B)`,
          }),
        });
        void this.mirrorDriveBackups(token, remoteBytes, remoteMeta.parents?.[0]);
        return this.getSyncState();
      } catch (err) {
        return this.handleSyncFailure(err);
      }
    });
  }

  private async mirrorDriveBackups(
    token: string,
    dbBytes: Uint8Array,
    valoraFolderId?: string,
  ): Promise<void> {
    if (!this.initialized) return;
    try {
      const { uploaded, pruned } = await driveClient.uploadAndPruneDriveBackups(token, {
        dbBytes,
        valoraFolderId,
      });
      if (!this.initialized) return;
      if (uploaded.length > 0 || pruned.length > 0) {
        this.setState({
          syncLog: this.appendSyncLog({
            action: 'BACKUP',
            statusCode: 200,
            message: `Drive backups mirrored (uploaded: ${uploaded.length}, pruned: ${pruned.length})`,
          }),
        });
      }
    } catch (err) {
      if (!this.initialized) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.setState({
        syncLog: this.appendSyncLog({
          action: 'BACKUP',
          message: `Drive backup warning (non-fatal): ${msg}`,
        }),
      });
    }
  }

  private async pushLocalToDrive(token: string, driveFileId: string): Promise<void> {
    const seqBeforeExport = this.localMutationSeq;
    const dbBytes = await this.dbClient.exportDatabaseBytes();
    const csv = this.getIncludeCsvMirror()
      ? exportTransactionsToCsv(await this.dbClient.transactions.list())
      : null;

    const { dbFile, csvWarning } = await driveClient.uploadValoraDbAndCsvMirror(token, {
      fileId: driveFileId,
      dbBytes,
      transactionsCsv: csv,
    });

    const now = Date.now();
    await this.dbClient.syncMeta.set('last_synced_drive_file_id', dbFile.id);
    if (dbFile.headRevisionId) {
      await this.dbClient.syncMeta.set('last_synced_revision_id', dbFile.headRevisionId);
    }
    await this.dbClient.syncMeta.set('last_synced_at_ms', String(now));

    const hasNewMutations = this.localMutationSeq !== seqBeforeExport;
    await this.dbClient.syncMeta.setLocalDirty(hasNewMutations);

    const driveFileSizeBytes = parseFileSizeBytes(dbFile.size, dbBytes.byteLength);
    this.setState({
      status: 'SYNCED',
      lastSyncedAtMs: now,
      pendingChanges: hasNewMutations,
      conflicts: [],
      driveFileId: dbFile.id,
      driveFileName: dbFile.name,
      driveModifiedTime: dbFile.modifiedTime ?? null,
      driveFileSizeBytes,
      headRevisionId: dbFile.headRevisionId ?? null,
      error: null,
      syncLog: this.appendSyncLog({
        action: 'PUSH',
        statusCode: 200,
        driveModifiedTime: dbFile.modifiedTime,
        bytes: dbBytes.byteLength,
        message: csvWarning
          ? `Pushed ${dbFile.name} (${dbBytes.byteLength} B; CSV mirror warning: ${csvWarning})`
          : `Pushed ${dbFile.name} (${dbBytes.byteLength} B)`,
      }),
    });
    if (hasNewMutations) {
      this.scheduleDebouncedSync();
    }
    void this.mirrorDriveBackups(token, dbBytes, dbFile.parents?.[0]);
  }

  async resolveConflicts(resolutions: RowConflict[]): Promise<SyncState> {
    return this.runExclusive(async () => {
      try {
        await this.runSuppressedMutate(() =>
          applyConflictResolutions(this.dbClient, resolutions),
        );
        this.setState({ conflicts: [] });

        const driveFileId =
          this.state.driveFileId ?? (await this.dbClient.syncMeta.get('last_synced_drive_file_id'));
        const token = googleAuth.isNavigatorOnline()
          ? await this.resolveTokenOrTransition(driveFileId)
          : null;

        if (token && driveFileId && googleAuth.isNavigatorOnline()) {
          this.setState({ status: 'SYNCING', error: null, driveFileId });
          await this.pushLocalToDrive(token, driveFileId);
        } else {
          this.setState({
            status: googleAuth.isNavigatorOnline() ? 'NEEDS_RECONNECT' : 'OFFLINE',
            pendingChanges: true,
          });
        }

        return this.getSyncState();
      } catch (err) {
        return this.handleSyncFailure(err);
      }
    });
  }
}

export function createSyncOrchestrator(
  options: SyncOrchestratorOptions = {},
): SyncOrchestrator {
  return new SyncOrchestrator(options);
}

export const syncOrchestrator = new SyncOrchestrator();
