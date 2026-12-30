import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBackupManager,
  formatBackupFileName,
} from '../../src/backup/backupManager';
import {
  createMemoryBackupStore,
  type LocalBackupStore,
} from '../../src/backup/localBackupStore';
import { createDirectDbClient, type ValoraDbClient } from '../../src/db';
import { uploadAndPruneDriveBackups } from '../../src/sync/driveClient';

describe('Recursive GFS Backups (M1)', () => {
  let dbClient: ValoraDbClient;
  let store: LocalBackupStore;

  beforeEach(async () => {
    dbClient = createDirectDbClient();
    await dbClient.init();
    store = createMemoryBackupStore();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await dbClient.close();
  });

  it('writes daily, monthly, and yearly snapshots and prunes >30 daily and >24 monthly while keeping all yearly', async () => {
    const manager = createBackupManager({ dbClient, store });
    const dummyBytes = await dbClient.exportDatabaseBytes({ vacuum: true });

    // Seed 35 daily backups (days 1..35 across 2026-10 and 2026-11)
    for (let i = 1; i <= 35; i++) {
      const month = i <= 31 ? '10' : '11';
      const day = String(i <= 31 ? i : i - 31).padStart(2, '0');
      const periodKey = `2026-${month}-${day}`;
      await store.writeBackup({
        tier: 'daily',
        fileName: `valora-${periodKey}.db`,
        periodKey,
        createdAtMs: i * 1000,
        sizeBytes: dummyBytes.byteLength,
        bytes: dummyBytes,
      });
    }

    // Seed 26 monthly backups (2024-01 .. 2026-02)
    for (let m = 0; m < 26; m++) {
      const year = 2024 + Math.floor(m / 12);
      const month = String((m % 12) + 1).padStart(2, '0');
      const periodKey = `${year}-${month}`;
      await store.writeBackup({
        tier: 'monthly',
        fileName: `valora-${periodKey}.db`,
        periodKey,
        createdAtMs: m * 1000,
        sizeBytes: dummyBytes.byteLength,
        bytes: dummyBytes,
      });
    }

    // Seed 5 yearly backups (2021..2025)
    for (let y = 2021; y <= 2025; y++) {
      const periodKey = String(y);
      await store.writeBackup({
        tier: 'yearly',
        fileName: `valora-${periodKey}.db`,
        periodKey,
        createdAtMs: y * 1000,
        sizeBytes: dummyBytes.byteLength,
        bytes: dummyBytes,
      });
    }

    const now = new Date(2026, 11, 1); // 2026-12-01 local
    const res = await manager.runBackupCycle({ now });
    const expectedDaily = formatBackupFileName('daily', now);
    const expectedMonthly = formatBackupFileName('monthly', now);
    const expectedYearly = formatBackupFileName('yearly', now);

    expect(res.written.map((w) => w.fileName)).toEqual([
      expectedDaily,
      expectedMonthly,
      expectedYearly,
    ]);

    const all = await manager.listAllBackups();
    expect(all.daily).toHaveLength(30);
    expect(all.daily[0].fileName).toBe(expectedDaily);
    expect(all.monthly).toHaveLength(24);
    expect(all.monthly[0].fileName).toBe(expectedMonthly);
    expect(all.yearly).toHaveLength(6); // 2021..2026 all kept!
    expect(all.yearly.map((y) => y.periodKey)).toContain('2021');
  });

  it('keeps older-version and new-version backups side-by-side when upgrading on the same day', async () => {
    const manager = createBackupManager({ dbClient, store });
    const dummyBytes = await dbClient.exportDatabaseBytes({ vacuum: true });
    const now = new Date(2026, 11, 30, 12, 0, 0);

    // Simulate an earlier same-day backup from v1.0.0
    const oldVersionFile = formatBackupFileName('daily', now, '1.0.0');
    await store.writeBackup({
      tier: 'daily',
      fileName: oldVersionFile,
      periodKey: '2026-12-30',
      createdAtMs: now.getTime() - 60_000,
      sizeBytes: dummyBytes.byteLength,
      bytes: dummyBytes,
    });

    // Running a cycle on the new version writes a distinct version-tagged file without overwriting v1.0.0
    const res = await manager.runBackupCycle({ now });
    const newVersionFile = formatBackupFileName('daily', now);
    expect(newVersionFile).not.toBe(oldVersionFile);
    expect(res.written.map((w) => w.fileName)).toContain(newVersionFile);

    const daily = (await manager.listAllBackups()).daily;
    expect(daily.map((b) => b.fileName)).toEqual([newVersionFile, oldVersionFile]);
  });

  it('restores database state from a stored GFS backup', async () => {
    const manager = createBackupManager({ dbClient, store });
    await dbClient.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: 25,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Before backup',
    });

    const now = new Date(2026, 11, 1);
    await manager.runBackupCycle({ now });

    // Mutate DB after backup
    await dbClient.transactions.create({
      date: '2026-12-02',
      type: 'withdrawal',
      amount: 99,
      primary_category: 'leisure',
      secondary_category: 'hobbies',
      notes: 'After backup',
    });
    expect(await dbClient.transactions.list()).toHaveLength(2);

    // Restore daily backup
    await manager.restoreFromBackup('daily', formatBackupFileName('daily', now));
    const restored = await dbClient.transactions.list();
    expect(restored).toHaveLength(1);
    expect(restored[0].notes).toBe('Before backup');
  });

  it('uploads missing Drive GFS backups under Valora/backups/{daily,monthly,yearly} and prunes expired files', async () => {
    const dailyFiles = Array.from({ length: 31 }, (_, idx) => ({
      id: `d-${idx + 1}`,
      name: `valora-2026-10-${String(idx + 1).padStart(2, '0')}.db`,
    }));

    const deletedIds: string[] = [];
    const uploadedNames: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/drive/v3/files?') && method === 'GET') {
        const decoded = decodeURIComponent(url.replace(/\+/g, ' '));
        if (decoded.includes("name = 'Valora'")) {
          return new Response(JSON.stringify({ files: [{ id: 'valora-root', name: 'Valora' }] }), {
            status: 200,
          });
        }
        if (decoded.includes("name = 'backups'")) {
          return new Response(JSON.stringify({ files: [{ id: 'backups-dir', name: 'backups' }] }), {
            status: 200,
          });
        }
        if (decoded.includes("name = 'daily'")) {
          return new Response(JSON.stringify({ files: [{ id: 'daily-dir', name: 'daily' }] }), {
            status: 200,
          });
        }
        if (decoded.includes("name = 'monthly'")) {
          return new Response(JSON.stringify({ files: [{ id: 'monthly-dir', name: 'monthly' }] }), {
            status: 200,
          });
        }
        if (decoded.includes("name = 'yearly'")) {
          return new Response(JSON.stringify({ files: [{ id: 'yearly-dir', name: 'yearly' }] }), {
            status: 200,
          });
        }
        if (decoded.includes("'daily-dir' in parents")) {
          return new Response(JSON.stringify({ files: dailyFiles }), { status: 200 });
        }
        if (decoded.includes("'monthly-dir' in parents") || decoded.includes("'yearly-dir' in parents")) {
          return new Response(JSON.stringify({ files: [] }), { status: 200 });
        }
      }

      if (url.includes('/upload/drive/v3/files') && method === 'POST') {
        const bodyText = new TextDecoder().decode(init?.body as Uint8Array);
        const match = /"name":"([^"]+)"/.exec(bodyText);
        const name = match ? match[1] : 'unknown.db';
        uploadedNames.push(name);
        return new Response(JSON.stringify({ id: `up-${name}`, name }), { status: 200 });
      }

      if (url.includes('/drive/v3/files/') && method === 'DELETE') {
        const id = url.split('/').pop()!;
        deletedIds.push(id);
        return new Response(null, { status: 204 });
      }

      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const backupDate = new Date(2026, 11, 1);
    const res = await uploadAndPruneDriveBackups('tok-1', {
      dbBytes: new Uint8Array([1, 2, 3]),
      now: backupDate,
    });
    const expectedDaily = formatBackupFileName('daily', backupDate);
    const expectedMonthly = formatBackupFileName('monthly', backupDate);
    const expectedYearly = formatBackupFileName('yearly', backupDate);

    expect(uploadedNames).toEqual([expectedDaily, expectedMonthly, expectedYearly]);
    expect(res.uploaded).toEqual([
      `daily/${expectedDaily}`,
      `monthly/${expectedMonthly}`,
      `yearly/${expectedYearly}`,
    ]);
    // 31 existing + 1 uploaded = 32 daily -> oldest 2 pruned!
    expect(res.pruned).toEqual([
      'daily/valora-2026-10-02.db',
      'daily/valora-2026-10-01.db',
    ]);
    expect(deletedIds).toEqual(['d-2', 'd-1']);
  });

  it('chains force: true behind an in-flight cycle, retries notifyMutation after failure, and checks createWritable in canUseOpfsBackupStore', async () => {
    const dbClient = createDirectDbClient();
    await dbClient.init();
    const store = createMemoryBackupStore();
    const manager = createBackupManager({ dbClient, store });
    const now = new Date(2026, 11, 2, 10, 0, 0);

    // 1. Failing export does not lock out notifyMutation for the same day
    const exportSpy = vi
      .spyOn(dbClient, 'exportDatabaseBytes')
      .mockRejectedValueOnce(new Error('Transient export error'));
    await expect(manager.runBackupCycle({ now })).rejects.toThrow('Transient export error');
    exportSpy.mockRestore();

    // notifyMutation should still trigger a cycle for the same day
    manager.notifyMutation(now);
    await new Promise((r) => setTimeout(r, 50));
    const afterRetry = await manager.listAllBackups();
    expect(afterRetry.daily).toHaveLength(1);

    // 2. force: true while a non-forced cycle is in flight chains a forced write
    const writeSpy = vi.spyOn(store, 'writeBackup');
    const p1 = manager.runBackupCycle({ force: false, now });
    const p2 = manager.runBackupCycle({ force: true, now });
    await Promise.all([p1, p2]);
    // p1 skips (already exists), p2 forces write of daily/monthly/yearly (3 writes)
    expect(writeSpy).toHaveBeenCalledTimes(3);

    // 3. canUseOpfsBackupStore requires FileSystemFileHandle.prototype.createWritable
    const { canUseOpfsBackupStore } = await import('../../src/backup/localBackupStore');
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({}) } });
    vi.stubGlobal('FileSystemFileHandle', { prototype: {} });
    expect(canUseOpfsBackupStore()).toBe(false);

    vi.stubGlobal('FileSystemFileHandle', { prototype: { createWritable: async () => ({}) } });
    expect(canUseOpfsBackupStore()).toBe(true);

    await dbClient.close();
  });

  it('aborts OPFS writable stream on write failure without calling close()', async () => {
    const { createOpfsBackupStore } = await import('../../src/backup/localBackupStore');
    const closeSpy = vi.fn(async () => {});
    const abortSpy = vi.fn(async () => {});
    const writeSpy = vi.fn(async () => {
      throw new Error('QuotaExceededError');
    });

    const mockDir = {
      getDirectoryHandle: vi.fn(async () => mockDir),
      getFileHandle: vi.fn(async () => ({
        createWritable: vi.fn(async () => ({
          write: writeSpy,
          close: closeSpy,
          abort: abortSpy,
        })),
      })),
    };
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn(async () => mockDir),
      },
    });

    const opfsStore = createOpfsBackupStore();
    await expect(
      opfsStore.writeBackup({
        tier: 'daily',
        fileName: 'valora-2026-12-10.db',
        periodKey: '2026-12-10',
        createdAtMs: 1000,
        sizeBytes: 3,
        bytes: new Uint8Array([1, 2, 3]),
      }),
    ).rejects.toThrow('QuotaExceededError');

    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(abortSpy).toHaveBeenCalledTimes(1);
  });

  it('migrates legacy IDB backup store to split backup_meta/backup_blobs and never opens backup_blobs during listBackups()', async () => {
    const {
      createIdbBackupStore,
      IDB_BACKUP_META_STORE,
      IDB_BACKUP_BLOBS_STORE,
    } = await import('../../src/backup/localBackupStore');

    // Simulate an existing v1 IDB with legacy `backups` store containing a record
    const dbStores = new Map<string, Map<string, unknown>>();
    dbStores.set(
      'backups',
      new Map([
        [
          'daily/valora-2026-11-01.db',
          {
            key: 'daily/valora-2026-11-01.db',
            tier: 'daily',
            fileName: 'valora-2026-11-01.db',
            periodKey: '2026-11-01',
            createdAtMs: 1000,
            sizeBytes: 4,
            bytes: new Uint8Array([10, 20, 30, 40]),
          },
        ],
      ]),
    );
    let currentVersion = 1;
    const openedTransactionStores: string[][] = [];

    const makeObjectStore = (storeName: string, tx: Record<string, unknown>) => ({
      put: (val: { key: string }) => {
        dbStores.get(storeName)!.set(val.key, val);
        queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
      },
      delete: (key: string) => {
        dbStores.get(storeName)!.delete(key);
        queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
      },
      get: (key: string) => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          req.result = dbStores.get(storeName)!.get(key);
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
      getAll: () => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          req.result = Array.from(dbStores.get(storeName)!.values());
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
      openCursor: () => {
        const req: Record<string, unknown> = {};
        const entries = Array.from(dbStores.get(storeName)!.values());
        let idx = 0;
        const emitNext = () => {
          if (idx < entries.length) {
            req.result = {
              value: entries[idx],
              continue: () => {
                idx++;
                queueMicrotask(emitNext);
              },
            };
          } else {
            req.result = null;
          }
          (req.onsuccess as (() => void) | undefined)?.();
        };
        queueMicrotask(emitNext);
        return req;
      },
    });

    vi.stubGlobal('indexedDB', {
      open: (_name: string, version: number) => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          const upgradeTx: Record<string, unknown> = {
            objectStore: (n: string) => makeObjectStore(n, upgradeTx),
          };
          const db = {
            objectStoreNames: { contains: (n: string) => dbStores.has(n) },
            createObjectStore: (n: string) => {
              if (!dbStores.has(n)) dbStores.set(n, new Map());
              return makeObjectStore(n, upgradeTx);
            },
            deleteObjectStore: (n: string) => {
              dbStores.delete(n);
            },
            transaction: (names: string | string[]) => {
              const list = Array.isArray(names) ? names : [names];
              openedTransactionStores.push(list);
              const tx: Record<string, unknown> = {
                objectStore: (n: string) => makeObjectStore(n, tx),
              };
              return tx;
            },
            close: () => {},
          };
          req.result = db;
          req.transaction = upgradeTx;
          if (version > currentVersion) {
            currentVersion = version;
            (req.onupgradeneeded as (() => void) | undefined)?.();
            // Wait a tick for async cursor migration to finish before firing onsuccess
            setTimeout(() => {
              (req.onsuccess as (() => void) | undefined)?.();
            }, 10);
          } else {
            (req.onsuccess as (() => void) | undefined)?.();
          }
        });
        return req;
      },
    });

    const idbStore = createIdbBackupStore('test-split-backups');
    const listed = await idbStore.listBackups('daily');
    expect(listed).toHaveLength(1);
    expect(listed[0].fileName).toBe('valora-2026-11-01.db');
    // Legacy store was migrated and deleted
    expect(dbStores.has('backups')).toBe(false);
    // listBackups() ONLY touched backup_meta, never backup_blobs!
    expect(openedTransactionStores).toEqual([[IDB_BACKUP_META_STORE]]);

    // readBackup reads from backup_blobs and returns exact migrated bytes
    const bytes = await idbStore.readBackup('daily', 'valora-2026-11-01.db');
    expect(Array.from(bytes ?? [])).toEqual([10, 20, 30, 40]);
    expect(openedTransactionStores.at(-1)).toEqual([IDB_BACKUP_BLOBS_STORE]);
  });

  it('fetches backup metadata once per tier in doRunBackupCycle and supports rolling 3-slot pre-sync backup tier without overwriting GFS tiers', async () => {
    const listSpy = vi.spyOn(store, 'listBackups');
    const exportSpy = vi.spyOn(dbClient, 'exportDatabaseBytes');
    const manager = createBackupManager({ dbClient, store });

    const now = new Date(2026, 11, 5, 12, 0, 0);
    await manager.runBackupCycle({ now });
    // Exactly 1 listBackups call per GFS tier (3 total, NOT 6)
    expect(listSpy).toHaveBeenCalledTimes(3);

    const gfsBefore = await manager.listAllBackups();
    const dailyBytesBefore = await manager.readBackupBytes('daily', gfsBefore.daily[0].fileName);

    // Mutate DB and run 5 pre-sync backups
    await dbClient.transactions.create({
      date: '2026-12-05',
      type: 'withdrawal',
      amount: -19,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'After GFS backup',
    });

    exportSpy.mockClear();
    for (let i = 0; i < 5; i++) {
      await manager.runPreSyncBackup({ now: new Date(2026, 11, 5, 12, 0, i) });
    }

    // All pre-sync backups used vacuum: false
    expect(exportSpy).toHaveBeenCalledTimes(5);
    for (const call of exportSpy.mock.calls) {
      expect(call[0]).toEqual({ vacuum: false });
    }

    // Retained only latest 3 rolling pre-sync snapshots
    const preSyncList = await manager.listPreSyncBackups();
    expect(preSyncList).toHaveLength(3);
    expect(preSyncList[0].tier).toBe('pre-sync');

    // GFS daily/monthly/yearly backups were NOT overwritten or polluted by pre-sync snapshots
    const gfsAfter = await manager.listAllBackups();
    expect(gfsAfter.daily).toHaveLength(1);
    expect(gfsAfter.monthly).toHaveLength(1);
    expect(gfsAfter.yearly).toHaveLength(1);
    const dailyBytesAfter = await manager.readBackupBytes('daily', gfsAfter.daily[0].fileName);
    expect(dailyBytesAfter).toEqual(dailyBytesBefore);
  });
});
