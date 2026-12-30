/**
 * Google Drive REST v3 client for Valora.
 *
 * Guarantees:
 * - Updates `valora.db` in-place via `PATCH /upload/drive/v3/files/{fileId}`
 *   so Google Drive preserves native Revision History and external backup tools
 *   see a single canonical file.
 * - Optionally mirrors `transactions.csv` alongside `valora.db`.
 */

import { APP_VERSION, formatVersionTag } from '../utils/appVersion';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS = 'id,name,headRevisionId,modifiedTime,mimeType,parents,size';

export const DRIVE_METADATA_TIMEOUT_MS = 25_000;
export const DRIVE_TRANSFER_TIMEOUT_MS = 90_000;

export const SQLITE_MIME_TYPE = 'application/x-sqlite3';
export const CSV_MIME_TYPE = 'text/csv';
export const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

export interface DriveFileMetadata {
  id: string;
  name: string;
  headRevisionId?: string;
  modifiedTime?: string;
  mimeType?: string;
  parents?: string[];
  size?: string;
}

export class DriveHttpError extends Error {
  readonly status: number;
  readonly isAuthError: boolean;
  readonly isNotFound: boolean;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'DriveHttpError';
    this.status = status;
    this.isAuthError = status === 401 || status === 403;
    this.isNotFound = status === 404;
  }
}

export class DriveNetworkError extends Error {
  readonly isTransient = true;
  readonly isTimeout: boolean;

  constructor(message: string, options: { isTimeout?: boolean; cause?: unknown } = {}) {
    super(message);
    this.name = 'DriveNetworkError';
    this.isTimeout = options.isTimeout === true;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === 'AbortError' || err.name === 'TimeoutError')
    ) {
      throw new DriveNetworkError(
        `Google Drive request timed out after ${Math.round(timeoutMs / 1000)}s`,
        { isTimeout: true, cause: err },
      );
    }
    throw new DriveNetworkError(
      err instanceof Error ? err.message : String(err),
      { isTimeout: false, cause: err },
    );
  } finally {
    clearTimeout(timer);
  }
}

async function parseErrorMessage(resp: Response): Promise<string> {
  try {
    const body = (await resp.json()) as { error?: { message?: string } };
    if (body?.error?.message) {
      return `Google Drive API error (${resp.status}): ${body.error.message}`;
    }
  } catch {
    // ignore JSON parse failure
  }
  return `Google Drive API error (${resp.status})`;
}

async function assertOk(resp: Response): Promise<Response> {
  if (!resp.ok) {
    throw new DriveHttpError(resp.status, await parseErrorMessage(resp));
  }
  return resp;
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  content: Uint8Array | string,
  contentType: string,
): { body: Uint8Array; boundary: string } {
  const boundary = `valora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const encoder = new TextEncoder();

  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`;

  const closing = `\r\n--${boundary}--`;

  const metaBytes = encoder.encode(metaPart);
  const contentBytes = typeof content === 'string' ? encoder.encode(content) : content;
  const closingBytes = encoder.encode(closing);

  const combined = new Uint8Array(metaBytes.length + contentBytes.length + closingBytes.length);
  combined.set(metaBytes, 0);
  combined.set(contentBytes, metaBytes.length);
  combined.set(closingBytes, metaBytes.length + contentBytes.length);

  return { body: combined, boundary };
}

