import type { SqlValue } from '@sqlite.org/sqlite-wasm';
import type {
  Account,
  AccountSnapshot,
  Category,
  CategoryBudget,
  FinancialSetting,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
  SyncMetaKey,
  Transaction,
} from '../types/models';
import {
  createRepositories,
  type CreateAccountInput,
  type CreateCategoryInput,
  type CreateHoldingInput,
  type CreateHoldingTradeInput,
  type CreateTransactionInput,
  type Repositories,
  type TransactionFilter,
  type UpdateAccountInput,
  type UpdateCategoryInput,
  type UpdateHoldingInput,
  type UpdateHoldingTradeInput,
  type UpdateTransactionInput,
  type UpsertCategoryBudgetInput,
  type UpsertMonthlySnapshotInput,
} from './repositories';
import {
  shouldEmitMutationEvent,
  shouldFlushRepoMethod,
  type RepoName,
  type SqlStatement,
  type WorkerRequest,
  type WorkerRequestPayload,
  type WorkerResponse,
} from './rpcTypes';
import { REQUIRED_TABLES } from './schema.sql';
import {
  DatabaseIntegrityError,
  OpfsTabLockError,
  type DatabaseStats,
  type StorageBackend,
} from './errors';
import type { SqliteEngine } from './sqliteEngine';
import { requestStoragePersistence } from '../utils/storagePersistence';

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

export type DbMutationListener = (changedTables: readonly string[]) => void;

function getChangedTablesForRepoCall(repo: RepoName, method: string): string[] {
  switch (repo) {
    case 'categories':
      return ['categories'];
    case 'categoryBudgets':
      return ['category_budgets'];
    case 'transactions':
      return ['transactions'];
    case 'accounts':
      return ['accounts'];
    case 'holdings':
      return ['holdings'];
    case 'holdingTrades':
      return ['holding_trades'];
    case 'snapshots':
      if (method.includes('AccountSnapshot')) {
        return ['monthly_snapshots', 'account_snapshots'];
      }
      if (method.includes('HoldingSnapshot')) {
        return ['monthly_snapshots', 'holding_snapshots'];
      }
      if (method === 'softDeleteMonthly') {
        return ['monthly_snapshots', 'account_snapshots', 'holding_snapshots'];
      }
      return ['monthly_snapshots'];
    case 'settings':
      return ['financial_settings'];
    case 'syncMeta':
      return ['_sync_meta'];
  }
}

