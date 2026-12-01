import React from 'react';

export interface ValoraLogoProps {
  className?: string;
  size?: number;
}

/**
 * Minimalist geometric V-leaf / folded-ribbon mark in Botanical Pine.
 * Designed to stay crisp at 16px, 32px, and 512px.
 */
export const ValoraLogo: React.FC<ValoraLogoProps> = ({
  className = '',
  size = 24,
}) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={['shrink-0', className].filter(Boolean).join(' ')}
    >
      {/* Left folded ribbon / leaf facet */}
      <path
        d="M5.5 7.5C5.5 6.95 5.95 6.5 6.5 6.5H10.8C11.45 6.5 12.04 6.89 12.3 7.49L16 16.2L13.15 23.15C12.75 24.1 11.41 24.1 11.01 23.15L5.64 10.35C5.55 10.13 5.5 9.89 5.5 9.65V7.5Z"
        fill="#2D7A59"
      />
      {/* Right deeper folded facet */}
      <path
        d="M26.5 7.5C26.5 6.95 26.05 6.5 25.5 6.5H21.2C20.55 6.5 19.96 6.89 19.7 7.49L13.15 23.15C13.78 24.65 15.88 25.5 16 25.5C16.62 25.5 17.18 25.13 17.43 24.55L26.36 10.35C26.45 10.13 26.5 9.89 26.5 9.65V7.5Z"
        fill="#1F5C42"
      />
      {/* Subtle botanical leaf vein highlight */}
      <path
        d="M16 16.2L19.7 7.49C19.96 6.89 20.55 6.5 21.2 6.5H25.5C26.05 6.5 26.5 6.95 26.5 7.5V9.65C26.5 9.89 26.45 10.13 26.36 10.35L17.43 24.55C17.18 25.13 16.62 25.5 16 25.5V16.2Z"
        fill="#3B966E"
        fillOpacity={0.28}
      />
    </svg>
  );
};

export interface ValoraWordmarkProps {
  className?: string;
}

export const ValoraWordmark: React.FC<ValoraWordmarkProps> = ({
  className = '',
}) => {
  return (
    <span
      className={[
        'font-semibold tracking-tight text-ink-light dark:text-ink-dark select-none',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      valora
    </span>
  );
};
