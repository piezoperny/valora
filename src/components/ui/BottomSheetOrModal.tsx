import React, { useEffect } from 'react';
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

export const BottomSheetOrModal: React.FC<BottomSheetOrModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidthClass = 'sm:max-w-lg',
}) => {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? 'Dialog'}
      onClick={onClose}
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
