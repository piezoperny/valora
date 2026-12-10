export type BackupTier = 'daily' | 'monthly' | 'yearly';

export const BACKUP_TIERS: readonly BackupTier[] = ['daily', 'monthly', 'yearly'] as const;

export interface BackupMetadata {
  tier: BackupTier;
  fileName: string;
  periodKey: string;
  createdAtMs: number;
  sizeBytes: number;
}

export interface BackupRecord extends BackupMetadata {
  bytes: Uint8Array;
}

export interface LocalBackupStore {
  readonly backend: 'opfs' | 'idb' | 'memory';
  writeBackup(record: BackupRecord): Promise<void>;
  listBackups(tier?: BackupTier): Promise<BackupMetadata[]>;
  readBackup(tier: BackupTier, fileName: string): Promise<Uint8Array | null>;
  deleteBackup(tier: BackupTier, fileName: string): Promise<void>;
}

const OPFS_ROOT_DIR = 'valora-backups';
const IDB_BACKUP_DB = 'valora-recursive-backups-idb';
const IDB_BACKUP_STORE = 'backups';

export function extractPeriodKeyFromFileName(fileName: string): string {
  const match = /^valora-(\d{4}(?:-\d{2}(?:-\d{2})?)?)\.db$/.exec(fileName);
  return match ? match[1] : fileName.replace(/^valora-|\.db$/g, '');
}

// ---------------------------------------------------------------------------
// Memory Store (for Node tests & fallback)
// ---------------------------------------------------------------------------

export function createMemoryBackupStore(): LocalBackupStore {
  const records = new Map<string, BackupRecord>();
  const makeKey = (tier: BackupTier, fileName: string) => `${tier}/${fileName}`;

  return {
    backend: 'memory',
    async writeBackup(record: BackupRecord): Promise<void> {
      records.set(makeKey(record.tier, record.fileName), {
        ...record,
        bytes: new Uint8Array(record.bytes),
      });
    },
    async listBackups(tier?: BackupTier): Promise<BackupMetadata[]> {
      const out: BackupMetadata[] = [];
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
      return out.sort((a, b) => b.periodKey.localeCompare(a.periodKey));
    },
    async readBackup(tier: BackupTier, fileName: string): Promise<Uint8Array | null> {
      const rec = records.get(makeKey(tier, fileName));
      return rec ? new Uint8Array(rec.bytes) : null;
    },
    async deleteBackup(tier: BackupTier, fileName: string): Promise<void> {
      records.delete(makeKey(tier, fileName));
    },
  };
}

// ---------------------------------------------------------------------------
// IndexedDB Fallback Store (`valora-recursive-backups-idb`)
// ---------------------------------------------------------------------------

interface StoredIdbRecord {
  key: string;
  tier: BackupTier;
  fileName: string;
  periodKey: string;
  createdAtMs: number;
  sizeBytes: number;
  bytes: Uint8Array;
}

function openBackupIdb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_BACKUP_STORE)) {
        db.createObjectStore(IDB_BACKUP_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open backup IndexedDB'));
  });
}

export function createIdbBackupStore(dbName = IDB_BACKUP_DB): LocalBackupStore {
  const makeKey = (tier: BackupTier, fileName: string) => `${tier}/${fileName}`;

  return {
    backend: 'idb',
    async writeBackup(record: BackupRecord): Promise<void> {
      const db = await openBackupIdb(dbName);
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_BACKUP_STORE, 'readwrite');
          const store = tx.objectStore(IDB_BACKUP_STORE);
          const item: StoredIdbRecord = {
            key: makeKey(record.tier, record.fileName),
            tier: record.tier,
            fileName: record.fileName,
            periodKey: record.periodKey,
            createdAtMs: record.createdAtMs,
            sizeBytes: record.sizeBytes,
            bytes: new Uint8Array(record.bytes),
          };
          store.put(item);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Failed to write backup to IDB'));
        });
      } finally {
        db.close();
      }
    },
    async listBackups(tier?: BackupTier): Promise<BackupMetadata[]> {
      const db = await openBackupIdb(dbName);
      try {
        const all = await new Promise<StoredIdbRecord[]>((resolve, reject) => {
          const tx = db.transaction(IDB_BACKUP_STORE, 'readonly');
          const store = tx.objectStore(IDB_BACKUP_STORE);
          const req = store.getAll();
          req.onsuccess = () => resolve((req.result as StoredIdbRecord[]) ?? []);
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
          .sort((a, b) => b.periodKey.localeCompare(a.periodKey));
      } finally {
        db.close();
      }
    },
    async readBackup(tier: BackupTier, fileName: string): Promise<Uint8Array | null> {
      const db = await openBackupIdb(dbName);
      try {
        const item = await new Promise<StoredIdbRecord | undefined>((resolve, reject) => {
          const tx = db.transaction(IDB_BACKUP_STORE, 'readonly');
          const store = tx.objectStore(IDB_BACKUP_STORE);
          const req = store.get(makeKey(tier, fileName));
          req.onsuccess = () => resolve(req.result as StoredIdbRecord | undefined);
          req.onerror = () => reject(req.error ?? new Error('Failed to read backup from IDB'));
        });
        if (!item) return null;
        return item.bytes instanceof Uint8Array
          ? new Uint8Array(item.bytes)
          : new Uint8Array(item.bytes as ArrayBuffer);
      } finally {
        db.close();
      }
    },
    async deleteBackup(tier: BackupTier, fileName: string): Promise<void> {
      const db = await openBackupIdb(dbName);
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_BACKUP_STORE, 'readwrite');
          const store = tx.objectStore(IDB_BACKUP_STORE);
          store.delete(makeKey(tier, fileName));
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
// OPFS Store (`valora-backups/{daily,monthly,yearly}`)
// ---------------------------------------------------------------------------

async function getOpfsTierDir(tier: BackupTier): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  const backupsDir = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
  return backupsDir.getDirectoryHandle(tier, { create: true });
}

export function createOpfsBackupStore(): LocalBackupStore {
  return {
    backend: 'opfs',
    async writeBackup(record: BackupRecord): Promise<void> {
      const dir = await getOpfsTierDir(record.tier);
      const fileHandle = await dir.getFileHandle(record.fileName, { create: true });
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(new Uint8Array(record.bytes));
      } finally {
        await writable.close();
      }
    },
    async listBackups(tier?: BackupTier): Promise<BackupMetadata[]> {
      const tiers = tier ? [tier] : BACKUP_TIERS;
      const out: BackupMetadata[] = [];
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
      return out.sort((a, b) => b.periodKey.localeCompare(a.periodKey));
    },
    async readBackup(tier: BackupTier, fileName: string): Promise<Uint8Array | null> {
      try {
        const dir = await getOpfsTierDir(tier);
        const fileHandle = await dir.getFileHandle(fileName, { create: false });
        const file = await fileHandle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch {
        return null;
      }
    },
    async deleteBackup(tier: BackupTier, fileName: string): Promise<void> {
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
