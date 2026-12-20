import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { NetWorthTimelinePoint } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

export interface StackedWealthPoint {
  yearMonth: string;
  cash: number;
  portfolios: number;
  realEstateAndVehicles: number;
  ventures: number;
  liabilities: number; // positive magnitude, plotted below zero
  netWorth: number;
}

export interface StackedNetWorthChartProps {
  timeline: readonly NetWorthTimelinePoint[];
  wealthSeries?: readonly StackedWealthPoint[];
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const DEFAULT_CHART_W = 640;
const PAD_TOP = 18;
const PAD_BOTTOM = 28;

function formatCompactPeriodLabel(yearMonth: string): string {
  return /^\d{4}-\d{2}$/.test(yearMonth) ? yearMonth.slice(2) : yearMonth;
}

function topRoundedRectPath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h);
  if (r <= 0) return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
  return [
    `M ${x} ${y + h}`,
    `V ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    `H ${x + w - r}`,
    `Q ${x + w} ${y} ${x + w} ${y + r}`,
    `V ${y + h}`,
    'Z',
  ].join(' ');
}

function bottomRoundedRectPath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h);
  if (r <= 0) return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
  return [
    `M ${x} ${y}`,
    `H ${x + w}`,
    `V ${y + h - r}`,
    `Q ${x + w} ${y + h} ${x + w - r} ${y + h}`,
    `H ${x + r}`,
    `Q ${x} ${y + h} ${x} ${y + h - r}`,
    'Z',
  ].join(' ');
}

const SERIES_META = [
  { key: 'cash', label: 'Cash', color: '#6089A8' },
  { key: 'portfolios', label: 'Portfolios', color: '#2D7A59' },
  { key: 'realEstateAndVehicles', label: 'Real Estate & Vehicles', color: '#3B966E' },
  { key: 'ventures', label: 'Ventures', color: '#E6A23C' },
  { key: 'liabilities', label: 'Liabilities', color: '#E57373' },
] as const;

export const StackedNetWorthChart: React.FC<StackedNetWorthChartProps> = ({
  timeline,
  wealthSeries,
  currency = '€',
  privacyMask = false,
  height = 264,
  className = '',
}) => {
  const [range, setRange] = useState<'12M' | '24M' | 'All'>('12M');
  const [chartWidth, setChartWidth] = useState(DEFAULT_CHART_W);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const normalizedSeries: StackedWealthPoint[] = useMemo(() => {
    const base: StackedWealthPoint[] = wealthSeries
      ? [...wealthSeries]
      : timeline.map((p) => ({
          yearMonth: p.yearMonth,
          cash: Math.max(0, p.totalLiquidity),
          portfolios: Math.max(0, p.totalStocks),
          realEstateAndVehicles: Math.max(0, p.totalOtherAssets),
          ventures: 0,
          liabilities: Math.max(0, p.totalLiabilities),
          netWorth: p.totalNetWorth,
        }));
    if (range === '12M') return base.slice(-12);
    if (range === '24M') return base.slice(-24);
    return base;
  }, [timeline, wealthSeries, range]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w >= 200) setChartWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [normalizedSeries.length > 0]);

  const isCompact = chartWidth < 460;
  const effectiveHeight = isCompact ? Math.max(height, 276) : height;
  const padX = isCompact ? 8 : 20;

  const geometry = useMemo(() => {
    if (normalizedSeries.length === 0) {
      return {
        zeroY: effectiveHeight - PAD_BOTTOM,
        slotW: 40,
        barW: 16,
        nwPath: '',
        cols: [] as Array<{
          centerX: number;
          nwY: number;
          posRects: Array<{ label: string; color: string; y: number; h: number }>;
          liabRect: { y: number; h: number } | null;
        }>,
      };
    }

    let maxPos = 0;
    let maxNeg = 0;
    for (const p of normalizedSeries) {
      const totalPos = p.cash + p.portfolios + p.realEstateAndVehicles + p.ventures;
      maxPos = Math.max(maxPos, totalPos, p.netWorth);
      maxNeg = Math.max(maxNeg, p.liabilities, p.netWorth < 0 ? Math.abs(p.netWorth) : 0);
    }
    if (maxPos === 0 && maxNeg === 0) maxPos = 100;

    const minVal = -maxNeg;
    const maxVal = maxPos * 1.08;
    const span = Math.max(1, maxVal - minVal);
    const innerW = chartWidth - padX * 2;
    const innerH = effectiveHeight - PAD_TOP - PAD_BOTTOM;
    const toY = (v: number) => PAD_TOP + ((maxVal - v) / span) * innerH;
    const zeroY = toY(0);

    const slotW = innerW / normalizedSeries.length;
    const barW = Math.min(28, Math.max(5, slotW * (isCompact ? 0.66 : 0.56)));

    const cols = normalizedSeries.map((p, i) => {
      const centerX = padX + i * slotW + slotW / 2;
      let cursor = zeroY;
      const posRects: Array<{ label: string; color: string; y: number; h: number }> = [];

      const layers = [
        { label: 'Cash', color: '#6089A8', val: p.cash },
        { label: 'Portfolios', color: '#2D7A59', val: p.portfolios },
        { label: 'Real Estate & Vehicles', color: '#3B966E', val: p.realEstateAndVehicles },
        { label: 'Ventures', color: '#E6A23C', val: p.ventures },
      ];

      for (const layer of layers) {
        if (layer.val <= 0) continue;
        const h = Math.max(1, zeroY - toY(layer.val));
        cursor -= h;
        posRects.push({ label: layer.label, color: layer.color, y: cursor, h });
      }

      const liabH = p.liabilities > 0 ? Math.max(1, toY(-p.liabilities) - zeroY) : 0;
      const liabRect = liabH > 0 ? { y: zeroY, h: liabH } : null;

      return {
        centerX,
        nwY: toY(p.netWorth),
        posRects,
        liabRect,
      };
    });

    const nwPath = cols
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.centerX.toFixed(1)} ${c.nwY.toFixed(1)}`)
      .join(' ');

    return { zeroY, slotW, barW, nwPath, cols };
  }, [normalizedSeries, chartWidth, effectiveHeight, padX, isCompact]);

  const pointXs = useMemo(() => geometry.cols.map((c) => c.centerX), [geometry.cols]);
  const { svgRef, activeIndex: hoverIdx, setActiveIndex: setHoverIdx, svgHandlers } =
    useSvgChartScrub({
      pointXs,
      viewBoxWidth: chartWidth,
      viewBoxHeight: effectiveHeight,
      resetKey: `${range}:${normalizedSeries.length}:${chartWidth}`,
    });

  const activePoint =
    hoverIdx !== null && normalizedSeries[hoverIdx]
      ? normalizedSeries[hoverIdx]
      : normalizedSeries.length > 0
        ? normalizedSeries[normalizedSeries.length - 1]
        : null;

  const maxLabels = isCompact ? 5 : 12;
  const labelStep =
    normalizedSeries.length <= maxLabels
      ? 1
      : Math.ceil(normalizedSeries.length / maxLabels);

  if (normalizedSeries.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
        No monthly snapshot history available yet.
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={['w-full select-none space-y-3', className].filter(Boolean).join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
          {SERIES_META.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-ink-light dark:bg-ink-dark inline-block" />
            Net Worth
          </span>
        </div>

        <div className="inline-flex rounded-full p-0.5 bg-surface-muted-light dark:bg-canvas-dark/80 border border-black/[0.04] dark:border-white/[0.04]">
          {(['12M', '24M', 'All'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setRange(r);
                setHoverIdx(null);
              }}
              className={[
                'px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer',
                range === r
                  ? 'bg-surface-light dark:bg-surface-muted-dark text-ink-light dark:text-white shadow-2xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                  : 'text-ink-muted-light dark:text-ink-muted-dark',
              ].join(' ')}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {activePoint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 px-3.5 py-2 text-xs">
          <span className="font-semibold tabular-nums">{activePoint.yearMonth}</span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Net Worth:{' '}
              {privacyMask ? (
                <span className="tabular-nums font-semibold text-ink-light dark:text-ink-dark">
                  {currency}••••
                </span>
              ) : (
                <TabularAmount
                  amount={activePoint.netWorth}
                  currency={currency}
                  decimals={0}
                  className="font-semibold text-ink-light dark:text-ink-dark"
                />
              )}
            </span>
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Assets:{' '}
              {privacyMask ? (
                <span className="tabular-nums font-medium">{currency}••••</span>
              ) : (
                <TabularAmount
                  amount={
                    activePoint.cash +
                    activePoint.portfolios +
                    activePoint.realEstateAndVehicles +
                    activePoint.ventures
                  }
                  currency={currency}
                  decimals={0}
                  className="font-medium text-sage-mint dark:text-[#4EB889]"
                />
              )}
            </span>
            {activePoint.liabilities > 0 && (
              <span className="text-ink-muted-light dark:text-ink-muted-dark">
                Liabilities:{' '}
                {privacyMask ? (
                  <span className="tabular-nums font-medium">{currency}••••</span>
                ) : (
                  <TabularAmount
                    amount={-activePoint.liabilities}
                    currency={currency}
                    decimals={0}
                    className="font-medium text-coral"
                  />
                )}
              </span>
            )}
          </div>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${chartWidth} ${effectiveHeight}`}
        className="w-full h-auto overflow-visible touch-pan-y cursor-crosshair"
        role="img"
        aria-label="Stacked net worth composition chart"
        {...svgHandlers}
      >
        <line
          x1={padX}
          y1={geometry.zeroY}
          x2={chartWidth - padX}
          y2={geometry.zeroY}
          stroke="currentColor"
          strokeOpacity="0.18"
        />

        {geometry.cols.map((col, i) => {
          const isActive = hoverIdx === i;
          const barX = col.centerX - geometry.barW / 2;
          const showLabel =
            i === normalizedSeries.length - 1 ||
            (i % labelStep === 0 &&
              (labelStep === 1 ||
                normalizedSeries.length - 1 - i > labelStep / 2));
          return (
            <g
              key={normalizedSeries[i].yearMonth}
              opacity={hoverIdx === null || isActive ? 1 : 0.45}
              onMouseEnter={() => setHoverIdx(i)}
              onClick={() => setHoverIdx(hoverIdx === i ? null : i)}
              className="cursor-pointer"
            >
              {col.posRects.map((rect, rIdx) => {
                const isTopSegment = rIdx === col.posRects.length - 1;
                return isTopSegment ? (
                  <path
                    key={`${rect.label}-${rIdx}`}
                    d={topRoundedRectPath(barX, rect.y, geometry.barW, rect.h, 4)}
                    fill={rect.color}
                  />
                ) : (
                  <rect
                    key={`${rect.label}-${rIdx}`}
                    x={barX}
                    y={rect.y}
                    width={geometry.barW}
                    height={rect.h}
                    fill={rect.color}
                  />
                );
              })}
              {col.liabRect && (
                <path
                  d={bottomRoundedRectPath(
                    barX,
                    col.liabRect.y,
                    geometry.barW,
                    col.liabRect.h,
                    4,
                  )}
                  fill="#E57373"
                />
              )}
              {showLabel && (
                <text
                  x={col.centerX}
                  y={effectiveHeight - 8}
                  textAnchor="middle"
                  className="fill-ink-muted-light dark:fill-ink-muted-dark text-[10px] sm:text-[11px] tabular-nums"
                >
                  {isCompact
                    ? formatCompactPeriodLabel(normalizedSeries[i].yearMonth)
                    : normalizedSeries[i].yearMonth}
                </text>
              )}
              <rect
                x={col.centerX - geometry.slotW / 2}
                y={0}
                width={geometry.slotW}
                height={effectiveHeight}
                fill="transparent"
              />
            </g>
          );
        })}

        {geometry.nwPath && (
          <path
            d={geometry.nwPath}
            fill="none"
            className="stroke-ink-light dark:stroke-ink-dark"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
        )}

        {hoverIdx !== null && geometry.cols[hoverIdx] && (
          <circle
            cx={geometry.cols[hoverIdx].centerX}
            cy={geometry.cols[hoverIdx].nwY}
            r="4.5"
            className="fill-ink-light dark:fill-ink-dark stroke-surface-light dark:stroke-surface-dark"
            strokeWidth="2"
            pointerEvents="none"
          />
        )}
      </svg>
    </div>
  );
};
