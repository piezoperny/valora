import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

const execFileAsync = promisify(execFile);

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
export const MPNWT_XLSX_PATH = '/home/antigravity/mpnwt.xlsx';
export const PYTHON_MIGRATOR_PATH = path.join(REPO_ROOT, 'scripts', 'migrate_mpnwt_to_sqlite.py');

/**
 * Dynamically loads a module under `src/` at Vitest runtime without
 * causing static `tsc --noEmit` errors while parallel workstreams (M1-M6)
 * are still in flight.
 */
export async function loadSrcModule<T = Record<string, any>>(subpath: string): Promise<T> {
  const clean = subpath.replace(/^\//, '').replace(/\.tsx?$/, '');
  const absTs = path.join(REPO_ROOT, 'src', `${clean}.ts`);
  const absTsx = path.join(REPO_ROOT, 'src', `${clean}.tsx`);
  if (!fs.existsSync(absTs) && !fs.existsSync(absTsx)) {
    throw new Error(`Module not implemented yet: src/${clean}.ts`);
  }
  const target = `../../src/${clean}`;
  return (await import(target)) as T;
}

export async function createTestDbClient() {
  const dbMod = await loadSrcModule('db/dbClient');
  const client =
    typeof dbMod.createDirectDbClient === 'function'
      ? dbMod.createDirectDbClient()
      : await dbMod.createInMemoryDbClient();
  if (typeof client.init === 'function') {
    await client.init();
  }
  return client;
}

export async function parseMpnwtWorkbook(xlsxBytes: Uint8Array) {
  const importerMod = await loadSrcModule('importers/mpnwtExcelImporter');
  const fn = importerMod.parseMpnwtXlsx ?? importerMod.parseMpnwtWorkbook;
  if (typeof fn !== 'function') {
    throw new Error('mpnwtExcelImporter does not export parseMpnwtXlsx or parseMpnwtWorkbook');
  }
  return fn(xlsxBytes);
}

export function createE2EScratchDir(prefix = 'valora-e2e-'): string {
  const base = path.join(REPO_ROOT, '.vitest-e2e-scratch');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}

export function removeDirSafe(dirPath: string): void {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
  const base = path.join(REPO_ROOT, '.vitest-e2e-scratch');
  if (fs.existsSync(base) && fs.readdirSync(base).length === 0) {
    fs.rmdirSync(base);
  }
}

export async function runPythonMigrator(
  xlsxPath: string,
  outDbPath: string
): Promise<{ stdout: string; stderr: string }> {
  if (!fs.existsSync(PYTHON_MIGRATOR_PATH)) {
    throw new Error(`Python migrator not implemented yet: ${PYTHON_MIGRATOR_PATH}`);
  }
  return execFileAsync('python3', [PYTHON_MIGRATOR_PATH, xlsxPath, outDbPath], {
    cwd: REPO_ROOT,
  });
}

export async function openSqliteFromBytes(bytes: Uint8Array) {
  const sqlite3 = await sqlite3InitModule();
  const p = sqlite3.wasm.allocFromTypedArray(bytes);
  const db = new sqlite3.oo1.DB();
  const rc = sqlite3.capi.sqlite3_deserialize(
    db.pointer!,
    'main',
    p,
    bytes.byteLength,
    bytes.byteLength,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE
  );
  if (rc !== 0) {
    db.close();
    throw new Error(`sqlite3_deserialize failed with rc=${rc}`);
  }
  return { sqlite3, db };
}

export async function openSqliteFile(filePath: string) {
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  return openSqliteFromBytes(bytes);
}

export function hasSqliteMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  const expected = 'SQLite format 3\0';
  for (let i = 0; i < 16; i++) {
    if (bytes[i] !== expected.charCodeAt(i)) return false;
  }
  return true;
}

export const REQUIRED_TABLES = [
  '_sync_meta',
  'categories',
  'transactions',
  'accounts',
  'etf_holdings',
  'monthly_snapshots',
  'account_snapshots',
  'etf_snapshots',
  'financial_settings',
] as const;
