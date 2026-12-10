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

    expect(res.written.map((w) => w.fileName)).toEqual([
      'valora-2026-12-01.db',
      'valora-2026-12.db',
      'valora-2026.db',
    ]);

    const all = await manager.listAllBackups();
    expect(all.daily).toHaveLength(30);
    expect(all.daily[0].fileName).toBe('valora-2026-12-01.db');
    expect(all.monthly).toHaveLength(24);
    expect(all.monthly[0].fileName).toBe('valora-2026-12.db');
    expect(all.yearly).toHaveLength(6); // 2021..2026 all kept!
    expect(all.yearly.map((y) => y.periodKey)).toContain('2021');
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

    const res = await uploadAndPruneDriveBackups('tok-1', {
      dbBytes: new Uint8Array([1, 2, 3]),
      now: new Date(2026, 11, 1),
    });

    expect(uploadedNames).toEqual([
      'valora-2026-12-01.db',
      'valora-2026-12.db',
      'valora-2026.db',
    ]);
    expect(res.uploaded).toEqual([
      'daily/valora-2026-12-01.db',
      'monthly/valora-2026-12.db',
      'yearly/valora-2026.db',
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
});