export function extractTablesFromSql(sqlStatements: string[]): string[] {
  const tables = new Set<string>();
  let matchedAnyTable = false;
  const regex = /\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE|DELETE\s+FROM|REPLACE\s+INTO)\s+["`]?([a-zA-Z0-9_]+)["`]?/gi;
  for (const sql of sqlStatements) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(sql)) !== null) {
      if (match[1]) {
        matchedAnyTable = true;
        if (match[1] !== '_sync_meta') {
          tables.add(match[1]);
        }
      }
    }
  }
  if (tables.size > 0) {
    return Array.from(tables);
  }
  if (matchedAnyTable) {
    // Statements only touched `_sync_meta` — do not trigger a broad UI/sync mutation
    return [];
  }
  return [...REQUIRED_TABLES];
}

export class ValoraDbClient {
  private worker: Worker | null = null;
  private directEngine: SqliteEngine | null = null;
  private directRepos: Repositories | null = null;
  private readonly forceMemoryFallback: boolean;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private initPromise: Promise<StorageBackend> | null = null;
  private mutationListeners = new Set<DbMutationListener>();

  constructor(options: { engine?: SqliteEngine; forceMemoryFallback?: boolean } = {}) {
    if (options.engine) {
      this.directEngine = options.engine;
    }
    this.forceMemoryFallback = options.forceMemoryFallback === true;
  }

  onMutate(listener: DbMutationListener): () => void {
    this.mutationListeners.add(listener);
    return () => {
      this.mutationListeners.delete(listener);
    };
  }

  private emitMutate(changedTables: readonly string[]): void {
    for (const listener of this.mutationListeners) {
      try {
        listener(changedTables);
      } catch {
        // ignore listener errors
      }
    }
  }

  async init(): Promise<StorageBackend> {
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = this.doInit().catch((err) => {
      this.initPromise = null;
      throw err;
    });
    return this.initPromise;
  }

  private async doInit(): Promise<StorageBackend> {
    if (this.directEngine) {
      const backend = await this.directEngine.init();
      this.directRepos = createRepositories(this.directEngine);
      return backend;
    }

    if (this.forceMemoryFallback || typeof Worker === 'undefined') {
      const { SqliteEngine: EngineClass } = await import('./sqliteEngine');
      this.directEngine = new EngineClass({ storageMode: 'memory' });
      const backend = await this.directEngine.init();
      this.directRepos = createRepositories(this.directEngine);
      return backend;
    }

    this.worker = new Worker(new URL('./sqliteWorker.ts', import.meta.url), {
      type: 'module',
    });

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const resp = event.data;
      const entry = this.pending.get(resp.id);
      if (!entry) return;
      this.pending.delete(resp.id);
      if (resp.ok) {
        entry.resolve(resp.result);
      } else {
        if (resp.errorName === 'DatabaseIntegrityError') {
          entry.reject(new DatabaseIntegrityError(resp.error));
        } else if (resp.errorName === 'OpfsTabLockError') {
          entry.reject(new OpfsTabLockError(resp.error));
        } else {
          entry.reject(new Error(resp.error));
        }
      }
    };

    this.worker.onerror = (err) => {
      const error = new Error(err.message || 'SQLite Worker error');
      const deadWorker = this.worker;
      this.worker = null;
      this.initPromise = null;
      try {
        deadWorker?.terminate();
      } catch {
        // ignore terminate error
      }
      for (const [, entry] of this.pending) {
        entry.reject(error);
      }
      this.pending.clear();
    };

    this.worker.onmessageerror = () => {
      const error = new Error('SQLite Worker message deserialization error');
      for (const [, entry] of this.pending) {
        entry.reject(error);
      }
      this.pending.clear();
    };

    const res = (await this.sendWorkerRequest({ type: 'init' })) as { backend: StorageBackend };
    if (res.backend !== 'memory') {
      void requestStoragePersistence();
    }
    return res.backend;
  }

  private sendWorkerRequest(
    req: WorkerRequestPayload,
    transfer?: Transferable[],
  ): Promise<unknown> {
    if (!this.worker) {
      return Promise.reject(new Error('SQLite Worker is not initialized'));
    }
    const id = this.nextId++;
    const fullReq = { ...req, id } as WorkerRequest;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (transfer && transfer.length > 0) {
        this.worker!.postMessage(fullReq, transfer);
      } else {
        this.worker!.postMessage(fullReq);
      }
    });
  }

  private async callRepo<T>(repo: RepoName, method: string, args: unknown[] = []): Promise<T> {
    await this.init();
    if (this.directRepos && this.directEngine) {
      const instance = this.directRepos[repo] as unknown as Record<
        string,
        (...a: unknown[]) => unknown
      >;
      const result = instance[method].apply(instance, args) as T;
      if (shouldFlushRepoMethod(repo, method)) {
        await this.directEngine.flush();
      }
      if (shouldEmitMutationEvent(repo, method)) {
        this.emitMutate(getChangedTablesForRepoCall(repo, method));
      }
      return result;
    }

    const result = (await this.sendWorkerRequest({
      type: 'repoCall',
      repo,
      method,
      args,
    })) as T;

    if (shouldEmitMutationEvent(repo, method)) {
      this.emitMutate(getChangedTablesForRepoCall(repo, method));
    }
    return result;
  }

  async getStorageBackend(): Promise<StorageBackend> {
    await this.init();
    if (this.directEngine) {
      return this.directEngine.getStorageBackend();
    }
    return (await this.sendWorkerRequest({ type: 'getStorageBackend' })) as StorageBackend;
  }

  async getDatabaseStats(): Promise<DatabaseStats> {
    await this.init();
    if (this.directEngine) {
      return this.directEngine.getDatabaseStats();
    }
    return (await this.sendWorkerRequest({ type: 'getDatabaseStats' })) as DatabaseStats;
  }

  async optimizeDatabase(options: { vacuum?: boolean } = {}): Promise<DatabaseStats> {
    await this.init();
    if (this.directEngine) {
      return this.directEngine.optimizeAndCompact(options);
    }
    return (await this.sendWorkerRequest({
      type: 'optimizeDatabase',
      vacuum: options.vacuum,
    })) as DatabaseStats;
  }

  async query<T extends Record<string, SqlValue> = Record<string, SqlValue>>(
    sql: string,
    bind?: SqlValue[] | Record<string, SqlValue>,
  ): Promise<T[]> {
    await this.init();
    if (this.directEngine) {
      return this.directEngine.query<T>(sql, bind);
    }
    return (await this.sendWorkerRequest({ type: 'query', sql, bind })) as T[];
  }

  async execute(
    sql: string,
    bind?: SqlValue[] | Record<string, SqlValue>,
  ): Promise<{ changes: number }> {
    await this.init();
    const changedTables = extractTablesFromSql([sql]);
    if (this.directEngine) {
      const res = await this.directEngine.executeAndFlush(sql, bind);
      if (changedTables.length > 0) {
        this.emitMutate(changedTables);
      }
      return res;
    }
    const res = (await this.sendWorkerRequest({ type: 'execute', sql, bind })) as {
      changes: number;
    };
    if (changedTables.length > 0) {
      this.emitMutate(changedTables);
    }
    return res;
  }

  async executeBatch(statements: SqlStatement[]): Promise<{ changes: number }> {
    await this.init();
    const changedTables = extractTablesFromSql(statements.map((s) => s.sql));
    if (this.directEngine) {
      const res = this.directEngine.executeBatch(statements);
      await this.directEngine.flush();
      if (changedTables.length > 0) {
        this.emitMutate(changedTables);
      }
      return res;
    }
    const res = (await this.sendWorkerRequest({
      type: 'executeBatch',
      statements,
    })) as { changes: number };
    if (changedTables.length > 0) {
      this.emitMutate(changedTables);
    }
    return res;
  }

  async exportDatabaseBytes(options: { vacuum?: boolean } = {}): Promise<Uint8Array> {
    await this.init();
    if (this.directEngine) {
      return this.directEngine.exportDatabaseBytes(options);
    }
    return (await this.sendWorkerRequest({
      type: 'exportDatabaseBytes',
      vacuum: options.vacuum,
    })) as Uint8Array;
  }

  async importDatabaseBytes(bytes: Uint8Array): Promise<void> {
    await this.init();
    if (this.directEngine) {
      await this.directEngine.importDatabaseBytes(bytes);
      this.directRepos = createRepositories(this.directEngine);
      this.emitMutate([...REQUIRED_TABLES]);
      return;
    }
    const copy = new Uint8Array(bytes);
    await this.sendWorkerRequest({ type: 'importDatabaseBytes', bytes: copy }, [copy.buffer]);
    this.emitMutate([...REQUIRED_TABLES]);
  }

  async readRemoteTables(
    remoteBytes: Uint8Array,
    tables: string[] = [...REQUIRED_TABLES],
  ): Promise<Record<string, Record<string, unknown>[]>> {
    await this.init();
    if (this.directEngine) {
      const allowed = new Set<string>(REQUIRED_TABLES);
      return this.directEngine.withAttachedRemoteDb(remoteBytes, 'remote', (db) => {
        const out: Record<string, Record<string, unknown>[]> = {};
        for (const table of tables) {
          if (!allowed.has(table)) {
            throw new Error(`Invalid table name: ${table}`);
          }
          const rows: Record<string, unknown>[] = [];
          db.exec({
            sql: `SELECT * FROM "remote"."${table}"`,
            rowMode: 'object',
            callback: (row) => {
              rows.push(row as Record<string, unknown>);
            },
          });
          out[table] = rows;
        }
        return out;
      });
    }
    const copy = new Uint8Array(remoteBytes);
    return (await this.sendWorkerRequest(
      { type: 'readRemoteTables', remoteBytes: copy, tables },
      [copy.buffer],
    )) as Record<string, Record<string, unknown>[]>;
  }

  async close(): Promise<void> {
    try {
      if (this.directEngine) {
        await this.directEngine.close();
        this.directRepos = null;
      } else if (this.worker) {
        const worker = this.worker;
        try {
          await this.sendWorkerRequest({ type: 'close' });
        } finally {
          worker.terminate();
          this.worker = null;
          const closedError = new Error('SQLite Worker closed');
          for (const [, entry] of this.pending) {
            entry.reject(closedError);
          }
          this.pending.clear();
        }
      }
    } finally {
      this.initPromise = null;
    }
  }

  // -------------------------------------------------------------------------
  // Typed Repository Proxies
  // -------------------------------------------------------------------------

  readonly syncMeta = {
    get: (key: SyncMetaKey | string) => this.callRepo<string | null>('syncMeta', 'get', [key]),
    set: (key: SyncMetaKey | string, value: string) =>
      this.callRepo<void>('syncMeta', 'set', [key, value]),
    getAll: () => this.callRepo<Record<string, string>>('syncMeta', 'getAll', []),
    isLocalDirty: () => this.callRepo<boolean>('syncMeta', 'isLocalDirty', []),
    setLocalDirty: (dirty: boolean) =>
      this.callRepo<void>('syncMeta', 'setLocalDirty', [dirty]),
  };

  readonly categories = {
    list: (opts?: { includeArchived?: boolean; includeDeleted?: boolean }) =>
      this.callRepo<Category[]>('categories', 'list', [opts]),
    getById: (id: string) => this.callRepo<Category | null>('categories', 'getById', [id]),
    create: (input: CreateCategoryInput) =>
      this.callRepo<Category>('categories', 'create', [input]),
    update: (id: string, patch: UpdateCategoryInput) =>
      this.callRepo<Category | null>('categories', 'update', [id, patch]),
    softDelete: (id: string) => this.callRepo<boolean>('categories', 'softDelete', [id]),
  };

  readonly categoryBudgets = {
    list: (opts?: { includeDeleted?: boolean; watchlistedOnly?: boolean }) =>
      this.callRepo<CategoryBudget[]>('categoryBudgets', 'list', [opts]),
    getById: (id: string) =>
      this.callRepo<CategoryBudget | null>('categoryBudgets', 'getById', [id]),
    getByPrimaryCategory: (primaryCategory: string) =>
      this.callRepo<CategoryBudget | null>('categoryBudgets', 'getByPrimaryCategory', [
        primaryCategory,
      ]),
    upsert: (input: UpsertCategoryBudgetInput) =>
      this.callRepo<CategoryBudget>('categoryBudgets', 'upsert', [input]),
    reorder: (orderedIds: readonly string[]) =>
      this.callRepo<void>('categoryBudgets', 'reorder', [orderedIds]),
    softDelete: (id: string) =>
      this.callRepo<boolean>('categoryBudgets', 'softDelete', [id]),
  };

  readonly transactions = {
    list: (filter?: TransactionFilter) =>
      this.callRepo<Transaction[]>('transactions', 'list', [filter]),
    count: (filter?: TransactionFilter) =>
      this.callRepo<number>('transactions', 'count', [filter]),
    getMonthlySummary: (yearMonth?: string) =>
      this.callRepo<
        Array<{ year_month: string; income: number; expenses: number; tx_count: number }>
      >('transactions', 'getMonthlySummary', [yearMonth]),
    getById: (id: string) => this.callRepo<Transaction | null>('transactions', 'getById', [id]),
    create: (input: CreateTransactionInput) =>
      this.callRepo<Transaction>('transactions', 'create', [input]),
    update: (id: string, patch: UpdateTransactionInput) =>
      this.callRepo<Transaction | null>('transactions', 'update', [id, patch]),
    softDelete: (id: string) => this.callRepo<boolean>('transactions', 'softDelete', [id]),
    restore: (id: string) => this.callRepo<boolean>('transactions', 'restore', [id]),
    hardDelete: (id: string) => this.callRepo<boolean>('transactions', 'hardDelete', [id]),
  };

  readonly accounts = {
    list: (opts?: { includeArchived?: boolean; includeDeleted?: boolean }) =>
      this.callRepo<Account[]>('accounts', 'list', [opts]),
    getById: (id: string) => this.callRepo<Account | null>('accounts', 'getById', [id]),
    create: (input: CreateAccountInput) => this.callRepo<Account>('accounts', 'create', [input]),
    update: (id: string, patch: UpdateAccountInput) =>
      this.callRepo<Account | null>('accounts', 'update', [id, patch]),
    softDelete: (id: string) => this.callRepo<boolean>('accounts', 'softDelete', [id]),
  };

  readonly holdings = {
    list: (opts?: { includeArchived?: boolean; includeDeleted?: boolean }) =>
      this.callRepo<Holding[]>('holdings', 'list', [opts]),
    getById: (id: string) => this.callRepo<Holding | null>('holdings', 'getById', [id]),
    create: (input: CreateHoldingInput) =>
      this.callRepo<Holding>('holdings', 'create', [input]),
    update: (id: string, patch: UpdateHoldingInput) =>
      this.callRepo<Holding | null>('holdings', 'update', [id, patch]),
    softDelete: (id: string) => this.callRepo<boolean>('holdings', 'softDelete', [id]),
  };

  readonly holdingTrades = {
    list: (filter?: { holdingId?: string; includeDeleted?: boolean }) =>
      this.callRepo<HoldingTrade[]>('holdingTrades', 'list', [filter]),
    getById: (id: string) =>
      this.callRepo<HoldingTrade | null>('holdingTrades', 'getById', [id]),
    create: (input: CreateHoldingTradeInput) =>
      this.callRepo<HoldingTrade>('holdingTrades', 'create', [input]),
    update: (id: string, patch: UpdateHoldingTradeInput) =>
      this.callRepo<HoldingTrade | null>('holdingTrades', 'update', [id, patch]),
    softDelete: (id: string) =>
      this.callRepo<boolean>('holdingTrades', 'softDelete', [id]),
    hardDelete: (id: string) =>
      this.callRepo<boolean>('holdingTrades', 'hardDelete', [id]),
  };

  readonly snapshots = {
    listMonthly: (opts?: { includeDeleted?: boolean }) =>
      this.callRepo<MonthlySnapshot[]>('snapshots', 'listMonthly', [opts]),
    getMonthly: (yearMonth: string) =>
      this.callRepo<MonthlySnapshot | null>('snapshots', 'getMonthly', [yearMonth]),
    listAccountSnapshots: (yearMonth?: string) =>
      this.callRepo<AccountSnapshot[]>('snapshots', 'listAccountSnapshots', [yearMonth]),
    listHoldingSnapshots: (yearMonth?: string) =>
      this.callRepo<HoldingSnapshot[]>('snapshots', 'listHoldingSnapshots', [yearMonth]),
    upsertMonthly: (input: UpsertMonthlySnapshotInput) =>
      this.callRepo<MonthlySnapshot>('snapshots', 'upsertMonthly', [input]),
    upsertAccountSnapshot: (yearMonth: string, accountId: string, balance: number) =>
      this.callRepo<AccountSnapshot>('snapshots', 'upsertAccountSnapshot', [
        yearMonth,
        accountId,
        balance,
      ]),
    softDeleteAccountSnapshot: (yearMonth: string, accountId: string) =>
      this.callRepo<boolean>('snapshots', 'softDeleteAccountSnapshot', [yearMonth, accountId]),
    upsertHoldingSnapshot: (
      yearMonth: string,
      holdingId: string,
      shares: number,
      unitPrice: number,
    ) =>
      this.callRepo<HoldingSnapshot>('snapshots', 'upsertHoldingSnapshot', [
        yearMonth,
        holdingId,
        shares,
        unitPrice,
      ]),
    softDeleteHoldingSnapshot: (yearMonth: string, holdingId: string) =>
      this.callRepo<boolean>('snapshots', 'softDeleteHoldingSnapshot', [yearMonth, holdingId]),
    softDeleteMonthly: (yearMonth: string) =>
      this.callRepo<boolean>('snapshots', 'softDeleteMonthly', [yearMonth]),
  };

  readonly settings = {
    get: (key: string) => this.callRepo<string | null>('settings', 'get', [key]),
    getAll: () => this.callRepo<Record<string, string>>('settings', 'getAll', []),
    set: (key: string, value: string) =>
      this.callRepo<FinancialSetting>('settings', 'set', [key, value]),
  };
}

let sharedClient: ValoraDbClient | null = null;

export function getDbClient(): ValoraDbClient {
  if (!sharedClient) {
    sharedClient = new ValoraDbClient();
  }
  return sharedClient;
}

export function createDirectDbClient(engine?: SqliteEngine): ValoraDbClient {
  return engine
    ? new ValoraDbClient({ engine })
    : new ValoraDbClient({ forceMemoryFallback: true });
}