export async function listFiles(
  accessToken: string,
  options: { query?: string; folderId?: string; pageSize?: number; paginateAll?: boolean } = {},
): Promise<DriveFileMetadata[]> {
  const qParts: string[] = ['trashed = false'];
  if (options.folderId) {
    qParts.push(`'${escapeDriveQueryValue(options.folderId)}' in parents`);
  }
  if (options.query) {
    qParts.push(options.query);
  }

  const allFiles: DriveFileMetadata[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q: qParts.join(' and '),
      fields: `nextPageToken,files(${FILE_FIELDS})`,
      pageSize: String(options.pageSize ?? 50),
      orderBy: 'modifiedTime desc',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const resp = await assertOk(
      await fetchWithTimeout(
        `${DRIVE_API_BASE}/files?${params.toString()}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
        DRIVE_METADATA_TIMEOUT_MS,
      ),
    );

    const json = (await resp.json()) as {
      files?: DriveFileMetadata[];
      nextPageToken?: string;
    };
    if (json.files) {
      allFiles.push(...json.files);
    }
    pageToken = options.paginateAll ? json.nextPageToken : undefined;
  } while (pageToken);

  return allFiles;
}

export async function getFileMetadata(
  accessToken: string,
  fileId: string,
): Promise<DriveFileMetadata> {
  const params = new URLSearchParams({ fields: FILE_FIELDS });
  const resp = await assertOk(
    await fetchWithTimeout(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
      DRIVE_METADATA_TIMEOUT_MS,
    ),
  );
  return (await resp.json()) as DriveFileMetadata;
}

export async function downloadFileBytes(
  accessToken: string,
  fileId: string,
): Promise<Uint8Array> {
  const resp = await assertOk(
    await fetchWithTimeout(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
      DRIVE_TRANSFER_TIMEOUT_MS,
    ),
  );
  const buffer = await resp.arrayBuffer();
  return new Uint8Array(buffer);
}

export async function findOrCreateValoraFolder(
  accessToken: string,
  folderName = 'Valora',
): Promise<DriveFileMetadata> {
  const escaped = escapeDriveQueryValue(folderName);
  const existing = await listFiles(accessToken, {
    query: `name = '${escaped}' and mimeType = '${FOLDER_MIME_TYPE}'`,
    pageSize: 1,
  });
  if (existing.length > 0) {
    return existing[0];
  }

  const resp = await assertOk(
    await fetchWithTimeout(
      `${DRIVE_API_BASE}/files?fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: folderName,
          mimeType: FOLDER_MIME_TYPE,
        }),
      },
      DRIVE_METADATA_TIMEOUT_MS,
    ),
  );
  return (await resp.json()) as DriveFileMetadata;
}

export async function findFileInFolder(
  accessToken: string,
  folderId: string,
  fileName: string,
): Promise<DriveFileMetadata | null> {
  const escaped = escapeDriveQueryValue(fileName);
  const files = await listFiles(accessToken, {
    folderId,
    query: `name = '${escaped}'`,
    pageSize: 1,
  });
  return files[0] ?? null;
}

export async function createMultipartFile(
  accessToken: string,
  params: {
    name: string;
    mimeType: string;
    content: Uint8Array | string;
    parentId?: string;
  },
): Promise<DriveFileMetadata> {
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType,
  };
  if (params.parentId) {
    metadata.parents = [params.parentId];
  }

  const { body, boundary } = buildMultipartBody(metadata, params.content, params.mimeType);
  const resp = await assertOk(
    await fetchWithTimeout(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: body as unknown as BodyInit,
      },
      DRIVE_TRANSFER_TIMEOUT_MS,
    ),
  );
  return (await resp.json()) as DriveFileMetadata;
}

export async function updateMultipartFile(
  accessToken: string,
  fileId: string,
  params: {
    content: Uint8Array | string;
    mimeType: string;
    name?: string;
  },
): Promise<DriveFileMetadata> {
  const metadata: Record<string, unknown> = {};
  if (params.name) {
    metadata.name = params.name;
  }

  const { body, boundary } = buildMultipartBody(metadata, params.content, params.mimeType);
  const resp = await assertOk(
    await fetchWithTimeout(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: body as unknown as BodyInit,
      },
      DRIVE_TRANSFER_TIMEOUT_MS,
    ),
  );
  return (await resp.json()) as DriveFileMetadata;
}

