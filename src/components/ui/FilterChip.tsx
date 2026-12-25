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
      ? 'font-semibold shadow-2xs'
      : 'bg-sage-mint/16 text-pine-deep border-sage-mint/30 dark:bg-sage-mint/20 dark:text-pine-text dark:border-sage-mint/30 font-semibold shadow-2xs'
    : 'bg-surface-light dark:bg-surface-dark text-ink-muted-light dark:text-ink-muted-dark border-transparent hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark hover:text-ink-light dark:hover:text-ink-dark shadow-[0_1px_2px_rgba(20,25,23,0.04)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04)]';

  const countBadge =
    typeof count === 'number' ? (
      <span
        className={[
          'ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums',
          selected
            ? 'bg-sage-mint/20 text-inherit'
            : 'bg-black/[0.06] dark:bg-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark',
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
          'inline-flex items-center gap-1 rounded-full pl-3.5 pr-1.5 py-1.5 text-xs font-medium transition-all duration-150 select-none border whitespace-nowrap lowercase',
          baseToneClasses,
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <button
          type={type}
          aria-pressed={selected}
          className="inline-flex items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0 text-inherit font-inherit focus:outline-none focus-visible:outline-2 focus-visible:outline-pine-text"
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
          className="ml-0.5 rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10 leading-none cursor-pointer focus:outline-none focus-visible:outline-2 focus-visible:outline-pine-text"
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
        'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-150 select-none cursor-pointer border whitespace-nowrap lowercase focus:outline-none focus-visible:outline-2 focus-visible:outline-pine-text focus-visible:outline-offset-2',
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
