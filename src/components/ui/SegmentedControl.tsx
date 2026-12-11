import React from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  className = '',
  ariaLabel = 'Segmented control',
}: SegmentedControlProps<T>): React.ReactElement {
  const sizeClass =
    size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={[
        'inline-flex items-center rounded-full p-1 bg-surface-muted-light dark:bg-canvas-dark/80 border border-black/[0.04] dark:border-white/[0.04]',
        fullWidth ? 'w-full' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(opt.value)}
            className={[
              'inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-all duration-150 select-none cursor-pointer',
              sizeClass,
              fullWidth ? 'flex-1' : '',
              isActive
                ? 'bg-surface-light dark:bg-surface-muted-dark text-ink-light dark:text-white shadow-xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                : 'text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {opt.icon ? <span className="shrink-0">{opt.icon}</span> : null}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
