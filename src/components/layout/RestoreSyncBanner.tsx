import React, { useState } from 'react';
import { CloudOff, X } from 'lucide-react';
import { syncOrchestrator, type SyncState } from '../../sync';

export interface RestoreSyncBannerProps {
  syncState: SyncState;
  hasLocalDirty: boolean;
  isOnline: boolean;
  reconnectBannerDismissed: boolean;
  onDismissReconnectBanner: () => void;
  onReconnectClick: () => void;
  onDataReload: () => Promise<void>;
}

export const RestoreSyncBanner: React.FC<RestoreSyncBannerProps> = ({
  syncState,
  hasLocalDirty,
  isOnline,
  reconnectBannerDismissed,
  onDismissReconnectBanner,
  onReconnectClick,
  onDataReload,
}) => {
  const [restoreSyncBusy, setRestoreSyncBusy] = useState(false);
  const [restoreSyncError, setRestoreSyncError] = useState<string | null>(null);

  return (
    <>
      {syncState.syncPausedReason === 'restore' && (
        <div
          data-testid="restore-sync-paused-banner"
          role="status"
          className="mb-4 rounded-2xl px-4 py-3 bg-amber-pastel/12 border border-amber-pastel/35 space-y-2 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <CloudOff className="w-4 h-4 text-amber-pastel shrink-0" />
              <span className="font-medium text-ink-light dark:text-ink-dark">
                Restored local database — Google Drive auto-sync is paused so cloud data won&apos;t overwrite your restore.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={restoreSyncBusy}
                data-testid="restore-banner-force-push-btn"
                onClick={async () => {
                  setRestoreSyncBusy(true);
                  setRestoreSyncError(null);
                  try {
                    await syncOrchestrator.forcePushToDrive();
                    await onDataReload();
                  } catch (err) {
                    setRestoreSyncError(
                      err instanceof Error
                        ? err.message
                        : 'Failed to push restored database to Google Drive.',
                    );
                  } finally {
                    setRestoreSyncBusy(false);
                  }
                }}
                className="rounded-full px-3 py-1 text-[11px] font-semibold bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer disabled:opacity-50"
              >
                {restoreSyncBusy ? 'Working…' : 'Push to Drive'}
              </button>
              <button
                type="button"
                disabled={restoreSyncBusy}
                data-testid="restore-banner-unlink-btn"
                onClick={async () => {
                  setRestoreSyncBusy(true);
                  setRestoreSyncError(null);
                  try {
                    await syncOrchestrator.unlinkDrive();
                    await onDataReload();
                  } catch (err) {
                    setRestoreSyncError(
                      err instanceof Error
                        ? err.message
                        : 'Failed to unlink Google Drive.',
                    );
                  } finally {
                    setRestoreSyncBusy(false);
                  }
                }}
                className="rounded-full px-3 py-1 text-[11px] font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] hover:opacity-85 transition-opacity cursor-pointer disabled:opacity-50"
              >
                Unlink Drive
              </button>
              <button
                type="button"
                disabled={restoreSyncBusy}
                data-testid="restore-banner-resume-btn"
                onClick={async () => {
                  setRestoreSyncBusy(true);
                  setRestoreSyncError(null);
                  try {
                    await syncOrchestrator.resumeSyncAfterRestore();
                    await onDataReload();
                  } catch (err) {
                    setRestoreSyncError(
                      err instanceof Error
                        ? err.message
                        : 'Failed to resume Google Drive sync.',
                    );
                  } finally {
                    setRestoreSyncBusy(false);
                  }
                }}
                className="rounded-full px-3 py-1 text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark cursor-pointer disabled:opacity-50"
              >
                Resume Sync
              </button>
            </div>
          </div>
          {restoreSyncError && (
            <p role="alert" className="text-[11px] text-coral font-medium">
              {restoreSyncError}
            </p>
          )}
        </div>
      )}

      {syncState.status === 'NEEDS_RECONNECT' &&
        hasLocalDirty &&
        isOnline &&
        !reconnectBannerDismissed && (
          <div
            data-testid="reconnect-unsaved-banner"
            className="mb-4 rounded-2xl px-4 py-2.5 bg-coral/12 border border-coral/30 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CloudOff className="w-4 h-4 text-coral shrink-0" />
              <span className="font-medium">
                You have unsaved local changes — reconnect Google Drive to sync.
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onReconnectClick}
                className="rounded-full px-3 py-1 text-[11px] font-semibold bg-coral text-white hover:opacity-90 cursor-pointer"
              >
                Reconnect &amp; Sync
              </button>
              <button
                type="button"
                aria-label="Dismiss reconnect notice"
                onClick={onDismissReconnectBanner}
                className="p-1 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
    </>
  );
};
