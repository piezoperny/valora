import React, { useCallback, useEffect, useState } from 'react';
import { Database, HardDrive, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { getDbClient } from '../../db/dbClient';
import type { DatabaseStats } from '../../db/errors';
import {
  getStoragePersistenceStatus,
  requestStoragePersistence,
  type StoragePersistenceStatus,
} from '../../utils/storagePersistence';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatBackendLabel(backend: DatabaseStats['storageBackend']): string {
  switch (backend) {
    case 'opfs-sahpool':
      return 'OPFS (SAHPool)';
    case 'idb':
      return 'IndexedDB';
    case 'memory':
      return 'In-memory';
  }
}

export const VaultStorageHealthSection: React.FC = () => {
  const [dbStats, setDbStats] = useState<DatabaseStats | null>(null);
  const [quotaEstimate, setQuotaEstimate] = useState<{
    usage: number | null;
    quota: number | null;
  }>({ usage: null, quota: null });
  const [persistenceStatus, setPersistenceStatus] =
    useState<StoragePersistenceStatus | null>(null);
  const [requestingPersistence, setRequestingPersistence] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStorageInfo = useCallback(async () => {
    try {
      const client = getDbClient();
      const stats = await client.getDatabaseStats();
      setDbStats(stats);
    } catch {
      // Ignore if DB stats unavailable in minimal test environments
    }

    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.storage &&
        typeof navigator.storage.estimate === 'function'
      ) {
        const est = await navigator.storage.estimate();
        setQuotaEstimate({
          usage: typeof est.usage === 'number' ? est.usage : null,
          quota: typeof est.quota === 'number' ? est.quota : null,
        });
      }
    } catch {
      // Ignore storage estimate errors in restricted contexts
    }

    const nextPersistence = await getStoragePersistenceStatus();
    setPersistenceStatus(nextPersistence);
  }, []);

  useEffect(() => {
    void loadStorageInfo();
  }, [loadStorageInfo]);

  const handleRequestPersistence = async () => {
    if (requestingPersistence) return;
    setRequestingPersistence(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const next = await requestStoragePersistence();
      setPersistenceStatus(next);
      if (next === 'persisted') {
        setStatusMsg('Persistent storage granted — browser will protect local OPFS data.');
      } else if (next === 'not-persisted') {
        setStatusMsg(
          'Browser kept storage as best-effort. Installing Valora as a PWA or bookmarking it usually grants persistence.',
        );
      } else {
        setStatusMsg('Persistent storage API is not supported in this browser.');
      }
    } finally {
      setRequestingPersistence(false);
    }
  };

  const handleCompact = async () => {
    if (busy) return;
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const beforeBytes = dbStats?.dbSizeBytes ?? null;
      const next = await getDbClient().optimizeDatabase({ vacuum: true });
      setDbStats(next);
      const savedBytes =
        beforeBytes !== null && beforeBytes > next.dbSizeBytes
          ? beforeBytes - next.dbSizeBytes
          : 0;
      setStatusMsg(
        savedBytes > 0
          ? `Database optimized & compacted (reclaimed ${formatBytes(savedBytes)}).`
          : 'Database indexes optimized and compacted.',
      );
      void loadStorageInfo();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to compact database.',
      );
    } finally {
      setBusy(false);
    }
  };

  const quotaRatio =
    quotaEstimate.usage !== null &&
    quotaEstimate.quota !== null &&
    quotaEstimate.quota > 0
      ? Math.min(100, (quotaEstimate.usage / quotaEstimate.quota) * 100)
      : null;

  const freelistPct = dbStats ? Math.round(dbStats.freelistRatio * 100) : 0;

  return (
    <div
      data-testid="vault-storage-health-section"
      className="pt-4 border-t border-black/[0.06] dark:border-white/[0.06] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <HardDrive className="w-3.5 h-3.5 text-sage-mint" />
          <p className="text-xs font-semibold">Storage &amp; SQLite Maintenance</p>
        </div>
        <button
          type="button"
          data-testid="vault-compact-db-btn"
          disabled={busy}
          onClick={() => void handleCompact()}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 transition-opacity cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          <span>{busy ? 'Compacting…' : 'Optimize & compact'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-2xl p-3 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 space-y-0.5">
          <div className="flex items-center gap-1 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            <Database className="w-3 h-3" />
            <span>SQLite file</span>
          </div>
          <p className="font-semibold tabular-nums">
            {dbStats ? formatBytes(dbStats.dbSizeBytes) : '—'}
          </p>
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
            {dbStats
              ? `${formatBackendLabel(dbStats.storageBackend)} · ${freelistPct}% free pages`
              : 'Checking engine…'}
          </p>
        </div>

        <div className="rounded-2xl p-3 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 space-y-0.5">
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Browser storage quota
          </p>
          <p className="font-semibold tabular-nums">
            {quotaEstimate.usage !== null ? formatBytes(quotaEstimate.usage) : '—'}
            {quotaEstimate.quota !== null ? (
              <span className="font-normal text-ink-muted-light dark:text-ink-muted-dark">
                {' '}
                / {formatBytes(quotaEstimate.quota)}
              </span>
            ) : null}
          </p>
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
            {quotaRatio !== null ? `${quotaRatio.toFixed(2)}% of origin quota used` : 'Origin estimate unavailable'}
          </p>
        </div>

        <div className="rounded-2xl p-3 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 space-y-0.5">
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Storage pool slots
          </p>
          <p className="font-semibold tabular-nums">
            {dbStats?.sahPoolCapacity !== undefined
              ? `${dbStats.sahPoolUsed ?? 1} / ${dbStats.sahPoolCapacity} slots`
              : dbStats
                ? `${dbStats.pageCount.toLocaleString()} pages`
                : '—'}
          </p>
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            {dbStats?.sahPoolCapacity !== undefined
              ? 'OPFS SAHPool capacity'
              : 'IndexedDB / memory pages'}
          </p>
        </div>
      </div>

      <div
        data-testid="vault-storage-persistence-row"
        className="rounded-2xl p-3 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 flex flex-wrap items-center justify-between gap-2 text-xs"
      >
        <div className="flex items-start gap-2 min-w-0">
          {persistenceStatus === 'persisted' ? (
            <ShieldCheck className="w-4 h-4 text-pine dark:text-[#4EB889] shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-ink-muted-light dark:text-ink-muted-dark shrink-0 mt-0.5" />
          )}
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold">Persistent storage</span>
              <span
                data-testid="vault-storage-persistence-badge"
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  persistenceStatus === 'persisted'
                    ? 'bg-pine/15 text-pine dark:bg-[#4EB889]/15 dark:text-[#4EB889]'
                    : 'bg-black/[0.06] dark:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark'
                }`}
              >
                {persistenceStatus === 'persisted'
                  ? 'Persisted'
                  : persistenceStatus === 'not-persisted'
                    ? 'Best-effort'
                    : persistenceStatus === 'unsupported'
                      ? 'Unavailable'
                      : 'Checking…'}
              </span>
            </div>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              {persistenceStatus === 'persisted'
                ? 'Browser protects local OPFS data from automatic eviction under storage pressure.'
                : persistenceStatus === 'not-persisted'
                  ? 'Browser may evict local data if disk space runs low. Request persistence to harden storage.'
                  : persistenceStatus === 'unsupported'
                    ? 'Persistent storage status is unavailable in this browser context.'
                    : 'Checking browser persistence status…'}
            </p>
          </div>
        </div>
        {persistenceStatus === 'not-persisted' && (
          <button
            type="button"
            data-testid="vault-request-persistence-btn"
            disabled={requestingPersistence}
            onClick={() => void handleRequestPersistence()}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold bg-pine text-white dark:bg-[#2D7A59] hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer shrink-0"
          >
            <span>{requestingPersistence ? 'Requesting…' : 'Request persistence'}</span>
          </button>
        )}
      </div>

      {statusMsg && (
        <p className="text-[11px] font-medium text-pine dark:text-[#4EB889]" role="status">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p className="text-[11px] font-medium text-coral" role="alert">
          {errorMsg}
        </p>
      )}
    </div>
  );
};
