import { getDbClient, type ValoraDbClient } from '../db/dbClient';
import { exportTransactionsToCsv } from '../importers/csvExporter';
import type { RowConflict } from '../types/models';
import * as driveClient from './driveClient';
import * as googleAuth from './googleAuth';
import * as googlePicker from './googlePicker';
import { applyConflictResolutions, mergeRemoteDatabase } from './sqliteRowMerger';

export type SyncStatus =
  | 'SYNCED'
  | 'OFFLINE'
  | 'SYNCING'
  | 'CONFLICT'
  | 'NEEDS_RECONNECT'
  | 'UNLINKED';

export interface SyncState {
  status: SyncStatus;
  lastSyncedAtMs: number | null;
  pendingChanges: boolean;
  driveFileId: string | null;
  driveFileName: string | null;
  conflicts: RowConflict[];
  error: string | null;
  isOnline: boolean;
}

export type SyncStateListener = (state: SyncState) => void;

export interface SyncOrchestratorOptions {
  dbClient?: ValoraDbClient;
  debounceMs?: number;
  includeCsvMirror?: boolean;
  onAuthExpired?: () => void;
}

const DEFAULT_DEBOUNCE_MS = 5000;

export class SyncOrchestrator {
  private readonly dbClient: ValoraDbClient;
  private readonly debounceMs: number;
  private readonly includeCsvMirror: boolean;
  private readonly onAuthExpired?: () => void;

  private state: SyncState;
  private listeners = new Set<SyncStateListener>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubMutate: (() => void) | null = null;
  private initialized = false;
  private syncInFlight: Promise<SyncState> | null = null;

  private boundOnlineHandler: (() => void) | null = null;
  private boundOfflineHandler: (() => void) | null = null;
  private boundVisibilityHandler: (() => void) | null = null;

  constructor(options: SyncOrchestratorOptions = {}) {
    this.dbClient = options.dbClient ?? getDbClient();
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.includeCsvMirror = options.includeCsvMirror ?? true;
    this.onAuthExpired = options.onAuthExpired;

    const online = googleAuth.isNavigatorOnline();
    this.state = {
      status: online ? 'UNLINKED' : 'OFFLINE',
      lastSyncedAtMs: null,
      pendingChanges: false,
      driveFileId: null,
      driveFileName: null,
      conflicts: [],
      error: null,
      isOnline: online,
    };
  }

  getSyncState(): SyncState {
    return { ...this.state, conflicts: [...this.state.conflicts] };
  }

  subscribeSyncState(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSyncState());
    return () => {
      this.listeners.delete(listener);
    };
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
    const lastSyncedAtMs = meta.last_synced_at_ms ? Number(meta.last_synced_at_ms) : null;
    const pendingChanges = meta.local_dirty === '1';
    const isOnline = googleAuth.isNavigatorOnline();

    let status: SyncStatus = 'UNLINKED';
    if (!isOnline) {
      status = 'OFFLINE';
    } else if (!driveFileId) {
      status = 'UNLINKED';
    } else if (!googleAuth.isTokenValid()) {
      status = 'NEEDS_RECONNECT';
    } else if (pendingChanges) {
      status = 'SYNCED';
    } else {
      status = 'SYNCED';
    }

    this.setState({
      status,
      driveFileId,
      lastSyncedAtMs: Number.isFinite(lastSyncedAtMs) ? lastSyncedAtMs : null,
      pendingChanges,
      isOnline,
    });

    this.unsubMutate = this.dbClient.onMutate(() => {
      this.setState({ pendingChanges: true });
      this.scheduleDebouncedSync();
    });

