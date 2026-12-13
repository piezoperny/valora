import sqlite3InitModule, {
  type Database,
  type SAHPoolUtil,
  type Sqlite3Static,
  type SqlValue,
} from '@sqlite.org/sqlite-wasm';
import { detectSchemaVersion, migrateV1ToV2, migrateV2ToV3, migrateV3ToV4 } from './migrations';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS_ENTRIES,
  REQUIRED_TABLES,
  SCHEMA_DDL,
  V1_REQUIRED_TABLES,
  V2_REQUIRED_TABLES,
} from './schema.sql';

export type StorageBackend = 'opfs-sahpool' | 'idb' | 'memory';

export interface SqliteEngineOptions {
  /** Force a specific backend (e.g. 'memory' in Node tests). Auto-detected if omitted. */
  storageMode?: StorageBackend;
  /** Custom OPFS SAHPool directory (default '/valora-db'). */
  opfsDirectory?: string;
  /** Custom IndexedDB database name (default 'valora-sqlite-idb'). */
  idbName?: string;
}

export class DatabaseIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseIntegrityError';
  }
}

export class OpfsTabLockError extends Error {
  constructor(
    message = 'Valora database is already open in another tab. Please close the other tab and reload.',
  ) {
    super(message);
    this.name = 'OpfsTabLockError';
  }
}

const SQLITE_HEADER_BYTES = new Uint8Array([
  0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00,
]);

export function hasSqliteMagicHeader(bytes: Uint8Array): boolean {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 100) {
    return false;
  }
  for (let i = 0; i < SQLITE_HEADER_BYTES.length; i++) {
    if (bytes[i] !== SQLITE_HEADER_BYTES[i]) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// IndexedDB whole-image persistence helper (fallback when OPFS unavailable)
// ---------------------------------------------------------------------------

const IDB_STORE_NAME = 'db_images';
const IDB_LIVE_KEY = 'valora.db';
const IDB_BAK_KEY = 'valora.db.bak';
const IDB_V1_BAK_KEY = 'valora.db.v1.bak';
const IDB_V2_BAK_KEY = 'valora.db.v2.bak';
const IDB_V3_BAK_KEY = 'valora.db.v3.bak';

function openIdb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE_NAME)) {
        idb.createObjectStore(IDB_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

async function idbGetBytes(dbName: string, key: string): Promise<Uint8Array | null> {
  const idb = await openIdb(dbName);
  try {
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) {
          resolve(val);
        } else if (val instanceof ArrayBuffer) {
          resolve(new Uint8Array(val));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error ?? new Error(`Failed to read ${key} from IndexedDB`));
    });
  } finally {
    idb.close();
  }
}

async function idbPutBytes(dbName: string, key: string, bytes: Uint8Array): Promise<void> {
  const idb = await openIdb(dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.put(new Uint8Array(bytes), key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`Failed to write ${key} to IndexedDB`));
    });
  } finally {
    idb.close();
  }
}

// ---------------------------------------------------------------------------
// SqliteEngine
// ---------------------------------------------------------------------------

export class SqliteEngine {
  private sqlite3: Sqlite3Static | null = null;
  private db: Database | null = null;
  private poolUtil: SAHPoolUtil | null = null;
  private backend: StorageBackend = 'memory';
  private initialized = false;
  private inTransaction = false;
  private idbWriteQueue: Promise<void> = Promise.resolve();
  private idbPersistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastBackupBytes: Uint8Array | null = null;

  private readonly options: SqliteEngineOptions;
  private readonly idbName: string;
  private readonly opfsDirectory: string;

  constructor(options: SqliteEngineOptions = {}) {
    this.options = options;
    this.idbName = options.idbName ?? 'valora-sqlite-idb';
    this.opfsDirectory = options.opfsDirectory ?? '/valora-db';
  }

