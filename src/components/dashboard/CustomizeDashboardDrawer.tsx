import React, { useEffect, useRef } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_DASHBOARD_LAYOUT,
  type DashboardWidgetConfig,
  type DashboardWidgetId,
} from './types';

export interface CustomizeDashboardDrawerProps {
  open: boolean;
  onClose: () => void;
  layout: readonly DashboardWidgetConfig[];
  onChangeLayout: (next: DashboardWidgetConfig[]) => void;
}

export const CustomizeDashboardDrawer: React.FC<CustomizeDashboardDrawerProps> = ({
  open,
  onClose,
  layout,
  onChangeLayout,
}) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!open) return null;

  const toggleVisibility = (id: DashboardWidgetId) => {
    onChangeLayout(
      layout.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)),
    );
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= layout.length) return;
    const copy = layout.map((w) => ({ ...w }));
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChangeLayout(copy);
  };

  const resetToDefault = () => {
    onChangeLayout(DEFAULT_DASHBOARD_LAYOUT.map((w) => ({ ...w })));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      data-testid="customize-dashboard-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="Customize dashboard"
    >
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-xs"
        onClick={onClose}
      />
      <div className="relative z-10 w-full max-w-md h-full bg-surface-light dark:bg-surface-dark border-l border-black/[0.08] dark:border-white/[0.08] shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08]">
          <div>
            <h2 className="text-base font-semibold text-ink-light dark:text-ink-dark">
              Customize dashboard
            </h2>
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-0.5">
              Show, hide, or reorder your Valora widgets.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customize drawer"
            className="p-2 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {layout.map((widget, idx) => (
            <div
              key={widget.id}
              data-testid={`customize-widget-${widget.id}`}
              className={[
                'flex items-center justify-between gap-3 rounded-2xl border p-3 transition-colors',
                widget.visible
                  ? 'border-black/[0.07] dark:border-white/[0.09] bg-canvas-light/60 dark:bg-canvas-dark/50'
                  : 'border-black/[0.04] dark:border-white/[0.05] opacity-60',
              ].join(' ')}
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink-light dark:text-ink-dark truncate">
                  {widget.label}
                </p>
                <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark truncate">
                  {widget.description}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => moveWidget(idx, -1)}
                  disabled={idx === 0}
                  aria-label={`Move ${widget.label} up`}
                  className="p-1.5 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveWidget(idx, 1)}
                  disabled={idx === layout.length - 1}
                  aria-label={`Move ${widget.label} down`}
                  className="p-1.5 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.08] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleVisibility(widget.id)}
                  aria-label={
                    widget.visible ? `Hide ${widget.label}` : `Show ${widget.label}`
                  }
                  data-testid={`toggle-widget-${widget.id}`}
                  className={[
                    'p-1.5 rounded-lg cursor-pointer transition-colors',
                    widget.visible
                      ? 'bg-sage-mint/15 text-sage-mint dark:text-[#4EB889]'
                      : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark',
                  ].join(' ')}
                >
                  {widget.visible ? (
                    <Eye className="w-3.5 h-3.5" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-4 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={resetToDefault}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to default</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full text-xs font-semibold bg-pine text-white hover:bg-pine-deep cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
