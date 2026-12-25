export type StoragePersistenceStatus = 'persisted' | 'not-persisted' | 'unsupported';

/**
 * Checks whether the browser currently treats origin storage (OPFS / IndexedDB)
 * as persistent (protected from automatic eviction under storage pressure).
 */
export async function getStoragePersistenceStatus(): Promise<StoragePersistenceStatus> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.persisted !== 'function'
    ) {
      return 'unsupported';
    }
    const persisted = await navigator.storage.persisted();
    return persisted ? 'persisted' : 'not-persisted';
  } catch {
    return 'unsupported';
  }
}

/**
 * Requests persistent storage from the browser when supported.
 * Safe to call during storage initialization — never throws.
 */
export async function requestStoragePersistence(): Promise<StoragePersistenceStatus> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage) {
      return 'unsupported';
    }
    if (typeof navigator.storage.persisted === 'function') {
      const alreadyPersisted = await navigator.storage.persisted();
      if (alreadyPersisted) {
        return 'persisted';
      }
    }
    if (typeof navigator.storage.persist !== 'function') {
      return getStoragePersistenceStatus();
    }
    const granted = await navigator.storage.persist();
    return granted ? 'persisted' : 'not-persisted';
  } catch {
    return getStoragePersistenceStatus();
  }
}
