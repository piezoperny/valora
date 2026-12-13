import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadValoraDbAndCsvMirror } from '../../src/sync/driveClient';
import { decodeSetupBundle, encodeSetupBundle } from '../../src/sync/setupBundle';
import { createSyncOrchestrator } from '../../src/sync/syncOrchestrator';
import * as googleAuth from '../../src/sync/googleAuth';
import * as driveClient from '../../src/sync/driveClient';
import type { ValoraDbClient } from '../../src/db/dbClient';

function createMockDbClient(initialMeta: Record<string, string> = {}): ValoraDbClient {
  const meta = new Map<string, string>(Object.entries(initialMeta));
  let exportedBytes = new Uint8Array([1, 2, 3, 4]);
  const mutateListeners = new Set<() => void>();

  return {
    onMutate: (listener: () => void) => {
      mutateListeners.add(listener);
      return () => mutateListeners.delete(listener);
    },
    exportDatabaseBytes: vi.fn(async () => exportedBytes),
    importDatabaseBytes: vi.fn(async (bytes: Uint8Array) => {
      exportedBytes = new Uint8Array(bytes);
    }),
    syncMeta: {
      get: vi.fn(async (key: string) => meta.get(key) ?? null),
      set: vi.fn(async (key: string, value: string) => {
        meta.set(key, value);
      }),
      getAll: vi.fn(async () => Object.fromEntries(meta.entries())),
      setLocalDirty: vi.fn(async (dirty: boolean) => {
        meta.set('local_dirty', dirty ? '1' : '0');
      }),
    },
    transactions: {
      list: vi.fn(async () => []),
    },
    snapshots: {
      listMonthly: vi.fn(async () => []),
    },
  } as unknown as ValoraDbClient;
}

