import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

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

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  className = '',
  ariaLabel = 'Segmented control',
}: SegmentedControlProps<T>): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Map<T, HTMLButtonElement | null>>(new Map());
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);

  const measureIndicator = useCallback(() => {
    const activeBtn = buttonRefs.current.get(value);
    if (!activeBtn) {
      setIndicator(null);
      return;
    }
    const width = activeBtn.offsetWidth;
    const left = activeBtn.offsetLeft;
    if (width > 0) {
      setIndicator((prev) =>
        prev && prev.left === left && prev.width === width ? prev : { left, width },
      );
    } else {
      setIndicator(null);
    }
  }, [value]);

  useIsomorphicLayoutEffect(() => {
    measureIndicator();
  }, [measureIndicator, options.length, size, fullWidth]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', measureIndicator);
    return () => window.removeEventListener('resize', measureIndicator);
  }, [measureIndicator]);

  const sizeClass =
    size === 'sm' ? 'px-3 py-1 text-xs' : 'px-3.5 py-1.5 text-sm';

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={[
        'relative inline-flex items-center rounded-full p-1 bg-surface-muted-light dark:bg-surface-muted-dark/80',
        fullWidth ? 'w-full' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {indicator ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-0 rounded-full bg-surface-light dark:bg-surface-elevated-dark shadow-[0_1px_3px_rgba(20,25,23,0.08)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_2px_6px_rgba(0,0,0,0.35)] transition-[transform,width] duration-300 ease-spring"
          style={{
            width: `${indicator.width}px`,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      ) : null}

      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(node) => {
              buttonRefs.current.set(opt.value, node);
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(opt.value)}
            className={[
              'relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap transition-colors duration-200 select-none cursor-pointer focus:outline-none focus-visible:outline-2 focus-visible:outline-pine-text focus-visible:outline-offset-2',
              sizeClass,
              fullWidth ? 'flex-1' : '',
              isActive
                ? [
                    'text-ink-light dark:text-ink-dark font-semibold',
                    !indicator
                      ? 'bg-surface-light dark:bg-surface-elevated-dark shadow-xs'
                      : '',
                  ].join(' ')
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
