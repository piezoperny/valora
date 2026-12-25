import { createRepositories, type Repositories } from './repositories';
import { shouldFlushRepoMethod, type WorkerRequest, type WorkerResponse } from './rpcTypes';
import { REQUIRED_TABLES } from './schema.sql';
import { SqliteEngine } from './sqliteEngine';

interface WorkerScopeLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
}

const ctx = self as unknown as WorkerScopeLike;

const engine = new SqliteEngine();
let repos: Repositories | null = null;
let requestQueue: Promise<void> = Promise.resolve();

function getRepos(): Repositories {
  if (!repos) {
    repos = createRepositories(engine);
  }
  return repos;
}

async function handleRequest(req: WorkerRequest): Promise<{ result: unknown; transfer?: Transferable[] }> {
  switch (req.type) {
    case 'init': {
      const backend = await engine.init();
      repos = createRepositories(engine);
      return { result: { backend } };
    }
    case 'getStorageBackend': {
      return { result: engine.getStorageBackend() };
    }
    case 'getDatabaseStats': {
      return { result: engine.getDatabaseStats() };
    }
    case 'optimizeDatabase': {
      const stats = await engine.optimizeAndCompact({ vacuum: req.vacuum });
      return { result: stats };
    }
    case 'query': {
      return { result: engine.query(req.sql, req.bind) };
    }
    case 'execute': {
      const res = await engine.executeAndFlush(req.sql, req.bind);
      return { result: res };
    }
    case 'executeBatch': {
      const res = engine.executeBatch(req.statements);
      await engine.flush();
      return { result: res };
    }
    case 'exportDatabaseBytes': {
      const bytes = await engine.exportDatabaseBytes({ vacuum: req.vacuum });
      return { result: bytes, transfer: [bytes.buffer] };
    }
    case 'importDatabaseBytes': {
      await engine.importDatabaseBytes(req.bytes);
      repos = createRepositories(engine);
      return { result: undefined };
    }
    case 'readRemoteTables': {
      const allowed = new Set<string>(REQUIRED_TABLES);
      const result = await engine.withAttachedRemoteDb(req.remoteBytes, 'remote', (db) => {
        const out: Record<string, Record<string, unknown>[]> = {};
        for (const table of req.tables) {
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
      return { result };
    }
    case 'repoCall': {
      const r = getRepos();
      const repoInstance = r[req.repo] as unknown as Record<string, (...a: unknown[]) => unknown>;
      const fn = repoInstance?.[req.method];
      if (typeof fn !== 'function') {
        throw new Error(`Unknown repository method: ${req.repo}.${req.method}`);
      }
      const res = fn.apply(repoInstance, req.args);
      if (shouldFlushRepoMethod(req.repo, req.method)) {
        await engine.flush();
      }
      return { result: res };
    }
    case 'close': {
      await engine.close();
      repos = null;
      return { result: undefined };
    }
  }
}

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  requestQueue = requestQueue.then(async () => {
    try {
      const { result, transfer } = await handleRequest(req);
      const resp: WorkerResponse = { id: req.id, ok: true, result };
      ctx.postMessage(resp, transfer);
    } catch (err: unknown) {
      const error = err instanceof Error ? err.message : String(err);
      const errorName = err instanceof Error ? err.name : 'Error';
      const resp: WorkerResponse = { id: req.id, ok: false, error, errorName };
      ctx.postMessage(resp);
    }
  });
};