    if (typeof window !== 'undefined') {
      this.boundOnlineHandler = () => {
        this.setState({ isOnline: true });
        if (this.state.driveFileId) {
          if (googleAuth.isTokenValid()) {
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
      window.addEventListener('online', this.boundOnlineHandler);
      window.addEventListener('offline', this.boundOfflineHandler);
    }

    if (typeof document !== 'undefined') {
      this.boundVisibilityHandler = () => {
        if (
          document.visibilityState === 'visible' &&
          googleAuth.isNavigatorOnline() &&
          this.state.driveFileId &&
          googleAuth.isTokenValid() &&
          this.state.status !== 'CONFLICT'
        ) {
          void this.syncNow();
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
    }
    if (typeof document !== 'undefined' && this.boundVisibilityHandler) {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
    }
    this.initialized = false;
  }

  handleHttpError(status: number): void {
    if (status === 401 || status === 403) {
      googleAuth.invalidateAccessToken();
      // Preserve pendingChanges / local_dirty in DB
      this.setState({
        status: 'NEEDS_RECONNECT',
        error: 'Google Drive session expired. Please reconnect.',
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
    this.setState({
      driveFileId: cleanId,
      driveFileName: fileName?.trim() || this.state.driveFileName,
      status: !googleAuth.isNavigatorOnline()
        ? 'OFFLINE'
        : googleAuth.isTokenValid()
          ? 'SYNCING'
          : 'NEEDS_RECONNECT',
      error: null,
    });
    if (googleAuth.isNavigatorOnline() && googleAuth.isTokenValid()) {
      await this.syncNow();
    }
  }

  async connectDrive(clientId: string): Promise<void> {
    try {
      await googleAuth.requestAccessToken(clientId);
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
      });
      throw err;
    }
  }

  async pickDriveFile(options: {
    apiKey?: string;
    mode?: 'file' | 'folder';
  } = {}): Promise<googlePicker.PickedDriveItem | null> {
    const token = googleAuth.getAccessToken();
    if (!token) {
      this.setState({ status: 'NEEDS_RECONNECT' });
      throw new googleAuth.GoogleAuthError(
        'TOKEN_EXPIRED',
        'Google Drive access token is missing or expired',
      );
    }

    const picked = await googlePicker.openDrivePicker({
      accessToken: token,
      apiKey: options.apiKey,
      mode: options.mode ?? 'file',
    });

    if (!picked) {
      return null;
    }

    if (picked.isFolder) {
      const dbBytes = await this.dbClient.exportDatabaseBytes();
      const csv = this.includeCsvMirror
        ? exportTransactionsToCsv(await this.dbClient.transactions.list())
        : null;
      const { dbFile } = await driveClient.uploadValoraDbAndCsvMirror(token, {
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
      this.setState({
        driveFileId: dbFile.id,
        driveFileName: dbFile.name,
        lastSyncedAtMs: now,
        pendingChanges: false,
        status: 'SYNCED',
        error: null,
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
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (
        googleAuth.isNavigatorOnline() &&
        this.state.driveFileId &&
        googleAuth.isTokenValid() &&
        this.state.status !== 'CONFLICT'
      ) {
        void this.syncNow();
      }
    }, this.debounceMs);
  }

  async syncNow(): Promise<SyncState> {
    if (this.syncInFlight) {
      return this.syncInFlight;
    }
    this.syncInFlight = this.doSyncNow().finally(() => {
      this.syncInFlight = null;
    });
    return this.syncInFlight;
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

    const token = googleAuth.getAccessToken();
    if (!token) {
      this.setState({ status: 'NEEDS_RECONNECT', driveFileId });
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
        this.setState({
          status: 'SYNCED',
          lastSyncedAtMs: now,
          pendingChanges: false,
          driveFileName: remoteMeta.name,
        });
        return this.getSyncState();
      }

      if (!remoteChanged && localDirty) {
        await this.pushLocalToDrive(token, driveFileId);
        return this.getSyncState();
      }

      // Remote changed: download remote bytes
      const remoteBytes = await driveClient.downloadFileBytes(token, driveFileId);

      // If this device has never synced and has no local transactions/snapshots yet,
      // treat it as a clean initial pull so Drive's valora.db loads immediately.
      let treatAsCleanPull = !localDirty;
      if (!treatAsCleanPull && lastSyncedAtMs === 0) {
        const [localTxs, localSnaps] = await Promise.all([
          this.dbClient.transactions.list(),
          this.dbClient.snapshots.listMonthly(),
        ]);
        if (localTxs.length === 0 && localSnaps.length === 0) {
          treatAsCleanPull = true;
        }
      }

      if (treatAsCleanPull) {
        // Local clean: replace local DB with validated remote DB
        await this.dbClient.importDatabaseBytes(remoteBytes);
        const now = Date.now();
        await this.dbClient.syncMeta.set('last_synced_drive_file_id', driveFileId);
        if (remoteMeta.headRevisionId) {
          await this.dbClient.syncMeta.set('last_synced_revision_id', remoteMeta.headRevisionId);
        }
        await this.dbClient.syncMeta.set('last_synced_at_ms', String(now));
        await this.dbClient.syncMeta.setLocalDirty(false);
        this.setState({
          status: 'SYNCED',
          lastSyncedAtMs: now,
          pendingChanges: false,
          driveFileName: remoteMeta.name,
          error: null,
        });
        return this.getSyncState();
      }

      // Both local dirty AND remote changed -> Smart Row-Level Merge
      const mergeResult = await mergeRemoteDatabase(
        this.dbClient,
        remoteBytes,
        lastSyncedAtMs,
      );

      if (mergeResult.conflicts.length > 0) {
        this.setState({
          status: 'CONFLICT',
          conflicts: mergeResult.conflicts,
          pendingChanges: true,
          driveFileName: remoteMeta.name,
        });
        return this.getSyncState();
      }

      await this.pushLocalToDrive(token, driveFileId);
      return this.getSyncState();
    } catch (err) {
      if (err instanceof driveClient.DriveHttpError) {
        if (err.status === 401) {
          this.handleHttpError(err.status);
          return this.getSyncState();
        }
        if (err.status === 403 || err.status === 404) {
          this.setState({
            status: 'UNLINKED',
            error:
              `Google Drive returned HTTP ${err.status} for this File ID. ` +
              `Tap "Pick valora.db" once to grant access to the file.`,
          });
          return this.getSyncState();
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      this.setState({
        status: googleAuth.isNavigatorOnline() ? 'NEEDS_RECONNECT' : 'OFFLINE',
        error: message,
      });
      return this.getSyncState();
    }
  }

  private async pushLocalToDrive(token: string, driveFileId: string): Promise<void> {
    const dbBytes = await this.dbClient.exportDatabaseBytes();
    const csv = this.includeCsvMirror
      ? exportTransactionsToCsv(await this.dbClient.transactions.list())
      : null;

    const { dbFile } = await driveClient.uploadValoraDbAndCsvMirror(token, {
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
    await this.dbClient.syncMeta.setLocalDirty(false);

    this.setState({
      status: 'SYNCED',
      lastSyncedAtMs: now,
      pendingChanges: false,
      conflicts: [],
      driveFileId: dbFile.id,
      driveFileName: dbFile.name,
      error: null,
    });
  }

  async resolveConflicts(resolutions: RowConflict[]): Promise<SyncState> {
    await applyConflictResolutions(this.dbClient, resolutions);
    this.setState({ conflicts: [] });

    const token = googleAuth.getAccessToken();
    const driveFileId =
      this.state.driveFileId ?? (await this.dbClient.syncMeta.get('last_synced_drive_file_id'));

    if (token && driveFileId && googleAuth.isNavigatorOnline()) {
      await this.pushLocalToDrive(token, driveFileId);
    } else {
      this.setState({
        status: googleAuth.isNavigatorOnline() ? 'NEEDS_RECONNECT' : 'OFFLINE',
        pendingChanges: true,
      });
    }

    return this.getSyncState();
  }
}

export function createSyncOrchestrator(
  options: SyncOrchestratorOptions = {},
): SyncOrchestrator {
  return new SyncOrchestrator(options);
}

export const syncOrchestrator = new SyncOrchestrator();
