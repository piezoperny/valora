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

  it('setupBundle performs deterministic round-trip encode and decode', () => {
    const input = {
      clientId: '12345.apps.googleusercontent.com',
      pickerApiKey: 'AIzaSyTestKey',
      driveFileId: '1AbCdEfGhIjK',
      driveFileName: 'valora.db',
      quoteProvider: 'finnhub' as const,
      quoteApiKey: 'fh_secret_key',
    };
    const encoded = encodeSetupBundle(input);
    expect(encoded.startsWith('valora-setup:v1:')).toBe(true);
    const decoded = decodeSetupBundle(encoded);
    expect(decoded).toEqual({ v: 1, ...input });
  });
});
