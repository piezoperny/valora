// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDirectDbClient } from '../../src/db/dbClient';
import {
  applyConflictResolutions,
  createSyncOrchestrator,
  getAccessToken,
  mergeRemoteDatabase,
  setInMemorySession,
  uploadValoraDbAndCsvMirror,
} from '../../src/sync';
import type { Transaction } from '../../src/types/models';

afterEach(() => {
  setInMemorySession(null);
  vi.restoreAllMocks();
});

describe('Smart Row-Level SQLite Merge & Sync Engine (WS4)', () => {
  it('merges Android offline edits (2 coffees + 1 delete) with PC offline edits (monthly snapshot + salary) with zero data loss and recomputed monthly_snapshots', async () => {
    const base = createDirectDbClient();
    await base.init();

    const account = await base.accounts.create({
      name: 'ES - Trade Republic',
      group_type: 'cash_liquidity',
      country_code: 'ES',
      currency: 'EUR',
    });
    const etf = await base.holdings.create({
      symbol: 'SWRD',
      quote_ticker: 'SWRD.AS',
      exchange_label: 'AMS:SWRD',
      name: 'SPDR MSCI World',
      current_shares: 100,
      last_unit_price: 45,
      last_price_updated_at: '2026-11-30',
      ytd_start_price: 40,
    });
    await base.snapshots.upsertAccountSnapshot('2026-11', account.id, 10000);
    await base.snapshots.upsertEtfSnapshot('2026-11', etf.id, 100, 45, 4500);

    const toDelete = await base.transactions.create({
      date: '2026-11-29',
      type: 'withdrawal',
      amount: -6.5,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Erroneous entry',
    });

    const baseBytes = await base.exportDatabaseBytes();
    const lastSyncedAtMs = Date.now();

    // Clone baseline to Device A (Android) and Device B (PC)
    const android = createDirectDbClient();
    await android.importDatabaseBytes(baseBytes);
    const pc = createDirectDbClient();
    await pc.importDatabaseBytes(baseBytes);

    // Device A (Android offline): adds 2 coffees + deletes 1 row
    const coffee1 = await android.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -2.2,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'dining out',
      notes: 'Morning espresso',
    });
    const coffee2 = await android.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -3.5,
      category_id: null,
      primary_category: 'dining out',
      secondary_category: 'dining out',
      notes: 'Afternoon cappuccino',
    });
    await android.transactions.softDelete(toDelete.id);

    // Device B (PC offline): updates monthly snapshot + adds salary
    const salary = await pc.transactions.create({
      date: '2026-12-01',
      type: 'deposit',
      amount: 3100,
      category_id: null,
      primary_category: 'income',
      secondary_category: 'salary',
      notes: 'December salary',
    });
    await pc.snapshots.upsertAccountSnapshot('2026-12', account.id, 13100);
    await pc.snapshots.upsertEtfSnapshot('2026-12', etf.id, 100, 47, 4700);

    // Merge PC into Android
    const pcBytes = await pc.exportDatabaseBytes();
    const result = await mergeRemoteDatabase(android, pcBytes, lastSyncedAtMs);

    expect(result.conflicts).toHaveLength(0);
    expect(result.recomputedMonths).toContain('2026-12');

    const activeTxs = await android.transactions.list();
    const activeIds = activeTxs.map((t: Transaction) => t.id);
    expect(activeIds).toContain(coffee1.id);
    expect(activeIds).toContain(coffee2.id);
    expect(activeIds).toContain(salary.id);
    expect(activeIds).not.toContain(toDelete.id);
    expect(activeTxs).toHaveLength(3);

    const dec26 = await android.snapshots.getMonthly('2026-12');
    expect(dec26).not.toBeNull();
    expect(dec26!.total_liquidity).toBeCloseTo(13100, 2);
    expect(dec26!.total_stocks).toBeCloseTo(4700, 2);
    expect(dec26!.total_net_worth).toBeCloseTo(17800, 2);
  });

  it('flags true same-row conflict and resolves cleanly via local, remote, and both', async () => {
    const base = createDirectDbClient();
    await base.init();

    const tx = await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -15,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Lunch',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    await devA.transactions.update(tx.id, { amount: -18, notes: 'Lunch (Android)' });
    await devB.transactions.update(tx.id, { amount: -22, notes: 'Lunch (PC)' });

    const mergeRes = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
    expect(mergeRes.conflicts).toHaveLength(1);
    expect(mergeRes.conflicts[0].table).toBe('transactions');
    expect(mergeRes.conflicts[0].rowId).toBe(tx.id);

    // Resolve with 'both' -> keeps local and inserts remote with a new UUID
    await applyConflictResolutions(devA, [
      { ...mergeRes.conflicts[0], resolution: 'both' },
    ]);

    const txs = await devA.transactions.list();
    expect(txs).toHaveLength(2);
    expect(txs[0].id).not.toBe(txs[1].id);
    expect(txs.map((t) => t.notes).sort()).toEqual(['Lunch (Android)', 'Lunch (PC)']);
  });

  it('does not emit spurious conflict when both devices make identical payload edits', async () => {
    const base = createDirectDbClient();
    await base.init();

    const tx = await base.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -10,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Original',
    });
    const baseBytes = await base.exportDatabaseBytes();
    const syncTime = Date.now();

    const devA = createDirectDbClient();
    await devA.importDatabaseBytes(baseBytes);
    const devB = createDirectDbClient();
    await devB.importDatabaseBytes(baseBytes);

    await devA.transactions.update(tx.id, { notes: 'Edited identically' });
    await devB.transactions.update(tx.id, { notes: 'Edited identically' });

    const res = await mergeRemoteDatabase(devA, await devB.exportDatabaseBytes(), syncTime);
    expect(res.conflicts).toHaveLength(0);
  });

  it('aborts cleanly without mutating local DB when remote bytes are corrupt', async () => {
    const local = createDirectDbClient();
    await local.init();
    await local.transactions.create({
      date: '2026-12-01',
      type: 'deposit',
      amount: 100,
      category_id: null,
      primary_category: 'income',
      secondary_category: 'salary',
      notes: 'Intact row',
    });

    await expect(
      mergeRemoteDatabase(local, new Uint8Array([0, 1, 2, 3, 4]), 0),
    ).rejects.toThrow();

    const rows = await local.transactions.list();
    expect(rows).toHaveLength(1);
    expect(rows[0].notes).toBe('Intact row');
  });

  it('transitions SyncOrchestrator to NEEDS_RECONNECT on 401 without clearing local_dirty', async () => {
    const client = createDirectDbClient();
    await client.init();
    await client.transactions.create({
      date: '2026-12-01',
      type: 'withdrawal',
      amount: -5,
      category_id: null,
      primary_category: 'food',
      secondary_category: 'groceries',
      notes: 'Unsynced coffee',
    });

    setInMemorySession({
      accessToken: 'expired-token',
      expiresAtMs: Date.now() + 300_000,
      scope: 'https://www.googleapis.com/auth/drive.file',
    });

    const onAuthExpired = vi.fn();
    const orch = createSyncOrchestrator({ dbClient: client, onAuthExpired });
    await orch.init();

    orch.handleHttpError(401);

    expect(orch.getSyncState().status).toBe('NEEDS_RECONNECT');
    expect(getAccessToken()).toBeNull();
    expect(await client.syncMeta.isLocalDirty()).toBe(true);
    expect(onAuthExpired).toHaveBeenCalledTimes(1);

    orch.destroy();
  });

  it('updates valora.db in-place by fileId via PATCH and mirrors transactions.csv', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'drive-db-123',
        name: 'valora.db',
        headRevisionId: 'rev-2',
        parents: ['folder-1'],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await uploadValoraDbAndCsvMirror('tok-123', {
      fileId: 'drive-db-123',
      dbBytes: new Uint8Array([1, 2, 3]),
      transactionsCsv: 'date,type,amount\r\n2026-12-01,withdrawal,-5\r\n',
      csvFileId: 'drive-csv-456',
    });

    expect(res.dbFile.id).toBe('drive-db-123');
    expect(res.dbFile.headRevisionId).toBe('rev-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/files/drive-db-123?uploadType=multipart');
    expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
    expect(String(fetchMock.mock.calls[1][0])).toContain('/files/drive-csv-456?uploadType=multipart');
    expect(fetchMock.mock.calls[1][1]?.method).toBe('PATCH');
  });
});
