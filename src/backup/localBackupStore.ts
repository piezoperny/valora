export type BackupTier = 'daily' | 'monthly' | 'yearly';
export type BackupStoreTier = BackupTier | 'pre-sync';

export const BACKUP_TIERS: readonly BackupTier[] = ['daily', 'monthly', 'yearly'] as const;
export const ALL_BACKUP_STORE_TIERS: readonly BackupStoreTier[] = [
  'daily',
  'monthly',
  'yearly',
  'pre-sync',
] as const;

export interface BackupMetadata<T extends BackupStoreTier = BackupTier> {
  tier: T;
  fileName: string;
  periodKey: string;
  createdAtMs: number;
  sizeBytes: number;
}

export interface BackupRecord<T extends BackupStoreTier = BackupStoreTier>
  extends BackupMetadata<T> {
  bytes: Uint8Array;
}

export interface LocalBackupStore {
  readonly backend: 'opfs' | 'idb' | 'memory';
  writeBackup(record: BackupRecord<BackupStoreTier>): Promise<void>;
  listBackups(): Promise<BackupMetadata<BackupStoreTier>[]>;
  listBackups<T extends BackupStoreTier>(tier: T): Promise<BackupMetadata<T>[]>;
  listBackups(tier?: BackupStoreTier): Promise<BackupMetadata<BackupStoreTier>[]>;
  readBackup(tier: BackupStoreTier, fileName: string): Promise<Uint8Array | null>;
  deleteBackup(tier: BackupStoreTier, fileName: string): Promise<void>;
}

const OPFS_ROOT_DIR = 'valora-backups';
const IDB_BACKUP_DB = 'valora-recursive-backups-idb';
const IDB_LEGACY_BACKUP_STORE = 'backups';
export const IDB_BACKUP_META_STORE = 'backup_meta';
export const IDB_BACKUP_BLOBS_STORE = 'backup_blobs';
const IDB_BACKUP_VERSION = 2;

export function extractPeriodKeyFromFileName(fileName: string): string {
  const gfsMatch = /^valora-(\d{4}(?:-\d{2}(?:-\d{2})?)?)(?:-v[0-9A-Za-z._-]+)?\.db$/.exec(
    fileName,
  );
  if (gfsMatch) return gfsMatch[1];
  const preSyncMatch = /^valora-presync-(.+?)(?:-v[0-9A-Za-z._-]+)?\.db$/.exec(fileName);
  if (preSyncMatch) return preSyncMatch[1];
  return fileName.replace(/^valora-|\.db$/g, '');
}

export function compareBackupMetaDesc(
  a: Pick<BackupMetadata<BackupStoreTier>, 'periodKey' | 'createdAtMs' | 'fileName'>,
  b: Pick<BackupMetadata<BackupStoreTier>, 'periodKey' | 'createdAtMs' | 'fileName'>,
): number {
  return (
    b.periodKey.localeCompare(a.periodKey) ||
    b.createdAtMs - a.createdAtMs ||
    b.fileName.localeCompare(a.fileName)
  );
}

// ---------------------------------------------------------------------------
// Memory Store (for Node tests & fallback)
// ---------------------------------------------------------------------------

export function createMemoryBackupStore(): LocalBackupStore {
  const records = new Map<string, BackupRecord<BackupStoreTier>>();
  const makeKey = (tier: BackupStoreTier, fileName: string) => `${tier}/${fileName}`;

  async function listBackups(): Promise<BackupMetadata<BackupStoreTier>[]>;
  async function listBackups<T extends BackupStoreTier>(tier: T): Promise<BackupMetadata<T>[]>;
  async function listBackups(
    tier?: BackupStoreTier,
  ): Promise<BackupMetadata<BackupStoreTier>[]> {
    const out: BackupMetadata<BackupStoreTier>[] = [];
    for (const rec of records.values()) {
      if (!tier || rec.tier === tier) {
        out.push({
          tier: rec.tier,
          fileName: rec.fileName,
          periodKey: rec.periodKey,
          createdAtMs: rec.createdAtMs,
          sizeBytes: rec.sizeBytes,
        });
      }
    }
    return out.sort(compareBackupMetaDesc);
  }

  return {
    backend: 'memory',
    async writeBackup(record: BackupRecord<BackupStoreTier>): Promise<void> {
      records.set(makeKey(record.tier, record.fileName), {
        ...record,
        bytes: new Uint8Array(record.bytes),
      });
    },
    listBackups,
    async readBackup(tier: BackupStoreTier, fileName: string): Promise<Uint8Array | null> {
      const rec = records.get(makeKey(tier, fileName));
      return rec ? new Uint8Array(rec.bytes) : null;
    },
    async deleteBackup(tier: BackupStoreTier, fileName: string): Promise<void> {
      records.delete(makeKey(tier, fileName));
    },
  };
}

