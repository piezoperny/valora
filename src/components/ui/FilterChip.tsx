import React from 'react';

export interface FilterChipProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  selected?: boolean;
  icon?: React.ReactNode;
  count?: number;
  accentColor?: string;
  onRemove?: () => void;
}

export const FilterChip: React.FC<FilterChipProps> = ({
  label,
  selected = false,
  icon,
  count,
  accentColor,
  onRemove,
  className = '',
  style,
  type = 'button',
  ...rest
}) => {
  const hasAccent = selected && Boolean(accentColor);
  const mergedStyle = hasAccent
    ? {
        borderColor: accentColor,
        backgroundColor: `${accentColor}1F`,
        color: accentColor,
        ...style,
      }
    : style;

  const baseToneClasses = selected
    ? hasAccent
      ? 'font-semibold shadow-xs'
      : 'bg-ink-light text-surface-light border-ink-light dark:bg-ink-dark dark:text-canvas-dark dark:border-ink-dark shadow-xs'
    : 'bg-surface-light dark:bg-surface-dark text-ink-light dark:text-ink-dark border-black/[0.08] dark:border-white/[0.1] hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark';

  const countBadge =
    typeof count === 'number' ? (
      <span
        className={[
          'ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums',
          selected
            ? 'bg-white/20 text-inherit dark:bg-black/15'
            : 'bg-black/[0.06] dark:bg-white/[0.1] text-ink-muted-light dark:text-ink-muted-dark',
        ].join(' ')}
      >
        {count}
      </span>
    ) : null;

  if (onRemove) {
    return (
      <div
        style={mergedStyle}
        className={[
          'inline-flex items-center gap-1 rounded-full pl-3.5 pr-1.5 py-1.5 text-xs font-medium transition-all duration-150 select-none border whitespace-nowrap',
          baseToneClasses,
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <button
          type={type}
          aria-pressed={selected}
          className="inline-flex items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0 text-inherit font-inherit"
          {...rest}
        >
          {icon ? <span className="shrink-0">{icon}</span> : null}
          <span>{label}</span>
          {countBadge}
        </button>
        <button
          type="button"
          aria-label={`Remove ${label}`}
          onClick={onRemove}
          className="ml-0.5 rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10 leading-none cursor-pointer"
        >
          ×
        </button>
      </div>
    );
  }

  return (
    <button
      type={type}
      aria-pressed={selected}
      style={mergedStyle}
      className={[
        'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-150 select-none cursor-pointer border whitespace-nowrap',
        baseToneClasses,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span>{label}</span>
      {countBadge}
    </button>
  );
};
