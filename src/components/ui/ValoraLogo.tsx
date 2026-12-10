import React, { useId } from 'react';

export interface ValoraLogoProps {
  className?: string;
  size?: number;
  variant?: 'tile' | 'mark';
}

/**
 * Apple-satin folded-V Valora brand mark.
 * - `tile` (default): Squircle badge with slightly darker Botanical Pine gradient,
 *   ambient top glow, specular rim, and folded ivory/jade V.
 * - `mark`: Standalone folded-V emblem for compact or monochrome contexts.
 */
export const ValoraLogo: React.FC<ValoraLogoProps> = ({
  className = '',
  size = 24,
  variant = 'tile',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgPineId = `valora-bg-pine-${uid}`;
  const topGlowId = `valora-top-glow-${uid}`;
  const ivorySatinId = `valora-ivory-satin-${uid}`;
  const ivoryRimId = `valora-ivory-rim-${uid}`;
  const jadeSatinId = `valora-jade-satin-${uid}`;
  const jadeSheenId = `valora-jade-sheen-${uid}`;
  const foldShadowId = `valora-fold-shadow-${uid}`;
  const elevationId = `valora-elevation-${uid}`;
  const markLeftId = `valora-mark-left-${uid}`;
  const markRightId = `valora-mark-right-${uid}`;

  const classes = ['shrink-0', className].filter(Boolean).join(' ');

  if (variant === 'mark') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="80 102 352 308"
        width={size}
        height={size}
        fill="none"
        aria-hidden="true"
        data-variant="mark"
        className={classes}
      >
        <defs>
          <linearGradient id={markLeftId} x1="120" y1="118" x2="256" y2="370" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4EB889" />
            <stop offset="100%" stopColor="#2D7A59" />
          </linearGradient>
          <linearGradient id={markRightId} x1="390" y1="120" x2="240" y2="394" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2D7A59" />
            <stop offset="100%" stopColor="#194D36" />
          </linearGradient>
        </defs>
        <path
          d="M 96 132 L 110 118 H 164 C 173 118 181 123 185 131 L 260 258 L 236 376 L 100 176 C 97.4 172.2 96 167.7 96 163.1 V 132 Z"
          fill={`url(#${markLeftId})`}
        />
        <path
          d="M 196 318 C 209 337 228 340 241 320 L 327 131 C 331 123 339 118 348 118 H 402 L 416 132 V 163.1 C 416 167.7 414.6 172.2 412 176 L 274.5 381.2 C 265.7 394.3 246.3 394.3 237.5 381.2 L 196 318 Z"
          fill={`url(#${markRightId})`}
        />
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      data-variant="tile"
      className={classes}
    >
      <defs>
        <linearGradient id={bgPineId} x1="256" y1="0" x2="256" y2="512" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#276E50" />
          <stop offset="52%" stopColor="#1B523A" />
          <stop offset="100%" stopColor="#0F3324" />
        </linearGradient>
        <radialGradient id={topGlowId} cx="256" cy="48" r="320" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#409D74" stopOpacity="0.34" />
          <stop offset="55%" stopColor="#2B7555" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#0F3324" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={ivorySatinId} x1="120" y1="118" x2="256" y2="370" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FCFBF8" />
          <stop offset="65%" stopColor="#F5F2EC" />
          <stop offset="100%" stopColor="#EAE6DF" />
        </linearGradient>
        <linearGradient id={ivoryRimId} x1="96" y1="118" x2="220" y2="290" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={jadeSatinId} x1="390" y1="120" x2="240" y2="394" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6BC099" />
          <stop offset="48%" stopColor="#459A74" />
          <stop offset="100%" stopColor="#2B7756" />
        </linearGradient>
        <linearGradient id={jadeSheenId} x1="256" y1="118" x2="380" y2="340" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#B4ECD1" stopOpacity="0.45" />
          <stop offset="45%" stopColor="#6BC099" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#194D36" stopOpacity="0.18" />
        </linearGradient>
        <linearGradient id={foldShadowId} x1="220" y1="318" x2="256" y2="368" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0B291C" stopOpacity="0" />
          <stop offset="65%" stopColor="#0B291C" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#0B291C" stopOpacity="0.34" />
        </linearGradient>
        <filter id={elevationId} x="-20%" y="-20%" width="140%" height="145%">
          <feDropShadow dx="0" dy="14" stdDeviation="16" floodColor="#071C13" floodOpacity="0.42" />
          <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#071C13" floodOpacity="0.24" />
        </filter>
      </defs>

      <rect width="512" height="512" rx="116" fill={`url(#${bgPineId})`} />
      <rect width="512" height="512" rx="116" fill={`url(#${topGlowId})`} />
      <path
        d="M 116 2 H 396"
        stroke="#FFFFFF"
        strokeOpacity="0.18"
        strokeWidth="3"
        strokeLinecap="round"
      />

      <g filter={`url(#${elevationId})`}>
        <path
          d="M 96 132 L 110 118 H 164 C 173 118 181 123 185 131 L 260 258 L 236 376 L 100 176 C 97.4 172.2 96 167.7 96 163.1 V 132 Z"
          fill={`url(#${ivorySatinId})`}
        />
        <path
          d="M 97.5 132.5 L 110.5 119.5 H 164 C 172 119.5 179.5 124 183.5 131.5 L 258 258"
          fill="none"
          stroke={`url(#${ivoryRimId})`}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M 192 311 L 254 248 L 262 262 L 236 376 L 192 311 Z"
          fill={`url(#${foldShadowId})`}
        />
        <path
          d="M 196 318 C 209 337 228 340 241 320 L 327 131 C 331 123 339 118 348 118 H 402 L 416 132 V 163.1 C 416 167.7 414.6 172.2 412 176 L 274.5 381.2 C 265.7 394.3 246.3 394.3 237.5 381.2 L 196 318 Z"
          fill={`url(#${jadeSatinId})`}
        />
        <path
          d="M 196 318 C 209 337 228 340 241 320 L 327 131 C 331 123 339 118 348 118 H 402 L 416 132 V 163.1 C 416 167.7 414.6 172.2 412 176 L 274.5 381.2 C 265.7 394.3 246.3 394.3 237.5 381.2 L 196 318 Z"
          fill={`url(#${jadeSheenId})`}
        />
        <path
          d="M 242 320 L 328 131.5 C 332 124 339.5 119.5 348 119.5 H 401.5 L 414.5 132.5"
          fill="none"
          stroke="#B9F0D6"
          strokeOpacity="0.45"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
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