  getStorageBackend(): StorageBackend {
    return this.backend;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  getRawDb(): Database {
    if (!this.db) {
      throw new Error('SqliteEngine is not initialized. Call init() first.');
    }
    return this.db;
  }

  getSqlite3(): Sqlite3Static {
    if (!this.sqlite3) {
      throw new Error('SqliteEngine is not initialized. Call init() first.');
    }
    return this.sqlite3;
  }

  async init(): Promise<StorageBackend> {
    if (this.initialized && this.db) {
      return this.backend;
    }

    this.sqlite3 = await sqlite3InitModule();
    const requested = this.options.storageMode;

    if (requested === 'memory') {
      this.openMemoryDb();
      this.backend = 'memory';
    } else if (requested === 'idb') {
      await this.openIdbDb();
      this.backend = 'idb';
    } else if (requested === 'opfs-sahpool') {
      await this.openOpfsSahPoolDb();
      this.backend = 'opfs-sahpool';
    } else {
      // Auto-detect: try OPFS SAHPool (in Worker), else IndexedDB, else memory
      if (this.canTryOpfsSahPool()) {
        try {
          await this.openOpfsSahPoolDb();
          this.backend = 'opfs-sahpool';
        } catch (err) {
          if (err instanceof OpfsTabLockError) {
            throw err;
          }
          if (typeof indexedDB !== 'undefined') {
            await this.openIdbDb();
            this.backend = 'idb';
          } else {
            this.openMemoryDb();
            this.backend = 'memory';
          }
        }
      } else if (typeof indexedDB !== 'undefined') {
        await this.openIdbDb();
        this.backend = 'idb';
      } else {
        this.openMemoryDb();
        this.backend = 'memory';
      }
    }

    await this.ensureSchemaAndSeed();
    if (this.backend === 'idb') {
      await this.persistToIdb();
    }
    this.initialized = true;
    return this.backend;
  }

  private canTryOpfsSahPool(): boolean {
    // OPFS FileSystemSyncAccessHandle is only available in dedicated Workers
    const g = globalThis as { document?: unknown; WorkerGlobalScope?: unknown };
    const isWorker =
      typeof g.document === 'undefined' &&
      typeof self !== 'undefined' &&
      typeof g.WorkerGlobalScope !== 'undefined';
    return (
      isWorker &&
      typeof navigator !== 'undefined' &&
      typeof navigator.storage?.getDirectory === 'function'
    );
  }

  private openMemoryDb(): void {
    const sqlite3 = this.getSqlite3();
    this.db = new sqlite3.oo1.DB(':memory:', 'ct');
  }

  private async openOpfsSahPoolDb(): Promise<void> {
    const sqlite3 = this.getSqlite3();
    try {
      this.poolUtil = await sqlite3.installOpfsSAHPoolVfs({
        name: 'opfs-sahpool',
        directory: this.opfsDirectory,
        initialCapacity: 8,
        preserveOnInitFailure: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/NoModificationAllowedError|AccessHandle|lock|another|already/i.test(msg)) {
        throw new OpfsTabLockError();
      }
      throw err;
    }

    // Sweep any orphaned temporary merge files from prior crashed sessions so SAHPool slots never exhaust
    try {
      for (const fileName of this.poolUtil.getFileNames()) {
        if (fileName.startsWith('/remote_merge_') && fileName.endsWith('.db')) {
          try {
            this.poolUtil.unlink(fileName);
          } catch {
            // ignore unlink errors
          }
        }
      }
    } catch {
      // ignore sweep errors
    }

    this.db = new this.poolUtil.OpfsSAHPoolDb('/valora.db');
  }

  private tryLoadIdbBytes(bytes: Uint8Array): boolean {
    if (!hasSqliteMagicHeader(bytes)) {
      return false;
    }
    this.openMemoryDb();
    try {
      const db = this.getRawDb();
      this.deserializeIntoDb(db, 'main', bytes);
      const qc = db.selectValue('PRAGMA quick_check;');
      if (qc !== 'ok') {
        throw new DatabaseIntegrityError(`PRAGMA quick_check failed: ${String(qc)}`);
      }
      return true;
    } catch {
      this.db?.close();
      this.db = null;
      return false;
    }
  }

  private async openIdbDb(): Promise<void> {
    const existing = await idbGetBytes(this.idbName, IDB_LIVE_KEY);
    if (existing === null) {
      this.openMemoryDb();
      return;
    }
    if (this.tryLoadIdbBytes(existing)) {
      return;
    }

    // Live persisted image is present but corrupt: attempt recovery from IDB_BAK_KEY
    const backup = await idbGetBytes(this.idbName, IDB_BAK_KEY);
    if (backup !== null && this.tryLoadIdbBytes(backup)) {
      await idbPutBytes(this.idbName, IDB_LIVE_KEY, backup);
      return;
    }

    throw new DatabaseIntegrityError(
      'Persisted IndexedDB database is corrupted and could not be recovered from backup.',
    );
  }

  private deserializeIntoDb(targetDb: Database, schemaName: string, bytes: Uint8Array): void {
    const sqlite3 = this.getSqlite3();
    const ptr = sqlite3.wasm.allocFromTypedArray(bytes);
    const flags =
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
    const rc = sqlite3.capi.sqlite3_deserialize(
      targetDb.pointer!,
      schemaName,
      ptr,
      bytes.byteLength,
      bytes.byteLength,
      flags,
    );
    if (rc !== sqlite3.capi.SQLITE_OK) {
      sqlite3.wasm.dealloc(ptr);
      throw new DatabaseIntegrityError(`sqlite3_deserialize failed with code ${rc}`);
    }
  }

  private async ensureSchemaAndSeed(): Promise<void> {
    const db = this.getRawDb();
    const version = detectSchemaVersion(db);

    if (version === 1) {
      const v1Backup = this.exportRawBytesNoVacuum();
      this.lastBackupBytes = v1Backup;
      if (this.backend === 'opfs-sahpool' && this.poolUtil) {
        await this.poolUtil.importDb('/valora.db.v1.bak', v1Backup);
      } else if (this.backend === 'idb') {
        await idbPutBytes(this.idbName, IDB_V1_BAK_KEY, v1Backup);
      }
      migrateV1ToV2(db);
    }

    if (detectSchemaVersion(db) === 2) {
      const v2Backup = this.exportRawBytesNoVacuum();
      this.lastBackupBytes = v2Backup;
      if (this.backend === 'opfs-sahpool' && this.poolUtil) {
        await this.poolUtil.importDb('/valora.db.v2.bak', v2Backup);
      } else if (this.backend === 'idb') {
        await idbPutBytes(this.idbName, IDB_V2_BAK_KEY, v2Backup);
      }
      migrateV2ToV3(db);
    }

    if (detectSchemaVersion(db) === 3) {
      const v3Backup = this.exportRawBytesNoVacuum();
      this.lastBackupBytes = v3Backup;
      if (this.backend === 'opfs-sahpool' && this.poolUtil) {
        await this.poolUtil.importDb('/valora.db.v3.bak', v3Backup);
      } else if (this.backend === 'idb') {
        await idbPutBytes(this.idbName, IDB_V3_BAK_KEY, v3Backup);
      }
      migrateV3ToV4(db);
    }

    const versionBeforeDdl = detectSchemaVersion(db);
    db.exec(SCHEMA_DDL);
    const currentUserVersion = Number(db.selectValue('PRAGMA user_version;') ?? 0);
    if (versionBeforeDdl < 4 || currentUserVersion < 4) {
      if (currentUserVersion < 4) {
        db.exec('PRAGMA user_version = 4;');
      }
    }

    // Seed _sync_meta defaults
    db.exec({
      sql: `INSERT OR IGNORE INTO _sync_meta (key, value) VALUES (?, ?)`,
      bind: ['db_instance_id', crypto.randomUUID()],
    });
    db.exec({
      sql: `INSERT OR IGNORE INTO _sync_meta (key, value) VALUES (?, ?)`,
      bind: ['local_dirty', '0'],
    });

    // Seed 44 default categories idempotently with updated_at_ms = 0 so factory defaults
    // never cause spurious sync conflicts on fresh devices
    const seedUpdatedAtMs = 0;
    db.transaction(() => {
      const catStmt = db.prepare(
        `INSERT OR IGNORE INTO categories
          (id, primary_name, secondary_name, type, icon_key, color_hex, sort_order, is_archived, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)`,
      );
      try {
        for (const cat of DEFAULT_CATEGORIES) {
          catStmt
            .bind([
              cat.id,
              cat.primary_name,
              cat.secondary_name,
              cat.type,
              cat.icon_key,
              cat.color_hex,
              cat.sort_order,
              seedUpdatedAtMs,
            ])
            .stepReset();
        }
      } finally {
        catStmt.finalize();
      }

      const settingStmt = db.prepare(
        `INSERT OR IGNORE INTO financial_settings (key, value, updated_at_ms) VALUES (?, ?, ?)`,
      );
      try {
        for (const entry of DEFAULT_SETTINGS_ENTRIES) {
          settingStmt.bind([entry.key, entry.value, seedUpdatedAtMs]).stepReset();
        }
      } finally {
        settingStmt.finalize();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Query / Execute / Transaction
  // -------------------------------------------------------------------------

  query<T extends Record<string, SqlValue> = Record<string, SqlValue>>(
    sql: string,
    bind?: SqlValue[] | Record<string, SqlValue>,
  ): T[] {
    const db = this.getRawDb();
    const rows: T[] = [];
    db.exec({
      sql,
      bind,
      rowMode: 'object',
      callback: (row) => {
        rows.push(row as T);
      },
    });
    return rows;
  }

  queryOne<T extends Record<string, SqlValue> = Record<string, SqlValue>>(
    sql: string,
    bind?: SqlValue[] | Record<string, SqlValue>,
  ): T | null {
    const rows = this.query<T>(sql, bind);
    return rows.length > 0 ? rows[0] : null;
  }

  execute(sql: string, bind?: SqlValue[] | Record<string, SqlValue>): { changes: number } {
    const db = this.getRawDb();
    db.exec({ sql, bind });
    const changes = db.changes();
    if (!this.inTransaction && this.backend === 'idb') {
      this.scheduleIdbPersist();
    }
    return { changes };
  }

  async executeAndFlush(
    sql: string,
    bind?: SqlValue[] | Record<string, SqlValue>,
  ): Promise<{ changes: number }> {
    const res = this.execute(sql, bind);
    if (!this.inTransaction && this.backend === 'idb') {
      await this.flush();
    }
    return res;
  }

  transaction<T>(fn: () => T): T {
    const db = this.getRawDb();
    if (this.inTransaction) {
      return fn();
    }
    this.inTransaction = true;
    try {
      const result = db.transaction(fn);
      return result;
    } finally {
      this.inTransaction = false;
      if (this.backend === 'idb') {
        this.scheduleIdbPersist();
      }
    }
  }

  private scheduleIdbPersist(): void {
    if (this.backend !== 'idb') return;
    if (this.idbPersistTimer !== null) {
      clearTimeout(this.idbPersistTimer);
    }
    this.idbPersistTimer = setTimeout(() => {
      this.idbPersistTimer = null;
      void this.persistToIdb();
    }, 50);
  }

  async flush(): Promise<void> {
    if (this.idbPersistTimer !== null) {
      clearTimeout(this.idbPersistTimer);
      this.idbPersistTimer = null;
    }
    if (this.backend === 'idb') {
      await this.persistToIdb();
    }
  }

  private persistToIdb(): Promise<void> {
    const next = this.idbWriteQueue
      .catch(() => {})
      .then(async () => {
        if (!this.db || this.backend !== 'idb') return;
        const bytes = this.exportRawBytesNoVacuum();
        await idbPutBytes(this.idbName, IDB_LIVE_KEY, bytes);
      });
    this.idbWriteQueue = next.catch(() => {});
    return next;
  }

  private exportRawBytesNoVacuum(): Uint8Array {
    const sqlite3 = this.getSqlite3();
    const db = this.getRawDb();
    const exported = sqlite3.capi.sqlite3_js_db_export(db);
    return new Uint8Array(exported);
  }

  private shouldVacuumByFreelist(db: Database): boolean {
    try {
      const pageCount = Number(db.selectValue('PRAGMA page_count;') ?? 0);
      const freelistCount = Number(db.selectValue('PRAGMA freelist_count;') ?? 0);
      if (pageCount <= 0) return false;
      return freelistCount / pageCount > 0.2;
    } catch {
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // Export & Integrity-Gated Import with .bak Rollback
  // -------------------------------------------------------------------------

  async exportDatabaseBytes(options: { vacuum?: boolean } = {}): Promise<Uint8Array> {
    if (this.idbPersistTimer !== null) {
      await this.flush();
    }
    const db = this.getRawDb();
    if (this.backend === 'opfs-sahpool') {
      db.exec('PRAGMA journal_mode = DELETE;');
    }
    if (!this.inTransaction && (options.vacuum === true || this.shouldVacuumByFreelist(db))) {
      db.exec('VACUUM;');
    }
    return this.exportRawBytesNoVacuum();
  }

  validateDatabaseBytes(bytes: Uint8Array): void {
    if (!hasSqliteMagicHeader(bytes)) {
      throw new DatabaseIntegrityError(
        'Invalid SQLite file: missing 16-byte "SQLite format 3\\0" header.',
      );
    }

    const sqlite3 = this.getSqlite3();
    const tempDb = new sqlite3.oo1.DB(':memory:', 'ct');
    try {
      this.deserializeIntoDb(tempDb, 'main', bytes);

      const quickCheckRows: string[] = [];
      tempDb.exec({
        sql: 'PRAGMA quick_check;',
        rowMode: 'array',
        callback: (row) => {
          quickCheckRows.push(String(row[0]));
        },
      });
      if (quickCheckRows.length !== 1 || quickCheckRows[0] !== 'ok') {
        throw new DatabaseIntegrityError(
          `SQLite integrity check failed: ${quickCheckRows.join('; ') || 'unknown error'}`,
        );
      }

      const existingTables = new Set<string>();
      tempDb.exec({
        sql: `SELECT name FROM sqlite_master WHERE type = 'table'`,
        rowMode: 'array',
        callback: (row) => {
          existingTables.add(String(row[0]));
        },
      });

      const version = detectSchemaVersion(tempDb);
      const required =
        version === 1
          ? V1_REQUIRED_TABLES
          : version === 2
            ? V2_REQUIRED_TABLES
            : REQUIRED_TABLES;
      const missing = required.filter((t) => !existingTables.has(t));
      if (missing.length > 0) {
        throw new DatabaseIntegrityError(
          `Database schema incomplete: missing tables [${missing.join(', ')}]`,
        );
      }
    } finally {
      tempDb.close();
    }
  }

  async importDatabaseBytes(bytes: Uint8Array): Promise<void> {
    // 1. Capture .bak snapshot of current live database before any mutation
    const backupBytes = await this.exportDatabaseBytes();
    this.lastBackupBytes = backupBytes;

    if (this.backend === 'opfs-sahpool' && this.poolUtil) {
      await this.poolUtil.importDb('/valora.db.bak', backupBytes);
    } else if (this.backend === 'idb') {
      await idbPutBytes(this.idbName, IDB_BAK_KEY, backupBytes);
    }

    // 2. Validate incoming bytes in isolated memory DB (accepts v1 or v2)
    this.validateDatabaseBytes(bytes);

    // 3. Swap live database, auto-migrating v1 imports, rolling back to .bak on any failure
    try {
      if (this.backend === 'opfs-sahpool' && this.poolUtil) {
        this.db?.close();
        this.db = null;
        await this.poolUtil.importDb('/valora.db', bytes);
        this.db = new this.poolUtil.OpfsSAHPoolDb('/valora.db');
      } else {
        this.db?.close();
        this.db = null;
        this.openMemoryDb();
        this.deserializeIntoDb(this.getRawDb(), 'main', bytes);
      }

      const liveDb = this.getRawDb();
      liveDb.exec('PRAGMA foreign_keys = ON;');
      const qc = liveDb.selectValue('PRAGMA quick_check;');
      if (qc !== 'ok') {
        throw new DatabaseIntegrityError(`Post-import quick_check failed: ${String(qc)}`);
      }

      if (detectSchemaVersion(liveDb) < 4) {
        await this.ensureSchemaAndSeed();
      } else {
        liveDb.exec(SCHEMA_DDL);
        const currentUserVersion = Number(liveDb.selectValue('PRAGMA user_version;') ?? 0);
        if (currentUserVersion < 4) {
          liveDb.exec('PRAGMA user_version = 4;');
        }
      }

      if (this.backend === 'idb') {
        await this.persistToIdb();
      }
    } catch (swapErr) {
      // Automatic rollback from .bak
      await this.rollbackFromBackup(backupBytes);
      throw swapErr;
    }
  }

  private async rollbackFromBackup(backupBytes: Uint8Array): Promise<void> {
    try {
      if (this.backend === 'opfs-sahpool' && this.poolUtil) {
        this.db?.close();
        this.db = null;
        await this.poolUtil.importDb('/valora.db', backupBytes);
        this.db = new this.poolUtil.OpfsSAHPoolDb('/valora.db');
      } else {
        this.db?.close();
        this.db = null;
        this.openMemoryDb();
        this.deserializeIntoDb(this.getRawDb(), 'main', backupBytes);
        if (this.backend === 'idb') {
          await idbPutBytes(this.idbName, IDB_LIVE_KEY, backupBytes);
        }
      }
      this.getRawDb().exec('PRAGMA foreign_keys = ON;');
    } catch {
      // Best-effort rollback
    }
  }

  getLastBackupBytes(): Uint8Array | null {
    return this.lastBackupBytes;
  }

  // -------------------------------------------------------------------------
  // Remote DB ATTACH helper for WS4 (sqliteRowMerger.ts)
  // -------------------------------------------------------------------------

  async withAttachedRemoteDb<T>(
    remoteBytes: Uint8Array,
    alias: string,
    fn: (db: Database, sqlite3: Sqlite3Static) => T | Promise<T>,
  ): Promise<T> {
    this.validateDatabaseBytes(remoteBytes);
    const db = this.getRawDb();
    const sqlite3 = this.getSqlite3();
    const safeAlias = alias.replace(/[^a-zA-Z0-9_]/g, '_');

    let attached = false;
    try {
      db.exec(`ATTACH ':memory:' AS "${safeAlias}"`);
      attached = true;
      this.deserializeIntoDb(db, safeAlias, remoteBytes);
      if (detectSchemaVersion(db, safeAlias) === 1) {
        migrateV1ToV2(db, safeAlias);
      }
      if (detectSchemaVersion(db, safeAlias) === 2) {
        migrateV2ToV3(db, safeAlias);
      }
      if (detectSchemaVersion(db, safeAlias) === 3) {
        migrateV3ToV4(db, safeAlias);
      }
      const result = await fn(db, sqlite3);
      if (this.backend === 'idb') {
        await this.flush();
      }
      return result;
    } finally {
      if (attached) {
        try {
          db.exec(`DETACH "${safeAlias}"`);
        } catch {
          // ignore if already detached
        }
      }
    }
  }

  async close(): Promise<void> {
    if (this.idbPersistTimer !== null) {
      clearTimeout(this.idbPersistTimer);
      this.idbPersistTimer = null;
    }
    if (this.backend === 'idb' && this.db) {
      await this.persistToIdb();
    }
    this.db?.close();
    this.db = null;
    this.initialized = false;
  }
}
