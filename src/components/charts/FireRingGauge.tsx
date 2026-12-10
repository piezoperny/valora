import React from 'react';

export interface FireRingGaugeProps {
  progressPct: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  label?: string;
  sublabel?: string;
  privacyMask?: boolean;
  className?: string;
}

export const FireRingGauge: React.FC<FireRingGaugeProps> = ({
  progressPct,
  size = 136,
  strokeWidth = 11,
  color = '#2D7A59',
  label,
  sublabel,
  privacyMask = false,
  className = '',
}) => {
  const clamped = Number.isFinite(progressPct)
    ? Math.max(0, Math.min(100, progressPct))
    : 0;

  const center = size / 2;
  const radius = Math.max(10, center - strokeWidth);
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div
      className={['relative inline-flex items-center justify-center shrink-0', className]
        .filter(Boolean)
        .join(' ')}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        role="img"
        aria-label={`FIRE progress ${privacyMask ? 'hidden' : `${clamped.toFixed(1)}%`}`}
      >
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.08}
          strokeWidth={strokeWidth}
        />
        {clamped > 0 ? (
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference.toFixed(2)}
            strokeDashoffset={dashOffset.toFixed(2)}
            strokeLinecap="round"
            className="transition-all duration-500 ease-out"
          />
        ) : null}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3 pointer-events-none">
        <span className="text-xl font-bold tracking-tight tabular-nums text-ink-light dark:text-ink-dark">
          {privacyMask
            ? '••%'
            : `${(Number.isFinite(progressPct) ? Math.min(999, Math.max(0, progressPct)) : 0).toFixed(1)}%`}
        </span>
        {label ? (
          <span className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark leading-tight mt-0.5">
            {label}
          </span>
        ) : null}
        {sublabel ? (
          <span className="text-[10px] text-ink-muted-light/80 dark:text-ink-muted-dark/80 tabular-nums mt-0.5">
            {sublabel}
          </span>
        ) : null}
      </div>
    </div>
  );
};
