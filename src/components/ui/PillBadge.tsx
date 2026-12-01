import React from 'react';

export type PillBadgeVariant =
  | 'mint'
  | 'coral'
  | 'lavender'
  | 'amber'
  | 'neutral';
export type PillBadgeSize = 'sm' | 'md';

export interface PillBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: PillBadgeVariant;
  size?: PillBadgeSize;
  icon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<PillBadgeVariant, string> = {
  mint: 'bg-sage-mint/14 text-[#2C7A56] dark:bg-sage-mint/20 dark:text-[#7CD9AA]',
  coral: 'bg-coral/14 text-[#B84545] dark:bg-coral/20 dark:text-[#F49A9A]',
  lavender:
    'bg-lavender/15 text-[#4959B8] dark:bg-lavender/20 dark:text-[#B5C0FF]',
  amber:
    'bg-amber-pastel/15 text-[#9E6816] dark:bg-amber-pastel/20 dark:text-[#F5C77E]',
  neutral:
    'bg-black/[0.06] text-ink-muted-light dark:bg-white/[0.1] dark:text-ink-muted-dark',
};

const SIZE_CLASSES: Record<PillBadgeSize, string> = {
  sm: 'px-2.5 py-0.5 text-xs gap-1',
  md: 'px-3 py-1 text-xs font-medium gap-1.5',
};

export const PillBadge: React.FC<PillBadgeProps> = ({
  children,
  variant = 'neutral',
  size = 'md',
  icon,
  className = '',
  ...rest
}) => {
  return (
    <span
      className={[
        'inline-flex items-center rounded-full font-medium leading-tight tabular-nums select-none whitespace-nowrap',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span>{children}</span>
    </span>
  );
};
