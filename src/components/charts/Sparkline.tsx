import React, { useMemo } from 'react';

export interface SparklineProps {
  values: readonly number[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
  className?: string;
  ariaLabel?: string;
}

export const Sparkline: React.FC<SparklineProps> = ({
  values,
  width = 88,
  height = 28,
  color = '#2D7A59',
  fill = true,
  className = '',
  ariaLabel = 'Trend sparkline',
}) => {
  const { linePath, areaPath, lastPoint } = useMemo(() => {
    if (values.length === 0) {
      return { linePath: '', areaPath: '', lastPoint: null };
    }

    const padX = 2;
    const padY = 3;
    const innerW = Math.max(1, width - padX * 2);
    const innerH = Math.max(1, height - padY * 2);

    let min = Infinity;
    let max = -Infinity;
    const safeValues = values.map((v) => (Number.isFinite(v) ? v : 0));
    for (const v of safeValues) {
      if (v < min) min = v;
      if (v > max) max = v;
    }

    const range = max - min;
    const points = safeValues.map((v, idx) => {
      const x =
        safeValues.length === 1
          ? padX + innerW / 2
          : padX + (idx / (safeValues.length - 1)) * innerW;
      const norm = range > 0 ? (v - min) / range : 0.5;
      const y = padY + innerH - norm * innerH;
      return { x, y };
    });

    const line = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');

    const first = points[0];
    const last = points[points.length - 1];
    const area =
      points.length > 1
        ? `${line} L ${last.x.toFixed(1)} ${(height - padY).toFixed(1)} L ${first.x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
        : '';

    return { linePath: line, areaPath: area, lastPoint: last };
  }, [values, width, height]);

  if (values.length === 0) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className={['shrink-0 opacity-40', className].filter(Boolean).join(' ')}
        aria-label={ariaLabel}
        role="img"
      >
        <line
          x1={2}
          y1={height / 2}
          x2={width - 2}
          y2={height / 2}
          stroke={color}
          strokeWidth={1.5}
          strokeDasharray="2 3"
        />
      </svg>
    );
  }

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={['shrink-0 overflow-visible', className].filter(Boolean).join(' ')}
      aria-label={ariaLabel}
      role="img"
    >
      {fill && areaPath ? (
        <path d={areaPath} fill={color} fillOpacity={0.14} />
      ) : null}
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {lastPoint ? (
        <circle cx={lastPoint.x} cy={lastPoint.y} r={2.25} fill={color} />
      ) : null}
    </svg>
  );
};