// ---------------------------------------------------------------------------
// IndexedDB Fallback Store (`valora-recursive-backups-idb`, v2 split meta/blobs)
// ---------------------------------------------------------------------------

interface StoredLegacyIdbRecord {
  key: string;
  tier: BackupStoreTier;
  fileName: string;
  periodKey: string;
  createdAtMs: number;
  sizeBytes: number;
  bytes: Uint8Array | ArrayBuffer;
}

interface StoredIdbMetaRecord {
  key: string;
  tier: BackupStoreTier;
  fileName: string;
  periodKey: string;
  createdAtMs: number;
  sizeBytes: number;
}

interface StoredIdbBlobRecord {
  key: string;
  bytes: Uint8Array | ArrayBuffer;
}

function openBackupIdb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, IDB_BACKUP_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction!;
      const metaStore = db.objectStoreNames.contains(IDB_BACKUP_META_STORE)
        ? tx.objectStore(IDB_BACKUP_META_STORE)
        : db.createObjectStore(IDB_BACKUP_META_STORE, { keyPath: 'key' });
      const blobStore = db.objectStoreNames.contains(IDB_BACKUP_BLOBS_STORE)
        ? tx.objectStore(IDB_BACKUP_BLOBS_STORE)
        : db.createObjectStore(IDB_BACKUP_BLOBS_STORE, { keyPath: 'key' });

      if (db.objectStoreNames.contains(IDB_LEGACY_BACKUP_STORE)) {
        const legacyStore = tx.objectStore(IDB_LEGACY_BACKUP_STORE);
        const cursorReq = legacyStore.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            const old = cursor.value as StoredLegacyIdbRecord;
            const metaItem: StoredIdbMetaRecord = {
              key: old.key,
              tier: old.tier,
              fileName: old.fileName,
              periodKey: old.periodKey,
              createdAtMs: old.createdAtMs,
              sizeBytes: old.sizeBytes,
            };
            const blobItem: StoredIdbBlobRecord = {
              key: old.key,
              bytes:
                old.bytes instanceof Uint8Array
                  ? new Uint8Array(old.bytes)
                  : new Uint8Array(old.bytes),
            };
            metaStore.put(metaItem);
            blobStore.put(blobItem);
            cursor.continue();
          } else {
            db.deleteObjectStore(IDB_LEGACY_BACKUP_STORE);
          }
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open backup IndexedDB'));
  });
}