export async function uploadValoraDbAndCsvMirror(
  accessToken: string,
  params: {
    fileId?: string | null;
    folderId?: string | null;
    dbFileName?: string;
    dbBytes: Uint8Array;
    transactionsCsv?: string | null;
    csvFileId?: string | null;
  },
): Promise<{
  dbFile: DriveFileMetadata;
  csvFile: DriveFileMetadata | null;
  csvFileId?: string | null;
  csvWarning?: string;
}> {
  const dbName = params.dbFileName ?? 'valora.db';

  let dbFile: DriveFileMetadata;
  let targetFolderId = params.folderId ?? null;

  if (params.fileId) {
    dbFile = await updateMultipartFile(accessToken, params.fileId, {
      content: params.dbBytes,
      mimeType: SQLITE_MIME_TYPE,
    });
    if (!targetFolderId && dbFile.parents && dbFile.parents.length > 0) {
      targetFolderId = dbFile.parents[0];
    }
  } else {
    if (!targetFolderId) {
      const folder = await findOrCreateValoraFolder(accessToken, 'Valora');
      targetFolderId = folder.id;
    }
    const existing = await findFileInFolder(accessToken, targetFolderId, dbName);
    if (existing) {
      dbFile = await updateMultipartFile(accessToken, existing.id, {
        content: params.dbBytes,
        mimeType: SQLITE_MIME_TYPE,
      });
    } else {
      dbFile = await createMultipartFile(accessToken, {
        name: dbName,
        mimeType: SQLITE_MIME_TYPE,
        content: params.dbBytes,
        parentId: targetFolderId,
      });
    }
  }

  let csvFile: DriveFileMetadata | null = null;
  let resolvedCsvFileId: string | null = params.csvFileId ?? null;
  let csvWarning: string | undefined;
  if (params.transactionsCsv !== undefined && params.transactionsCsv !== null) {
    try {
      if (params.csvFileId) {
        try {
          csvFile = await updateMultipartFile(accessToken, params.csvFileId, {
            content: params.transactionsCsv,
            mimeType: CSV_MIME_TYPE,
          });
          resolvedCsvFileId = csvFile.id;
        } catch (err) {
          if (err instanceof DriveHttpError && err.status === 404) {
            resolvedCsvFileId = null;
            if (targetFolderId) {
              csvFile = await createMultipartFile(accessToken, {
                name: 'transactions.csv',
                mimeType: CSV_MIME_TYPE,
                content: params.transactionsCsv,
                parentId: targetFolderId,
              });
              resolvedCsvFileId = csvFile.id;
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }
      } else if (targetFolderId) {
        const existingCsv = await findFileInFolder(accessToken, targetFolderId, 'transactions.csv');
        if (existingCsv) {
          csvFile = await updateMultipartFile(accessToken, existingCsv.id, {
            content: params.transactionsCsv,
            mimeType: CSV_MIME_TYPE,
          });
        } else {
          csvFile = await createMultipartFile(accessToken, {
            name: 'transactions.csv',
            mimeType: CSV_MIME_TYPE,
            content: params.transactionsCsv,
            parentId: targetFolderId,
          });
        }
        resolvedCsvFileId = csvFile.id;
      } else {
        csvWarning =
          'Skipped transactions.csv mirror: parent folder ID is unavailable for valora.db';
      }
    } catch (err) {
      csvWarning = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    dbFile,
    csvFile,
    csvFileId: resolvedCsvFileId,
    ...(csvWarning ? { csvWarning } : {}),
  };
}

// ---------------------------------------------------------------------------
// Recursive GFS Backups (`Valora/backups/{daily,monthly,yearly}/`)
// ---------------------------------------------------------------------------

export async function findOrCreateSubfolder(
  accessToken: string,
  parentId: string,
  folderName: string,
): Promise<DriveFileMetadata> {
  const escaped = escapeDriveQueryValue(folderName);
  const existing = await listFiles(accessToken, {
    folderId: parentId,
    query: `name = '${escaped}' and mimeType = '${FOLDER_MIME_TYPE}'`,
    pageSize: 1,
  });
  if (existing.length > 0) {
    return existing[0];
  }

  const resp = await assertOk(
    await fetchWithTimeout(
      `${DRIVE_API_BASE}/files?fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: folderName,
          mimeType: FOLDER_MIME_TYPE,
          parents: [parentId],
        }),
      },
      DRIVE_METADATA_TIMEOUT_MS,
    ),
  );
  return (await resp.json()) as DriveFileMetadata;
}

export async function deleteFile(accessToken: string, fileId: string): Promise<void> {
  await assertOk(
    await fetchWithTimeout(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
      DRIVE_METADATA_TIMEOUT_MS,
    ),
  );
}

export interface DriveBackupFolders {
  valoraFolderId: string;
  backupsFolderId: string;
  daily: string;
  monthly: string;
  yearly: string;
}

export async function ensureDriveBackupFolders(
  accessToken: string,
  valoraFolderId?: string,
): Promise<DriveBackupFolders> {
  const rootId =
    valoraFolderId ?? (await findOrCreateValoraFolder(accessToken, 'Valora')).id;
  const backupsFolder = await findOrCreateSubfolder(accessToken, rootId, 'backups');
  const [daily, monthly, yearly] = await Promise.all([
    findOrCreateSubfolder(accessToken, backupsFolder.id, 'daily'),
    findOrCreateSubfolder(accessToken, backupsFolder.id, 'monthly'),
    findOrCreateSubfolder(accessToken, backupsFolder.id, 'yearly'),
  ]);
  return {
    valoraFolderId: rootId,
    backupsFolderId: backupsFolder.id,
    daily: daily.id,
    monthly: monthly.id,
    yearly: yearly.id,
  };
}

function formatDriveBackupNames(
  now: Date,
  version: string = APP_VERSION,
): Record<'daily' | 'monthly' | 'yearly', string> {
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const vTag = formatVersionTag(version);
  return {
    daily: `valora-${year}-${month}-${day}-${vTag}.db`,
    monthly: `valora-${year}-${month}-${vTag}.db`,
    yearly: `valora-${year}-${vTag}.db`,
  };
}

export async function uploadAndPruneDriveBackups(
  accessToken: string,
  params: {
    dbBytes: Uint8Array;
    valoraFolderId?: string;
    cachedFolders?: DriveBackupFolders;
    now?: Date;
    appVersion?: string;
    dailyRetention?: number;
    monthlyRetention?: number;
  },
): Promise<{ uploaded: string[]; pruned: string[]; folders?: DriveBackupFolders }> {
  const now = params.now ?? new Date();
  const dailyRetention = params.dailyRetention ?? 30;
  const monthlyRetention = params.monthlyRetention ?? 24;
  const folders =
    params.cachedFolders ??
    (await ensureDriveBackupFolders(accessToken, params.valoraFolderId));
  const targetNames = formatDriveBackupNames(now, params.appVersion);

  const uploaded: string[] = [];
  const pruned: string[] = [];

  const tiers: Array<{ tier: 'daily' | 'monthly' | 'yearly'; folderId: string; limit: number }> = [
    { tier: 'daily', folderId: folders.daily, limit: dailyRetention },
    { tier: 'monthly', folderId: folders.monthly, limit: monthlyRetention },
    { tier: 'yearly', folderId: folders.yearly, limit: Number.POSITIVE_INFINITY },
  ];

  for (const { tier, folderId, limit } of tiers) {
    const fileName = targetNames[tier];
    const existing = await listFiles(accessToken, {
      folderId,
      query: `mimeType != '${FOLDER_MIME_TYPE}'`,
      pageSize: 100,
      paginateAll: true,
    });

    const alreadyExists = existing.some((f) => f.name === fileName);
    if (!alreadyExists) {
      const created = await createMultipartFile(accessToken, {
        name: fileName,
        mimeType: SQLITE_MIME_TYPE,
        content: params.dbBytes,
        parentId: folderId,
      });
      existing.push(created);
      uploaded.push(`${tier}/${fileName}`);
    }

    if (Number.isFinite(limit)) {
      const sorted = [...existing]
        .filter((f) => f.name.startsWith('valora-') && f.name.endsWith('.db'))
        .sort((a, b) => b.name.localeCompare(a.name));
      if (sorted.length > limit) {
        const expired = sorted.slice(limit);
        for (const file of expired) {
          await deleteFile(accessToken, file.id);
          pruned.push(`${tier}/${file.name}`);
        }
      }
    }
  }

  return { uploaded, pruned, folders };
}

