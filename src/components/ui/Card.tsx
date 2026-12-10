import React from 'react';

export type CardPadding = 'none' | 'sm' | 'md' | 'lg';
export type CardTone = 'default' | 'muted' | 'mint' | 'lavender';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: CardPadding;
  tone?: CardTone;
  interactive?: boolean;
}

const PADDING_MAP: Record<CardPadding, string> = {
  none: '',
  sm: 'p-3.5',
  md: 'p-5',
  lg: 'p-6',
};

const TONE_MAP: Record<CardTone, string> = {
  default:
    'bg-surface-light dark:bg-surface-dark border-black/[0.06] dark:border-white/[0.08]',
  muted:
    'bg-surface-muted-light dark:bg-surface-muted-dark border-black/[0.04] dark:border-white/[0.06]',
  mint: 'bg-sage-mint/[0.08] dark:bg-sage-mint/[0.12] border-sage-mint/20',
  lavender: 'bg-lavender/[0.08] dark:bg-lavender/[0.12] border-lavender/20',
};

export const Card: React.FC<CardProps> = ({
  children,
  className = '',
  padding = 'md',
  tone = 'default',
  interactive = false,
  ...rest
}) => {
  return (
    <div
      className={[
        'rounded-3xl border shadow-[0_2px_12px_-4px_rgba(24,26,25,0.05)] dark:shadow-[0_2px_12px_-4px_rgba(0,0,0,0.35)] transition-all duration-200',
        PADDING_MAP[padding],
        TONE_MAP[tone],
        interactive
          ? 'cursor-pointer hover:shadow-[0_6px_20px_-6px_rgba(24,26,25,0.1)] dark:hover:shadow-[0_6px_20px_-6px_rgba(0,0,0,0.45)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99]'
          : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {children}
    </div>
  );
};
