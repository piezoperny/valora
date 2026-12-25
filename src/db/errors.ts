export type StorageBackend = 'opfs-sahpool' | 'idb' | 'memory';

export interface DatabaseStats {
  pageCount: number;
  pageSize: number;
  freelistCount: number;
  dbSizeBytes: number;
  freelistBytes: number;
  freelistRatio: number;
  storageBackend: StorageBackend;
  sahPoolCapacity?: number;
  sahPoolUsed?: number;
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
