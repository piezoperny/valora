import type { SqlValue } from '@sqlite.org/sqlite-wasm';
import type { StorageBackend } from './errors';

export interface SqlStatement {
  sql: string;
  bind?: SqlValue[] | Record<string, SqlValue>;
}

export type RepoName =
  | 'syncMeta'
  | 'categories'
  | 'categoryBudgets'
  | 'transactions'
  | 'accounts'
  | 'holdings'
  | 'holdingTrades'
  | 'snapshots'
  | 'settings';

export type WorkerRequestPayload =
  | { type: 'init' }
  | { type: 'getStorageBackend' }
  | { type: 'getDatabaseStats' }
  | { type: 'optimizeDatabase'; vacuum?: boolean }
  | { type: 'query'; sql: string; bind?: SqlValue[] | Record<string, SqlValue> }
  | { type: 'execute'; sql: string; bind?: SqlValue[] | Record<string, SqlValue> }
  | { type: 'executeBatch'; statements: SqlStatement[] }
  | { type: 'exportDatabaseBytes'; vacuum?: boolean }
  | { type: 'importDatabaseBytes'; bytes: Uint8Array }
  | { type: 'readRemoteTables'; remoteBytes: Uint8Array; tables: string[] }
  | { type: 'repoCall'; repo: RepoName; method: string; args: unknown[] }
  | { type: 'close' };

export type WorkerRequest = WorkerRequestPayload & { id: number };

export type WorkerResponse =
  | { id: number; ok: true; result: unknown; backend?: StorageBackend }
  | { id: number; ok: false; error: string; errorName?: string };

export const MUTATING_METHOD_PREFIXES = [
  'create',
  'update',
  'upsert',
  'softDelete',
  'restore',
  'hardDelete',
  'reorder',
] as const;

export function shouldFlushRepoMethod(repo: RepoName, method: string): boolean {
  if (repo === 'syncMeta') {
    return method === 'set' || method === 'setLocalDirty';
  }
  if (method === 'set') return true;
  return MUTATING_METHOD_PREFIXES.some((prefix) => method.startsWith(prefix));
}

export function shouldEmitMutationEvent(repo: RepoName, method: string): boolean {
  if (repo === 'syncMeta') return false;
  if (method === 'set') return true;
  return MUTATING_METHOD_PREFIXES.some((prefix) => method.startsWith(prefix));
}

export function isMutatingRepoMethod(repo: RepoName, method: string): boolean {
  return shouldEmitMutationEvent(repo, method);
}
