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

// Reference-counted body scroll lock + modal stack so overlapping drawers/modals
// only close the topmost modal on Escape and global shortcuts stay quiet while open.
let openModalLockCount = 0;
let savedBodyOverflow: string | null = null;
const openModalStack: symbol[] = [];

export function hasOpenModal(): boolean {
  return openModalStack.length > 0;
}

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

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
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
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const modalToken = Symbol('valora-modal');
    openModalStack.push(modalToken);
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    acquireBodyScrollLock();

    // Move initial focus inside dialog if nothing inside is already focused
    const focusTimer = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      if (!panel.contains(document.activeElement)) {
        const focusables = getFocusableElements(panel);
        if (focusables.length > 0) {
          focusables[0].focus({ preventScroll: true });
        } else {
          panel.focus({ preventScroll: true });
        }
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      const isTopmost = openModalStack[openModalStack.length - 1] === modalToken;
      if (!isTopmost) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const panel = panelRef.current;
        if (!panel) return;
        const focusables = getFocusableElements(panel);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !panel.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (active === last || !panel.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      const idx = openModalStack.lastIndexOf(modalToken);
      if (idx !== -1) openModalStack.splice(idx, 1);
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[2px] sm:p-4 motion-safe:animate-[valora-backdrop-in_150ms_ease-out]"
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
        ref={panelRef}
        tabIndex={-1}
        className={[
          'w-full bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] shadow-2xl focus:outline-none',
          'rounded-t-3xl sm:rounded-3xl max-h-[90dvh] flex flex-col overflow-hidden motion-safe:animate-[valora-sheet-in_170ms_ease-out]',
          maxWidthClass,
        ].join(' ')}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile drag handle */}
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-black/15 dark:bg-white/20" />
        </div>

        {title || subtitle ? (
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

        <div
          className={[
            'px-5 py-4 overflow-y-auto flex-1',
            !footer ? 'pb-[max(1rem,env(safe-area-inset-bottom))]' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {children}
        </div>

        {footer ? (
          <div className="px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-black/[0.05] dark:border-white/[0.06] bg-surface-muted-light/50 dark:bg-surface-muted-dark/50">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
};
