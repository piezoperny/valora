import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export interface BottomSheetOrModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
}

// Reference-counted body scroll lock so overlapping drawers/modals never get stuck locked
let openModalLockCount = 0;
let savedBodyOverflow: string | null = null;

function acquireBodyScrollLock(): void {
  if (typeof document === 'undefined') return;
  if (openModalLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  openModalLockCount += 1;
}

function releaseBodyScrollLock(): void {
  if (typeof document === 'undefined') return;
  openModalLockCount = Math.max(0, openModalLockCount - 1);
  if (openModalLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow ?? '';
    savedBodyOverflow = null;
  }
}

export const BottomSheetOrModal: React.FC<BottomSheetOrModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidthClass = 'sm:max-w-lg',
}) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const backdropPointerDownRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    acquireBodyScrollLock();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      releaseBodyScrollLock();
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        try {
          prev.focus({ preventScroll: true });
        } catch {
          // Ignore focus errors in detached environments
        }
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? 'Dialog'}
      onPointerDown={(e) => {
        backdropPointerDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropPointerDownRef.current) {
          onCloseRef.current();
        }
        backdropPointerDownRef.current = false;
      }}
    >
      <div
        className={[
          'w-full bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] shadow-2xl',
          'rounded-t-3xl sm:rounded-3xl max-h-[90dvh] flex flex-col overflow-hidden',
          maxWidthClass,
        ].join(' ')}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile drag handle */}
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-black/15 dark:bg-white/20" />
        </div>

        {(title || subtitle) ? (
          <div className="flex items-start justify-between gap-3 px-5 pt-3 pb-3 sm:pt-5 border-b border-black/[0.05] dark:border-white/[0.06]">
            <div>
              {title ? (
                <h2 className="text-base font-semibold text-ink-light dark:text-ink-dark">
                  {title}
                </h2>
              ) : null}
              {subtitle ? (
                <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-0.5">
                  {subtitle}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className="rounded-full p-1.5 text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="flex justify-end px-5 pt-3 sm:pt-4">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className="rounded-full p-1.5 text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="px-5 py-4 overflow-y-auto flex-1">{children}</div>

        {footer ? (
          <div className="px-5 py-3.5 border-t border-black/[0.05] dark:border-white/[0.06] bg-surface-muted-light/50 dark:bg-surface-muted-dark/50">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
};
