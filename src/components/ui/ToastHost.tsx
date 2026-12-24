import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Info, RotateCcw, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'success' | 'danger';
  actionLabel?: string;
  onAction?: () => Promise<void> | void;
  durationMs?: number;
}

export interface ToastHostProps {
  toast: ToastItem | null;
  onDismiss: (id: string) => void;
}

export const ToastHost: React.FC<ToastHostProps> = ({ toast, onDismiss }) => {
  const [paused, setPaused] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    setActionBusy(false);
    setPaused(false);
  }, [toast?.id]);

  useEffect(() => {
    if (!toast || paused || actionBusy) return;
    const duration =
      toast.durationMs ?? (toast.onAction ? 5500 : 3200);
    const timer = window.setTimeout(() => {
      onDismissRef.current(toast.id);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [toast, paused, actionBusy]);

  if (!toast) return null;

  const handleAction = async () => {
    if (!toast.onAction || actionBusy) return;
    try {
      setActionBusy(true);
      await toast.onAction();
    } catch (err) {
      console.error('Toast action failed:', err);
    } finally {
      setActionBusy(false);
      onDismiss(toast.id);
    }
  };

  const iconNode =
    toast.tone === 'success' ? (
      <CheckCircle2 className="w-4 h-4 text-sage-mint shrink-0" />
    ) : toast.tone === 'danger' ? (
      <RotateCcw className="w-4 h-4 text-coral shrink-0" />
    ) : (
      <Info className="w-4 h-4 text-sage-mint shrink-0" />
    );

  return (
    <div
      data-testid="toast-host"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6 left-1/2 -translate-x-1/2 z-[60] w-max max-w-[calc(100vw-2rem)] sm:max-w-md pointer-events-auto"
    >
      <div className="flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 bg-ink-light text-surface-light dark:bg-surface-elevated-dark dark:text-ink-dark border border-black/15 dark:border-white/10 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.35)]">
        {iconNode}
        <span
          data-testid="toast-message"
          className="text-xs sm:text-sm font-medium leading-snug break-words"
        >
          {toast.message}
        </span>

        {toast.actionLabel && toast.onAction && (
          <button
            type="button"
            data-testid="toast-action-btn"
            disabled={actionBusy}
            onClick={() => void handleAction()}
            className="ml-1 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold bg-sage-mint text-white hover:opacity-95 active:scale-95 transition-all cursor-pointer shrink-0 disabled:opacity-50"
          >
            {actionBusy ? 'Undoing…' : toast.actionLabel}
          </button>
        )}

        <button
          type="button"
          data-testid="toast-dismiss-btn"
          aria-label="Dismiss notification"
          onClick={() => onDismiss(toast.id)}
          className="p-1 rounded-full text-surface-light/70 dark:text-ink-muted-dark hover:text-surface-light dark:hover:text-ink-dark hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