describe('Workstream A: Drive Client, SyncOrchestrator & SetupBundle', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uploadValoraDbAndCsvMirror succeeds for valora.db even when parent-folder CSV mirror returns 403', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/upload/drive/v3/files/file-123') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            id: 'file-123',
            name: 'valora.db',
            headRevisionId: 'rev-2',
            modifiedTime: '2026-12-01T15:00:00.000Z',
            parents: ['folder-999'],
            size: '4096',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/drive/v3/files?')) {
        return new Response(
          JSON.stringify({ error: { message: 'Insufficient Permission for parent folder' } }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await uploadValoraDbAndCsvMirror('tok-1', {
      fileId: 'file-123',
      dbBytes: new Uint8Array([10, 20, 30]),
      transactionsCsv: 'id,amount\n1,100',
    });

    expect(result.dbFile.id).toBe('file-123');
    expect(result.dbFile.headRevisionId).toBe('rev-2');
    expect(result.csvFile).toBeNull();
    expect(result.csvWarning).toContain('403');
    expect(result.csvWarning).toContain('Insufficient Permission for parent folder');
  });

  it('connectDrive() with a linked driveFileId pulls remote valora.db and populates driveModifiedTime + syncLog', async () => {
    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-abc',
      local_dirty: '0',
    });

    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'requestAccessToken').mockResolvedValue({
      accessToken: 'tok-abc',
      expiresAtMs: Date.now() + 3600_000,
      scope: 'https://www.googleapis.com/auth/drive.file',
    });
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-abc');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);

    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-abc',
      name: 'valora.db',
      headRevisionId: 'rev-10',
      modifiedTime: '2026-12-01T14:00:00.000Z',
      size: '2048',
    });
    vi.spyOn(driveClient, 'downloadFileBytes').mockResolvedValue(new Uint8Array([9, 8, 7]));

    const orchestrator = createSyncOrchestrator({ dbClient });
    await orchestrator.init();
    await orchestrator.connectDrive('client-id-1');

    const state = orchestrator.getSyncState();
    expect(state.status).toBe('SYNCED');
    expect(state.error).toBeNull();
    expect(state.driveModifiedTime).toBe('2026-12-01T14:00:00.000Z');
    expect(state.driveFileSizeBytes).toBe(2048);
    expect(state.headRevisionId).toBe('rev-10');
    expect(state.syncLog.some((e) => e.action === 'AUTH')).toBe(true);
    expect(state.syncLog.some((e) => e.action === 'PULL' && e.bytes === 3)).toBe(true);
  });

  it('syncNow() never swallows DriveHttpError into a fake success state', async () => {
    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-404',
    });

    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-abc');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    vi.spyOn(driveClient, 'getFileMetadata').mockRejectedValue(
      new driveClient.DriveHttpError(404, 'Google Drive API error (404): File not found: file-404'),
    );

    const orchestrator = createSyncOrchestrator({ dbClient });
    await orchestrator.init();
    const state = await orchestrator.syncNow();

    expect(state.status).toBe('UNLINKED');
    expect(state.error).toContain('404');
    expect(state.error).toContain('File not found: file-404');
    expect(state.syncLog.at(-1)?.action).toBe('ERROR');
    expect(state.syncLog.at(-1)?.statusCode).toBe(404);
  });

  it('forcePushToDrive() and forcePullFromDrive() update syncLog, lastSyncedAtMs, headRevisionId, driveModifiedTime, and driveFileSizeBytes', async () => {
    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-xyz',
    });

    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-xyz');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);

    const uploadSpy = vi.spyOn(driveClient, 'uploadValoraDbAndCsvMirror').mockResolvedValue({
      dbFile: {
        id: 'file-xyz',
        name: 'valora.db',
        headRevisionId: 'rev-push-1',
        modifiedTime: '2026-12-01T15:10:00.000Z',
        size: '5120',
      },
      csvFile: null,
    });

    const orchestrator = createSyncOrchestrator({ dbClient });
    await orchestrator.init();

    const pushState = await orchestrator.forcePushToDrive();
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(pushState.status).toBe('SYNCED');
    expect(pushState.headRevisionId).toBe('rev-push-1');
    expect(pushState.driveModifiedTime).toBe('2026-12-01T15:10:00.000Z');
    expect(pushState.driveFileSizeBytes).toBe(5120);
    expect(pushState.lastSyncedAtMs).toBeTypeOf('number');
    expect(pushState.syncLog.at(-1)?.action).toBe('PUSH');

    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-xyz',
      name: 'valora.db',
      headRevisionId: 'rev-pull-2',
      modifiedTime: '2026-12-01T15:20:00.000Z',
      size: '6144',
    });
    vi.spyOn(driveClient, 'downloadFileBytes').mockResolvedValue(new Uint8Array([42, 43]));

    const pullState = await orchestrator.forcePullFromDrive();
    expect(pullState.status).toBe('SYNCED');
    expect(pullState.headRevisionId).toBe('rev-pull-2');
    expect(pullState.driveModifiedTime).toBe('2026-12-01T15:20:00.000Z');
    expect(pullState.driveFileSizeBytes).toBe(6144);
    expect(pullState.syncLog.at(-1)?.action).toBe('PULL');
    expect(pullState.syncLog.at(-1)?.bytes).toBe(2);
  });

  it('setupBundle performs deterministic round-trip encode and decode including optional clientSecret', () => {
    const input = {
      clientId: '12345.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-test-secret',
      pickerApiKey: 'AIzaSyTestKey',
      driveFileId: '1AbCdEfGhIjK',
      driveFileName: 'valora.db',
    };
    const encoded = encodeSetupBundle(input);
    expect(encoded.startsWith('valora-setup:v1:')).toBe(true);
    const decoded = decodeSetupBundle(encoded);
    expect(decoded).toEqual({ v: 1, ...input });
    expect('refreshToken' in decoded).toBe(false);
  });

  it('debounces post-mutation sync to 30_000ms, flushes on hide when dirty, and throttles visible checks to 120_000ms', async () => {
    vi.useFakeTimers();
    try {
      const windowListeners = new Map<string, Set<() => void>>();
      const docListeners = new Map<string, Set<() => void>>();
      const mockDocument = {
        visibilityState: 'visible',
        addEventListener: (type: string, fn: () => void) => {
          if (!docListeners.has(type)) docListeners.set(type, new Set());
          docListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: () => void) => {
          docListeners.get(type)?.delete(fn);
        },
      };
      const mockWindow = {
        addEventListener: (type: string, fn: () => void) => {
          if (!windowListeners.has(type)) windowListeners.set(type, new Set());
          windowListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: () => void) => {
          windowListeners.get(type)?.delete(fn);
        },
      };
      vi.stubGlobal('window', mockWindow);
      vi.stubGlobal('document', mockDocument);

      const mutateListeners = new Set<() => void>();
      const baseClient = createMockDbClient({
        last_synced_drive_file_id: 'file-debounce',
        last_synced_revision_id: 'rev-1',
        local_dirty: '0',
      });
      const dbClient = {
        ...baseClient,
        onMutate: (listener: () => void) => {
          mutateListeners.add(listener);
          return () => mutateListeners.delete(listener);
        },
      } as unknown as ValoraDbClient;

      vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
      vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-debounce');
      vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
      const metadataSpy = vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
        id: 'file-debounce',
        name: 'valora.db',
        headRevisionId: 'rev-1',
        modifiedTime: '2026-12-01T16:00:00.000Z',
        size: '1024',
      });

      const orchestrator = createSyncOrchestrator({ dbClient });
      await orchestrator.init();

      // Trigger mutation -> schedules 30_000ms debounce
      for (const listener of mutateListeners) listener();
      expect(orchestrator.getSyncState().pendingChanges).toBe(true);

      // Should NOT fire at 5s or 29s
      await vi.advanceTimersByTimeAsync(5_000);
      expect(metadataSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(24_000);
      expect(metadataSpy).not.toHaveBeenCalled();

      // SHOULD fire at 30_000ms
      await vi.advanceTimersByTimeAsync(1_000);
      expect(metadataSpy).toHaveBeenCalledTimes(1);

      // visibilitychange to visible within 120s cooldown when clean -> throttled
      mockDocument.visibilityState = 'visible';
      for (const fn of docListeners.get('visibilitychange') ?? []) fn();
      await vi.advanceTimersByTimeAsync(0);
      expect(metadataSpy).toHaveBeenCalledTimes(1);

      // After 120s cooldown, visible triggers sync
      await vi.advanceTimersByTimeAsync(120_000);
      for (const fn of docListeners.get('visibilitychange') ?? []) fn();
      await vi.advanceTimersByTimeAsync(0);
      expect(metadataSpy).toHaveBeenCalledTimes(2);

      // Mutation + visibilitychange to hidden flushes immediately
      for (const listener of mutateListeners) listener();
      mockDocument.visibilityState = 'hidden';
      for (const fn of docListeners.get('visibilitychange') ?? []) fn();
      await vi.advanceTimersByTimeAsync(0);
      expect(metadataSpy).toHaveBeenCalledTimes(3);

      // online event fires immediately
      for (const fn of windowListeners.get('online') ?? []) fn();
      await vi.advanceTimersByTimeAsync(0);
      expect(metadataSpy).toHaveBeenCalledTimes(4);

      orchestrator.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('exchanges auth code for refresh token and silently refreshes expired access tokens', async () => {
    const storage = new Map<string, string>();
    const mockWindow = {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      },
      google: {
        accounts: {
          oauth2: {
            initTokenClient: vi.fn(),
            initCodeClient: vi.fn((cfg: { callback: (r: { code: string }) => void }) => ({
              requestCode: () => cfg.callback({ code: 'auth-code-123' }),
            })),
          },
        },
      },
    };
    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', { querySelector: () => null });
    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = String(init?.body ?? '');
      if (bodyStr.includes('grant_type=authorization_code')) {
        return new Response(
          JSON.stringify({
            access_token: 'access-1',
            expires_in: 3600,
            refresh_token: 'refresh-xyz',
            scope: googleAuth.GOOGLE_DRIVE_FILE_SCOPE,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (bodyStr.includes('grant_type=refresh_token')) {
        return new Response(
          JSON.stringify({
            access_token: 'access-2-refreshed',
            expires_in: 3600,
            scope: googleAuth.GOOGLE_DRIVE_FILE_SCOPE,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Bad request', { status: 400 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const session = await googleAuth.requestAccessToken('client-id-1', {
      clientSecret: 'client-secret-1',
    });
    expect(session.accessToken).toBe('access-1');
    expect(storage.get(googleAuth.GDRIVE_REFRESH_TOKEN_STORAGE_KEY)).toBe('refresh-xyz');

    // Simulate 1-hour access token expiry
    googleAuth.invalidateAccessToken();
    expect(googleAuth.getAccessToken()).toBeNull();

    // Silent background refresh
    storage.set(googleAuth.GDRIVE_CLIENT_ID_STORAGE_KEY, 'client-id-1');
    storage.set(googleAuth.GDRIVE_CLIENT_SECRET_STORAGE_KEY, 'client-secret-1');
    const refreshed = await googleAuth.ensureValidAccessToken();
    expect(refreshed).toBe('access-2-refreshed');
    expect(googleAuth.getAccessToken()).toBe('access-2-refreshed');

    googleAuth.invalidateAccessToken();
    googleAuth.setStoredRefreshToken(null);
  });

  it('invokes onBeforeMutateLocalDb backup hook before importing remote DB on pull', async () => {
    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-backup',
      local_dirty: '0',
    });
    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'ensureValidAccessToken').mockResolvedValue('tok-backup');
    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-backup',
      name: 'valora.db',
      headRevisionId: 'rev-new',
      modifiedTime: '2026-12-02T10:00:00.000Z',
      size: '512',
    });
    vi.spyOn(driveClient, 'downloadFileBytes').mockResolvedValue(new Uint8Array([1, 2, 3]));

    const onBeforeMutateLocalDb = vi.fn(async () => {});
    const orchestrator = createSyncOrchestrator({ dbClient, onBeforeMutateLocalDb });
    await orchestrator.init();
    const state = await orchestrator.syncNow();

    expect(state.status).toBe('SYNCED');
    expect(onBeforeMutateLocalDb).toHaveBeenCalledTimes(1);
    orchestrator.destroy();
  });

  it('distinguishes 403 rate-limit and 429/5xx transient errors from genuine 403 UNLINKED and 401 NEEDS_RECONNECT', async () => {
    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-rate',
    });
    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-rate');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);

    const metaSpy = vi.spyOn(driveClient, 'getFileMetadata');
    const orchestrator = createSyncOrchestrator({ dbClient });
    await orchestrator.init();

    // 429 transient -> stays linked (SYNCED), logs ERROR
    metaSpy.mockRejectedValueOnce(new driveClient.DriveHttpError(429, 'Too Many Requests'));
    let state = await orchestrator.syncNow();
    expect(state.status).toBe('SYNCED');
    expect(state.error).toContain('Too Many Requests');
    expect(state.syncLog.at(-1)?.action).toBe('ERROR');

    // 403 rateLimitExceeded -> stays linked (SYNCED)
    metaSpy.mockRejectedValueOnce(
      new driveClient.DriveHttpError(403, 'User rate limit exceeded (rateLimitExceeded)'),
    );
    state = await orchestrator.syncNow();
    expect(state.status).toBe('SYNCED');

    // Genuine 403 permission loss -> UNLINKED
    metaSpy.mockRejectedValueOnce(
      new driveClient.DriveHttpError(403, 'Insufficient permissions for this file'),
    );
    state = await orchestrator.syncNow();
    expect(state.status).toBe('UNLINKED');

    orchestrator.destroy();
  });

  it('preserves local_dirty when a local mutation happens during pushLocalToDrive and revokes OAuth via fetch fallback', async () => {
    const mutateListeners = new Set<() => void>();
    const baseClient = createMockDbClient({
      last_synced_drive_file_id: 'file-seq',
      last_synced_revision_id: 'rev-1',
      local_dirty: '1',
    });
    const dbClient = {
      ...baseClient,
      onMutate: (listener: () => void) => {
        mutateListeners.add(listener);
        return () => mutateListeners.delete(listener);
      },
    } as unknown as ValoraDbClient;

    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-seq');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-seq',
      name: 'valora.db',
      headRevisionId: 'rev-1',
    });
    vi.spyOn(driveClient, 'uploadValoraDbAndCsvMirror').mockImplementation(async () => {
      // Simulate user mutating local DB while upload is in flight
      mutateListeners.forEach((fn) => fn());
      return {
        dbFile: { id: 'file-seq', name: 'valora.db', headRevisionId: 'rev-2' },
        csvFile: null,
      };
    });

    const orchestrator = createSyncOrchestrator({ dbClient, autoSync: false });
    await orchestrator.init();
    const state = await orchestrator.syncNow();
    expect(state.pendingChanges).toBe(true);
    expect(dbClient.syncMeta.setLocalDirty).toHaveBeenLastCalledWith(true);
    orchestrator.destroy();

    // Test revokeAccessToken fetch fallback
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      },
    });
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) => new Response('', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    googleAuth.setStoredRefreshToken('tok-to-revoke');
    googleAuth.setInMemorySession({
      accessToken: 'access-tok-secondary',
      expiresAtMs: Date.now() + 600_000,
      scope: googleAuth.GOOGLE_DRIVE_FILE_SCOPE,
    });
    await googleAuth.revokeAccessToken();
    // Refresh token is prioritized over access token and sent in POST body (not URL query string)
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [revokeUrl, revokeInit] = fetchMock.mock.calls[0];
    expect(revokeUrl).toBe('https://oauth2.googleapis.com/revoke');
    expect(revokeInit?.method).toBe('POST');
    expect(revokeInit?.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(revokeInit?.body).toBe('token=tok-to-revoke');
  });

  it('does not poison _sync_meta.last_synced_at_ms on no-op pull and guards clean pull against concurrent local writes', async () => {
    const mutateListeners = new Set<() => void>();
    const baseClient = createMockDbClient({
      last_synced_drive_file_id: 'file-noop',
      last_synced_revision_id: 'rev-1',
      last_synced_at_ms: '1000',
      local_dirty: '0',
    });
    const dbClient = {
      ...baseClient,
      onMutate: (listener: () => void) => {
        mutateListeners.add(listener);
        return () => mutateListeners.delete(listener);
      },
    } as unknown as ValoraDbClient;

    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-noop');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);

    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-noop',
      name: 'valora.db',
      headRevisionId: 'rev-1',
      size: '512',
    });

    const orchestrator = createSyncOrchestrator({ dbClient, autoSync: false });
    await orchestrator.init();
    const state = await orchestrator.syncNow();
    expect(state.status).toBe('SYNCED');
    // Watermark must remain 1000 (not overwritten with Date.now())
    expect(await dbClient.syncMeta.get('last_synced_at_ms')).toBe('1000');
    expect(state.lastSyncedAtMs).toBe(1000);
    // File name persisted
    expect(await dbClient.syncMeta.get('last_synced_drive_file_name')).toBe('valora.db');

    // Now test concurrent local write during downloadFileBytes: MUST NOT call importDatabaseBytes
    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-noop',
      name: 'valora.db',
      headRevisionId: 'rev-2',
      size: '512',
    });
    vi.spyOn(driveClient, 'downloadFileBytes').mockImplementation(async () => {
      // Simulate local write occurring while remote bytes are downloading
      mutateListeners.forEach((fn) => fn());
      await dbClient.syncMeta.setLocalDirty(true);
      return new Uint8Array([1, 2, 3]);
    });
    const mergeMod = await import('../../src/sync/sqliteRowMerger');
    const mergeSpy = vi.spyOn(mergeMod, 'mergeRemoteDatabase').mockResolvedValue({
      insertedCount: 0,
      updatedCount: 0,
      deletedCount: 0,
      conflicts: [],
    });
    vi.spyOn(driveClient, 'uploadValoraDbAndCsvMirror').mockResolvedValue({
      dbFile: { id: 'file-noop', name: 'valora.db', headRevisionId: 'rev-3' },
      csvFile: null,
    });

    await orchestrator.syncNow();
    expect(dbClient.importDatabaseBytes).not.toHaveBeenCalled();
    expect(mergeSpy).toHaveBeenCalledTimes(1);
    orchestrator.destroy();
  });

  it('pauses auto-sync after restore (persisted across reload), blocks auto triggers, and clears on resume/forcePush/unlink', async () => {
    const windowListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();
    vi.stubGlobal('window', {
      addEventListener: (t: string, fn: () => void) => {
        if (!windowListeners.has(t)) windowListeners.set(t, new Set());
        windowListeners.get(t)!.add(fn);
      },
      removeEventListener: (t: string, fn: () => void) => windowListeners.get(t)?.delete(fn),
    });
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      addEventListener: (t: string, fn: () => void) => {
        if (!docListeners.has(t)) docListeners.set(t, new Set());
        docListeners.get(t)!.add(fn);
      },
      removeEventListener: (t: string, fn: () => void) => docListeners.get(t)?.delete(fn),
    });

    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-restore',
      last_synced_revision_id: 'rev-1',
      local_dirty: '0',
    });

    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-restore');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    const metaSpy = vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-restore',
      name: 'valora.db',
      headRevisionId: 'rev-2',
    });
    const uploadSpy = vi.spyOn(driveClient, 'uploadValoraDbAndCsvMirror').mockResolvedValue({
      dbFile: { id: 'file-restore', name: 'valora.db', headRevisionId: 'rev-3' },
      csvFile: null,
    });

    const orch1 = createSyncOrchestrator({ dbClient, autoSync: true, debounceMs: 50 });
    await orch1.init();
    await orch1.pauseSyncAfterRestore();

    expect(orch1.getSyncState().syncPausedReason).toBe('restore');
    expect(await dbClient.syncMeta.get('sync_paused_reason')).toBe('restore');
    expect(await dbClient.syncMeta.get('local_dirty')).toBe('1');

    // Auto-sync triggers must NOT pull or merge while paused
    orch1.scheduleDebouncedSync();
    for (const fn of windowListeners.get('online') ?? []) fn();
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    await orch1.syncNow();
    expect(metaSpy).not.toHaveBeenCalled();
    orch1.destroy();

    // Simulate page reload: fresh orchestrator reads sync_paused_reason from _sync_meta
    const orch2 = createSyncOrchestrator({ dbClient, autoSync: true });
    await orch2.init();
    expect(orch2.getSyncState().syncPausedReason).toBe('restore');
    await orch2.syncNow();
    expect(metaSpy).not.toHaveBeenCalled();

    // forcePushToDrive clears syncPausedReason
    await orch2.forcePushToDrive();
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(orch2.getSyncState().syncPausedReason).toBeNull();
    expect(await dbClient.syncMeta.get('sync_paused_reason')).toBe('');

    // Pause again -> unlinkDrive clears syncPausedReason
    await orch2.pauseSyncAfterRestore();
    expect(orch2.getSyncState().syncPausedReason).toBe('restore');
    await orch2.unlinkDrive();
    expect(orch2.getSyncState().syncPausedReason).toBeNull();
    expect(await dbClient.syncMeta.get('sync_paused_reason')).toBe('');

    // Re-link, pause, and resumeSyncAfterRestore triggers syncNow
    await dbClient.syncMeta.set('last_synced_drive_file_id', 'file-restore');
    await dbClient.syncMeta.set('last_synced_revision_id', 'rev-2');
    await orch2.refreshStateFromDb();
    await orch2.pauseSyncAfterRestore();
    await orch2.resumeSyncAfterRestore();
    expect(orch2.getSyncState().syncPausedReason).toBeNull();
    expect(metaSpy).toHaveBeenCalled();

    orch2.destroy();
  });

  it('resets watermark & revision when switching Drive files, guards resolveConflicts against newer remote revision, and handles transient refresh errors', async () => {
    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-A',
      last_synced_drive_file_name: 'old.db',
      last_synced_revision_id: 'rev-A',
      last_synced_at_ms: '999999',
      local_dirty: '0',
    });

    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-switch');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-B',
      name: 'new.db',
      headRevisionId: 'rev-B1',
    });
    vi.spyOn(driveClient, 'downloadFileBytes').mockResolvedValue(new Uint8Array([7, 8, 9]));

    const orch = createSyncOrchestrator({ dbClient, autoSync: false });
    await orch.init();

    // Spy on set calls to verify reset happened before pull
    const setSpy = dbClient.syncMeta.set as ReturnType<typeof vi.fn>;
    await orch.linkDriveFileId('file-B', 'new.db');
    expect(setSpy).toHaveBeenCalledWith('last_synced_revision_id', '');
    expect(setSpy).toHaveBeenCalledWith('last_synced_at_ms', '0');
    expect(setSpy).toHaveBeenCalledWith('last_synced_drive_file_name', 'new.db');

    // Transient refresh error (HTTP 503) must NOT call onAuthExpired or set NEEDS_RECONNECT
    const onAuthExpired = vi.fn();
    const orchTransient = createSyncOrchestrator({ dbClient, onAuthExpired });
    await orchTransient.init();
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue(null);
    vi.spyOn(googleAuth, 'ensureValidAccessToken').mockRejectedValueOnce(
      new googleAuth.GoogleAuthError('TRANSIENT_ERROR', 'Temporary 503', false),
    );
    const transientState = await orchTransient.syncNow();
    expect(transientState.status).toBe('SYNCED'); // kept linked, NOT NEEDS_RECONNECT
    expect(transientState.error).toContain('503');
    expect(onAuthExpired).not.toHaveBeenCalled();

    // Permanent invalid_grant DOES transition to NEEDS_RECONNECT and calls onAuthExpired
    vi.spyOn(googleAuth, 'ensureValidAccessToken').mockRejectedValueOnce(
      new googleAuth.GoogleAuthError('TOKEN_EXPIRED', 'invalid_grant', true),
    );
    const expiredState = await orchTransient.syncNow();
    expect(expiredState.status).toBe('NEEDS_RECONNECT');
    expect(onAuthExpired).toHaveBeenCalledTimes(1);

    // resolveConflicts re-checks headRevisionId and runs merge instead of blindly overwriting newer remote
    const mergeMod = await import('../../src/sync/sqliteRowMerger');
    vi.spyOn(mergeMod, 'applyConflictResolutions').mockResolvedValue();
    const mergeSpy = vi.spyOn(mergeMod, 'mergeRemoteDatabase').mockResolvedValue({
      insertedCount: 0,
      updatedCount: 0,
      deletedCount: 0,
      conflicts: [],
    });
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-resolve');
    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-B',
      name: 'new.db',
      headRevisionId: 'rev-B-NEWER', // newer than rev-B1!
    });
    vi.spyOn(driveClient, 'downloadFileBytes').mockResolvedValue(new Uint8Array([1, 2, 3]));
    const uploadSpy = vi.spyOn(driveClient, 'uploadValoraDbAndCsvMirror').mockResolvedValue({
      dbFile: { id: 'file-B', name: 'new.db', headRevisionId: 'rev-B-FINAL' },
      csvFile: null,
    });
    await dbClient.syncMeta.setLocalDirty(true);

    const resolvedState = await orch.resolveConflicts([]);
    expect(mergeSpy).toHaveBeenCalledTimes(1); // merged newer revision before pushing!
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(resolvedState.headRevisionId).toBe('rev-B-FINAL');

    orch.destroy();
    orchTransient.destroy();
  });

  it('caches and serializes mirrorDriveBackups per day and supports Drive escaping, timeouts, pagination, missing parent warning, script cleanup, and malformed setupBundle', async () => {
    // 1. escapeDriveQueryValue escapes backslashes before quotes
    expect(driveClient.escapeDriveQueryValue("O'Reilly\\Valora")).toBe("O\\'Reilly\\\\Valora");

    // 2. Drive timeout converts AbortError into transient DriveNetworkError
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw abortErr;
    }));
    await expect(driveClient.getFileMetadata('tok', 'f1')).rejects.toThrow(
      driveClient.DriveNetworkError,
    );

    // 3. uploadValoraDbAndCsvMirror emits csvWarning when CSV requested and parents omitted
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ id: 'db-no-parent', name: 'valora.db', headRevisionId: 'r1' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    const noParentRes = await driveClient.uploadValoraDbAndCsvMirror('tok', {
      fileId: 'db-no-parent',
      dbBytes: new Uint8Array([1, 2, 3]),
      transactionsCsv: 'date,amount\n2026-12-01,-5',
    });
    expect(noParentRes.csvFile).toBeNull();
    expect(noParentRes.csvWarning).toMatch(/parent folder ID/i);

    // 4. listFiles paginates nextPageToken when paginateAll: true
    let pageCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        pageCalls++;
        const url = String(input);
        if (!url.includes('pageToken=')) {
          return new Response(
            JSON.stringify({
              files: [{ id: 'f1', name: 'valora-2026-12-02.db' }],
              nextPageToken: 'page-2',
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            files: [{ id: 'f2', name: 'valora-2026-12-01.db' }],
          }),
          { status: 200 },
        );
      }),
    );
    const paged = await driveClient.listFiles('tok', { paginateAll: true });
    expect(pageCalls).toBe(2);
    expect(paged.map((f) => f.id)).toEqual(['f1', 'f2']);

    // 5. mirrorDriveBackups caches same-day mirroring so second sync skips redundant Drive calls
    const dbClient = createMockDbClient({
      last_synced_drive_file_id: 'file-cache',
      last_synced_revision_id: 'rev-1',
      local_dirty: '1',
    });
    vi.spyOn(googleAuth, 'isNavigatorOnline').mockReturnValue(true);
    vi.spyOn(googleAuth, 'getAccessToken').mockReturnValue('tok-cache');
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    vi.spyOn(driveClient, 'getFileMetadata').mockResolvedValue({
      id: 'file-cache',
      name: 'valora.db',
      headRevisionId: 'rev-1',
    });
    vi.spyOn(driveClient, 'uploadValoraDbAndCsvMirror').mockResolvedValue({
      dbFile: { id: 'file-cache', name: 'valora.db', headRevisionId: 'rev-2', parents: ['dir-1'] },
      csvFile: null,
    });
    const backupSpy = vi.spyOn(driveClient, 'uploadAndPruneDriveBackups').mockResolvedValue({
      uploaded: ['daily/valora-2026-12-13.db'],
      pruned: [],
      folders: {
        valoraFolderId: 'dir-1',
        backupsFolderId: 'b-1',
        daily: 'd-1',
        monthly: 'm-1',
        yearly: 'y-1',
      },
    });
    const orch = createSyncOrchestrator({ dbClient, autoSync: false });
    await orch.init();
    await orch.forcePushToDrive();
    await new Promise((r) => setTimeout(r, 10));
    await orch.forcePushToDrive();
    await new Promise((r) => setTimeout(r, 10));
    expect(backupSpy).toHaveBeenCalledTimes(1);
    orch.destroy();

    // 6. decodeSetupBundle safely rejects malformed base64, invalid JSON, arrays, and primitives
    expect(() => decodeSetupBundle('valora-setup:v1:!!!not-base64!!!')).toThrow(/Invalid setup bundle/i);
    expect(() => decodeSetupBundle('valora-setup:v1:W10')).toThrow(/must be an object/i); // "[]"
    expect(() => decodeSetupBundle('valora-setup:v1:bnVsbA')).toThrow(/must be an object/i); // "null"
    expect(() => decodeSetupBundle('valora-setup:v1:MTIz')).toThrow(/must be an object/i); // "123"

    // 7. loadGisScript & loadGooglePickerApi remove failed script tags so retries succeed
    const appendedScripts: Array<Record<string, unknown>> = [];
    const removedScripts: Array<Record<string, unknown>> = [];
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {
      querySelector: () => appendedScripts.find((s) => !removedScripts.includes(s)) ?? null,
      createElement: () => {
        const el: Record<string, unknown> = {
          dataset: {},
          remove: () => removedScripts.push(el),
        };
        return el;
      },
      head: {
        appendChild: (el: Record<string, unknown>) => {
          appendedScripts.push(el);
          // First attempt fails; second attempt succeeds
          queueMicrotask(() => {
            if (appendedScripts.length === 1) {
              (el.onerror as (() => void) | undefined)?.();
            } else {
              (window as unknown as Record<string, unknown>).google = {
                accounts: { oauth2: { initTokenClient: vi.fn() } },
              };
              (el.onload as (() => void) | undefined)?.();
            }
          });
        },
      },
    });
    await expect(googleAuth.loadGisScript()).rejects.toThrow(/Failed to load Google Identity Services/i);
    expect(removedScripts).toHaveLength(1);
    await expect(googleAuth.loadGisScript()).resolves.toBeUndefined();

    // Test googlePicker script error cleanup
    const { loadGooglePickerApi } = await import('../../src/sync/googlePicker');
    const pickerScripts: Array<Record<string, unknown>> = [];
    const pickerRemoved: Array<Record<string, unknown>> = [];
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {
      querySelector: () => pickerScripts.find((s) => !pickerRemoved.includes(s)) ?? null,
      createElement: () => {
        const el: Record<string, unknown> = {
          dataset: {},
          remove: () => pickerRemoved.push(el),
        };
        return el;
      },
      head: {
        appendChild: (el: Record<string, unknown>) => {
          pickerScripts.push(el);
          queueMicrotask(() => {
            if (pickerScripts.length === 1) {
              (el.onerror as (() => void) | undefined)?.();
            } else {
              (window as unknown as Record<string, unknown>).gapi = {
                load: (_api: string, cb: () => void) => {
                  (window as unknown as Record<string, unknown>).google = { picker: {} };
                  cb();
                },
              };
              (el.onload as (() => void) | undefined)?.();
            }
          });
        },
      },
    });
    await expect(loadGooglePickerApi()).rejects.toThrow(/Failed to load Google API script/i);
    expect(pickerRemoved).toHaveLength(1);
    await expect(loadGooglePickerApi()).resolves.toBeUndefined();
  });
});
