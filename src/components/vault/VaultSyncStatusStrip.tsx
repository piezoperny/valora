import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  CloudUpload,
  HeartPulse,
  RefreshCw,
} from 'lucide-react';
import type { SyncState } from '../../sync';
import type { DataHealthReport } from '../../domain/dataHealth';
import { Card, PillBadge } from '../ui';

export interface VaultSyncStatusStripProps {
  syncState: SyncState;
  healthReport: DataHealthReport;
  syncBusy: boolean;
  onSyncNow: () => Promise<void> | void;
  onOpenConflicts: () => void;
  onJumpToHealth: () => void;
}

const STALE_SYNC_MS = 7 * 86_400_000;

export const VaultSyncStatusStrip: React.FC<VaultSyncStatusStripProps> = ({
  syncState,
  healthReport,
  syncBusy,
  onSyncNow,
  onOpenConflicts,
  onJumpToHealth,
}) => {
  const isLinked = Boolean(syncState.driveFileId);
  const lastSyncedLabel = syncState.lastSyncedAtMs
    ? new Date(syncState.lastSyncedAtMs).toLocaleString()
    : 'Never synced';
  const isStale =
    isLinked &&
    syncState.lastSyncedAtMs !== null &&
    Date.now() - syncState.lastSyncedAtMs > STALE_SYNC_MS;

  const renderSyncSummary = () => {
    if (!isLinked) {
      return (
        <div className="flex items-center gap-2 min-w-0">
          <Cloud className="w-4 h-4 text-ink-muted-light dark:text-ink-muted-dark shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-ink-light dark:text-ink-dark">
              Google Drive not linked
            </p>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate">
              Data is stored locally on this device only
            </p>
          </div>
        </div>
      );
    }
    if (syncState.status === 'CONFLICT') {
      return (
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle className="w-4 h-4 text-coral shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-coral">
              {syncState.conflicts.length}{' '}
              {syncState.conflicts.length === 1 ? 'sync conflict' : 'sync conflicts'}
            </p>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate">
              Resolve conflicts to resume Drive sync
            </p>
          </div>
        </div>
      );
    }
    if (syncState.status === 'SYNCING') {
      return (
        <div className="flex items-center gap-2 min-w-0">
          <RefreshCw className="w-4 h-4 text-lavender animate-spin shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold">Syncing with Google Drive…</p>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate">
              {syncState.driveFileName || 'valora.db'}
            </p>
          </div>
        </div>
      );
    }
    if (syncState.syncPausedReason) {
      return (
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
              Sync paused
            </p>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate">
              Resume, push, or unlink Google Drive below
            </p>
          </div>
        </div>
      );
    }
    if (syncState.status === 'NEEDS_RECONNECT' || syncState.status === 'OFFLINE') {
      return (
        <div className="flex items-center gap-2 min-w-0">
          <CloudOff className="w-4 h-4 text-coral shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-coral">
              {syncState.status === 'OFFLINE' ? 'Offline' : 'Sync attention needed'}
            </p>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate">
              {syncState.error ||
                (syncState.status === 'OFFLINE'
                  ? 'Changes are saved locally until you reconnect'
                  : 'Reconnect Google Drive to resume')}
            </p>
          </div>
        </div>
      );
    }
    if (syncState.pendingChanges) {
      return (
        <div className="flex items-center gap-2 min-w-0">
          <CloudUpload className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold">Pending local changes</p>
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate tabular-nums">
              Last synced: {lastSyncedLabel}
            </p>
          </div>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2 min-w-0">
        <CheckCircle2 className="w-4 h-4 text-sage-mint shrink-0" />
        <div className="min-w-0">
          <p className="text-xs font-semibold">
            {isStale ? 'Synced (over 7 days ago)' : 'Synced with Google Drive'}
          </p>
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate tabular-nums">
            Last synced: {lastSyncedLabel}
          </p>
        </div>
      </div>
    );
  };

  return (
    <Card
      padding="sm"
      data-testid="vault-sync-health-strip"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      {renderSyncSummary()}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="vault-strip-health-btn"
          onClick={onJumpToHealth}
          className="cursor-pointer"
          title="Open Data & Health diagnostics"
        >
          <PillBadge
            variant={healthReport.status === 'healthy' ? 'mint' : 'amber'}
            icon={<HeartPulse className="w-3 h-3" />}
          >
            {healthReport.status === 'healthy'
              ? 'Data healthy'
              : `${healthReport.totalIssueCount} health ${
                  healthReport.totalIssueCount === 1 ? 'item' : 'items'
                }`}
          </PillBadge>
        </button>

        {syncState.status === 'CONFLICT' ? (
          <button
            type="button"
            onClick={onOpenConflicts}
            className="rounded-full px-3 py-1 text-xs font-semibold bg-coral text-white hover:opacity-90 cursor-pointer"
          >
            Resolve
          </button>
        ) : isLinked ? (
          <button
            type="button"
            data-testid="vault-strip-sync-now"
            disabled={syncBusy || syncState.status === 'SYNCING'}
            onClick={() => void onSyncNow()}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={[
                'w-3 h-3',
                syncBusy || syncState.status === 'SYNCING' ? 'animate-spin' : '',
              ].join(' ')}
            />
            <span>Sync now</span>
          </button>
        ) : null}
      </div>
    </Card>
  );
};