export function createIdbBackupStore(dbName = IDB_BACKUP_DB): LocalBackupStore {
  const makeKey = (tier: BackupStoreTier, fileName: string) => `${tier}/${fileName}`;

  async function listBackups(): Promise<BackupMetadata<BackupStoreTier>[]>;
  async function listBackups<T extends BackupStoreTier>(tier: T): Promise<BackupMetadata<T>[]>;
  async function listBackups(
    tier?: BackupStoreTier,
  ): Promise<BackupMetadata<BackupStoreTier>[]> {
    const db = await openBackupIdb(dbName);
    try {
      const all = await new Promise<StoredIdbMetaRecord[]>((resolve, reject) => {
        const tx = db.transaction(IDB_BACKUP_META_STORE, 'readonly');
        const store = tx.objectStore(IDB_BACKUP_META_STORE);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as StoredIdbMetaRecord[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('Failed to list IDB backups'));
      });
      return all
        .filter((r) => !tier || r.tier === tier)
        .map((r) => ({
          tier: r.tier,
          fileName: r.fileName,
          periodKey: r.periodKey,
          createdAtMs: r.createdAtMs,
          sizeBytes: r.sizeBytes,
        }))
        .sort(compareBackupMetaDesc);
    } finally {
      db.close();
    }
  }

  return {
    backend: 'idb',
    async writeBackup(record: BackupRecord<BackupStoreTier>): Promise<void> {
      const db = await openBackupIdb(dbName);
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([IDB_BACKUP_META_STORE, IDB_BACKUP_BLOBS_STORE], 'readwrite');
          const key = makeKey(record.tier, record.fileName);
          const metaItem: StoredIdbMetaRecord = {
            key,
            tier: record.tier,
            fileName: record.fileName,
            periodKey: record.periodKey,
            createdAtMs: record.createdAtMs,
            sizeBytes: record.sizeBytes,
          };
          const blobItem: StoredIdbBlobRecord = {
            key,
            bytes: new Uint8Array(record.bytes),
          };
          tx.objectStore(IDB_BACKUP_META_STORE).put(metaItem);
          tx.objectStore(IDB_BACKUP_BLOBS_STORE).put(blobItem);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Failed to write backup to IDB'));
        });
      } finally {
        db.close();
      }
    },
    listBackups,
    async readBackup(tier: BackupStoreTier, fileName: string): Promise<Uint8Array | null> {
      const db = await openBackupIdb(dbName);
      try {
        const item = await new Promise<StoredIdbBlobRecord | undefined>((resolve, reject) => {
          const tx = db.transaction(IDB_BACKUP_BLOBS_STORE, 'readonly');
          const store = tx.objectStore(IDB_BACKUP_BLOBS_STORE);
          const req = store.get(makeKey(tier, fileName));
          req.onsuccess = () => resolve(req.result as StoredIdbBlobRecord | undefined);
          req.onerror = () => reject(req.error ?? new Error('Failed to read backup from IDB'));
        });
        if (!item) return null;
        return item.bytes instanceof Uint8Array
          ? new Uint8Array(item.bytes)
          : new Uint8Array(item.bytes);
      } finally {
        db.close();
      }
    },
    async deleteBackup(tier: BackupStoreTier, fileName: string): Promise<void> {
      const db = await openBackupIdb(dbName);
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([IDB_BACKUP_META_STORE, IDB_BACKUP_BLOBS_STORE], 'readwrite');
          const key = makeKey(tier, fileName);
          tx.objectStore(IDB_BACKUP_META_STORE).delete(key);
          tx.objectStore(IDB_BACKUP_BLOBS_STORE).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Failed to delete backup from IDB'));
        });
      } finally {
        db.close();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// OPFS Store (`valora-backups/{daily,monthly,yearly,pre-sync}`)
// ---------------------------------------------------------------------------

async function getOpfsTierDir(tier: BackupStoreTier): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const backupsDir = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
  return backupsDir.getDirectoryHandle(tier, { create: true });
}

export function createOpfsBackupStore(): LocalBackupStore {
  async function listBackups(): Promise<BackupMetadata<BackupStoreTier>[]>;
  async function listBackups<T extends BackupStoreTier>(tier: T): Promise<BackupMetadata<T>[]>;
  async function listBackups(
    tier?: BackupStoreTier,
  ): Promise<BackupMetadata<BackupStoreTier>[]> {
    const tiers = tier ? [tier] : ALL_BACKUP_STORE_TIERS;
    const out: BackupMetadata<BackupStoreTier>[] = [];
    for (const t of tiers) {
      const dir = await getOpfsTierDir(t);
      const iter = (
        dir as unknown as {
          entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
        }
      ).entries();
      for await (const [name, handle] of iter) {
        if (handle.kind !== 'file' || !name.endsWith('.db')) continue;
        const file = await (handle as FileSystemFileHandle).getFile();
        out.push({
          tier: t,
          fileName: name,
          periodKey: extractPeriodKeyFromFileName(name),
          createdAtMs: file.lastModified || Date.now(),
          sizeBytes: file.size,
        });
      }
    }
    return out.sort(compareBackupMetaDesc);
  }

  return {
    backend: 'opfs',
    async writeBackup(record: BackupRecord<BackupStoreTier>): Promise<void> {
      const dir = await getOpfsTierDir(record.tier);
      const fileHandle = await dir.getFileHandle(record.fileName, { create: true });
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(new Uint8Array(record.bytes));
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
    },
    listBackups,
    async readBackup(tier: BackupStoreTier, fileName: string): Promise<Uint8Array | null> {
      try {
        const dir = await getOpfsTierDir(tier);
        const fileHandle = await dir.getFileHandle(fileName, { create: false });
        const file = await fileHandle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch {
        return null;
      }
    },
    async deleteBackup(tier: BackupStoreTier, fileName: string): Promise<void> {
      try {
        const dir = await getOpfsTierDir(tier);
        await dir.removeEntry(fileName);
      } catch {
        // ignore if already removed
      }
    },
  };
}

export function canUseOpfsBackupStore(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof FileSystemFileHandle !== 'undefined' &&
    typeof FileSystemFileHandle.prototype?.createWritable === 'function'
  );
}

export function createLocalBackupStore(): LocalBackupStore {
  if (canUseOpfsBackupStore()) {
    return createOpfsBackupStore();
  }
  if (typeof indexedDB !== 'undefined') {
    return createIdbBackupStore();
  }
  return createMemoryBackupStore();
}
