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
  default: 'bg-surface-light dark:bg-surface-dark',
  muted: 'bg-surface-muted-light dark:bg-surface-muted-dark',
  mint: 'bg-sage-mint/[0.08] dark:bg-sage-mint/[0.11]',
  lavender: 'bg-lavender/[0.08] dark:bg-lavender/[0.12]',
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
        'rounded-[26px] shadow-[0_1px_2px_rgba(20,25,23,0.04),0_8px_24px_-12px_rgba(20,25,23,0.06)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.055),0_12px_28px_-16px_rgba(0,0,0,0.55)] transition-all duration-200 ease-snappy',
        PADDING_MAP[padding],
        TONE_MAP[tone],
        interactive
          ? 'cursor-pointer hover:shadow-[0_4px_12px_rgba(20,25,23,0.06),0_12px_28px_-10px_rgba(20,25,23,0.09)] dark:hover:bg-surface-muted-dark/90 dark:hover:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_14px_32px_-12px_rgba(0,0,0,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99]'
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
