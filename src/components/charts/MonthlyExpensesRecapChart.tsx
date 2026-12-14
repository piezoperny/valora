import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatYearMonthLabel } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

export interface MonthlyExpenseSeriesMeta {
  /** Normalized unique key (e.g. lowercase category or subcategory name). */
  key: string;
  /** Human-readable display label. */
  label: string;
  /** Hex color for stacked bar segments and legend swatch. */
  color: string;
  /** Total spend across the visible window (used for default sort order). */
  total: number;
}

export interface MonthlyExpenseRecapPoint {
  yearMonth: string; // 'YYYY-MM'
  /** Series key -> positive expense magnitude for this month. */
  segments: Record<string, number>;
  /** Visible total for this month (excluding hidden series). */
  total: number;
  /** 3-month running average of visible total. */
  avg3: number;
  /** 12-month running average of visible total. */
  avg12: number;
  /** Month-over-month % change vs prior calendar month, or null. */
  momPct: number | null;
}

export type ExpenseTrendOverlayMode = 'off' | 'avg3' | 'avg12';

export interface MonthlyExpensesRecapChartProps {
  points: readonly MonthlyExpenseRecapPoint[];
  series: readonly MonthlyExpenseSeriesMeta[];
  hiddenSeriesKeys: ReadonlySet<string>;
  onToggleSeries: (seriesKey: string) => void;
  onResetHidden?: () => void;
  overlayMode?: ExpenseTrendOverlayMode;
  onChangeOverlayMode?: (mode: ExpenseTrendOverlayMode) => void;
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const DEFAULT_CHART_WIDTH = 680;
const PAD_LEFT = 48;
const PAD_RIGHT = 14;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;

function topRoundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): string {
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

/**
 * Computes clean, human-friendly Y-axis tick values (e.g. 0, 1000, 2000, 4000)
 * and the rounded ceiling `niceMax` so gridlines stay tidy like a spreadsheet chart.
 */
export function computeNiceYTicks(rawMax: number, targetSteps = 4): {
  ticks: number[];
  niceMax: number;
} {
  if (!Number.isFinite(rawMax) || rawMax <= 0) {
    return { ticks: [0, 100], niceMax: 100 };
  }

  const roughStep = rawMax / Math.max(1, targetSteps);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const fraction = roughStep / magnitude;

  let niceFraction: number;
  if (fraction <= 1) niceFraction = 1;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 2.5) niceFraction = 2.5;
  else if (fraction <= 5) niceFraction = 5;
  else niceFraction = 10;

  const step = niceFraction * magnitude;
  const niceMax = Math.ceil(rawMax / step) * step;

  const ticks: number[] = [];
  const count = Math.round(niceMax / step);
  for (let i = 0; i <= count; i++) {
    ticks.push(Number((i * step).toPrecision(12)));
  }
  return { ticks, niceMax };
}

function formatCompactTick(val: number, currency: string): string {
  if (val === 0) return `${currency}0`;
  const abs = Math.abs(val);
  if (abs >= 1_000_000) {
    const n = val / 1_000_000;
    return `${currency}${Number.isInteger(n) ? n : n.toFixed(1)}M`;
  }
  if (abs >= 10_000) {
    const n = val / 1_000;
    return `${currency}${Number.isInteger(n) ? n : n.toFixed(1)}k`;
  }
  return `${currency}${Math.round(val).toLocaleString('en-US')}`;
}

export const MonthlyExpensesRecapChart: React.FC<MonthlyExpensesRecapChartProps> = ({
  points,
  series,
  hiddenSeriesKeys,
  onToggleSeries,
  onResetHidden,
  overlayMode: controlledOverlay,
  onChangeOverlayMode,
  currency = '€',
  privacyMask = false,
  height = 290,
  className = '',
}) => {
  const [chartWidth, setChartWidth] = useState<number>(DEFAULT_CHART_WIDTH);
  const [internalOverlay, setInternalOverlay] = useState<ExpenseTrendOverlayMode>('off');
  const [hoveredSeriesKey, setHoveredSeriesKey] = useState<string | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const overlayMode = controlledOverlay ?? internalOverlay;
  const setOverlayMode = (next: ExpenseTrendOverlayMode) => {
    setInternalOverlay(next);
    onChangeOverlayMode?.(next);
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w >= 220) setChartWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [points.length > 0]);

  // Reset pinned index when dataset shape changes
  const resetKey = `${points.length}:${points[0]?.yearMonth ?? ''}:${points[points.length - 1]?.yearMonth ?? ''}`;
  useEffect(() => {
    setPinnedIdx(null);
  }, [resetKey]);

  const visibleSeries = useMemo(
    () => series.filter((s) => !hiddenSeriesKeys.has(s.key)),
    [series, hiddenSeriesKeys],
  );

  const seriesByKey = useMemo(() => {
    const map = new Map<string, MonthlyExpenseSeriesMeta>();
    for (const s of series) map.set(s.key, s);
    return map;
  }, [series]);

  const geometry = useMemo(() => {
    const innerW = Math.max(80, chartWidth - PAD_LEFT - PAD_RIGHT);
    const innerH = Math.max(60, height - PAD_TOP - PAD_BOTTOM);
    const baselineY = PAD_TOP + innerH;

    if (points.length === 0) {
      return {
        innerW,
        innerH,
        baselineY,
        slotW: 40,
        barW: 16,
        yTicks: [] as Array<{ value: number; y: number }>,
        cols: [] as Array<{
          yearMonth: string;
          centerX: number;
          overlayY: number | null;
          rects: Array<{
            key: string;
            label: string;
            color: string;
            amount: number;
            y: number;
            h: number;
          }>;
        }>,
        overlayPath: '',
      };
    }

    let rawMax = 0;
    for (const pt of points) {
      if (pt.total > rawMax) rawMax = pt.total;
      if (overlayMode === 'avg3' && pt.avg3 > rawMax) rawMax = pt.avg3;
      if (overlayMode === 'avg12' && pt.avg12 > rawMax) rawMax = pt.avg12;
    }

    const { ticks, niceMax } = computeNiceYTicks(rawMax, 4);
    const toY = (v: number) => baselineY - (Math.max(0, v) / niceMax) * innerH;

    const yTicks = ticks.map((value) => ({
      value,
      y: toY(value),
    }));

    const slotW = innerW / points.length;
    const barW = Math.min(34, Math.max(3.5, slotW * 0.64));

    const cols = points.map((pt, i) => {
      const centerX = PAD_LEFT + i * slotW + slotW / 2;
      let cursorY = baselineY;
      const rects: Array<{
        key: string;
        label: string;
        color: string;
        amount: number;
        y: number;
        h: number;
      }> = [];

      // Stack largest series at the bottom (series is sorted descending by total)
      for (const s of visibleSeries) {
        const val = pt.segments[s.key] ?? 0;
        if (val <= 0) continue;
        const h = Math.max(1, (val / niceMax) * innerH);
        cursorY -= h;
        rects.push({
          key: s.key,
          label: s.label,
          color: s.color,
          amount: val,
          y: cursorY,
          h,
        });
      }

      // Clamp stacked top if rounding of 1px min-heights pushed above PAD_TOP
      if (rects.length > 0 && cursorY < PAD_TOP) {
        const overflow = PAD_TOP - cursorY;
        const totalRectH = baselineY - cursorY;
        const scale = totalRectH > 0 ? (totalRectH - overflow) / totalRectH : 1;
        let nextY = baselineY;
        for (const r of rects) {
          r.h = Math.max(0.75, r.h * scale);
          nextY -= r.h;
          r.y = nextY;
        }
      }

      const overlayVal =
        overlayMode === 'avg3'
          ? pt.avg3
          : overlayMode === 'avg12'
            ? pt.avg12
            : null;

      return {
        yearMonth: pt.yearMonth,
        centerX,
        overlayY: overlayVal !== null ? toY(overlayVal) : null,
        rects,
      };
    });

    const overlayPath =
      overlayMode !== 'off'
        ? cols
            .filter((c) => c.overlayY !== null)
            .map(
              (c, idx) =>
                `${idx === 0 ? 'M' : 'L'} ${c.centerX.toFixed(1)} ${(c.overlayY as number).toFixed(1)}`,
            )
            .join(' ')
        : '';

    return {
      innerW,
      innerH,
      baselineY,
      slotW,
      barW,
      yTicks,
      cols,
      overlayPath,
    };
  }, [points, visibleSeries, overlayMode, height, chartWidth]);

  const pointXs = useMemo(() => geometry.cols.map((c) => c.centerX), [geometry.cols]);
  const {
    svgRef,
    activeIndex: scrubIdx,
    setActiveIndex: setScrubIdx,
    svgHandlers,
  } = useSvgChartScrub({
    pointXs,
    viewBoxWidth: chartWidth,
    viewBoxHeight: height,
    resetKey,
  });

  const activeIdx =
    scrubIdx !== null
      ? scrubIdx
      : pinnedIdx !== null && pinnedIdx < points.length
        ? pinnedIdx
        : points.length > 0
          ? points.length - 1
          : null;

  const activePoint = activeIdx !== null ? points[activeIdx] ?? null : null;

  const activeBreakdown = useMemo(() => {
    if (!activePoint) return [];
    const items: Array<{
      key: string;
      label: string;
      color: string;
      amount: number;
      pct: number;
    }> = [];
    for (const s of visibleSeries) {
      const amount = activePoint.segments[s.key] ?? 0;
      if (amount <= 0) continue;
      items.push({
        key: s.key,
        label: s.label,
        color: s.color,
        amount,
        pct: activePoint.total > 0 ? (amount / activePoint.total) * 100 : 0,
      });
    }
    items.sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
    return items;
  }, [activePoint, visibleSeries]);

  // Compute label thinning step based on actual available width so YY-MM labels never overlap
  const labelStep = useMemo(() => {
    if (points.length <= 1) return 1;
    const minLabelPx = 42;
    const maxLabels = Math.max(2, Math.floor(geometry.innerW / minLabelPx));
    return Math.max(1, Math.ceil(points.length / maxLabels));
  }, [points.length, geometry.innerW]);

  if (points.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
        No expense history available for this selection.
      </div>
    );
  }

  const hiddenCount = series.reduce(
    (acc, s) => acc + (hiddenSeriesKeys.has(s.key) ? 1 : 0),
    0,
  );
  const isInteracting = scrubIdx !== null || pinnedIdx !== null;

  return (
    <div
      className={['w-full select-none space-y-3', className].filter(Boolean).join(' ')}
      data-testid="monthly-expenses-recap-chart"
    >
      {/* Top Bar: Interactive Category Legend + Trendline Overlay Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div
          className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0"
          role="group"
          aria-label="Expense category visibility toggles"
        >
          {series.map((s) => {
            const isHidden = hiddenSeriesKeys.has(s.key);
            const isHighlighted = hoveredSeriesKey === s.key;
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={!isHidden}
                data-testid={`recap-legend-${s.key}`}
                onClick={() => onToggleSeries(s.key)}
                onMouseEnter={() => {
                  if (!isHidden) setHoveredSeriesKey(s.key);
                }}
                onMouseLeave={() => setHoveredSeriesKey(null)}
                className={[
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer border',
                  isHidden
                    ? 'border-black/[0.05] dark:border-white/[0.06] bg-transparent text-ink-muted-light/55 dark:text-ink-muted-dark/50 line-through'
                    : isHighlighted
                      ? 'border-ink-light/30 dark:border-ink-dark/40 bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-ink-dark shadow-2xs'
                      : 'border-black/[0.06] dark:border-white/[0.08] bg-surface-muted-light/55 dark:bg-surface-muted-dark/55 text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark',
                ].join(' ')}
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0 transition-opacity"
                  style={{
                    backgroundColor: s.color,
                    opacity: isHidden ? 0.25 : 1,
                  }}
                />
                <span className="truncate max-w-[130px]">{s.label}</span>
              </button>
            );
          })}
          {hiddenCount > 0 && onResetHidden && (
            <button
              type="button"
              onClick={onResetHidden}
              data-testid="recap-legend-reset"
              className="rounded-full px-2.5 py-1 text-[11px] font-medium text-coral hover:bg-coral/10 transition-colors cursor-pointer"
            >
              Reset ({hiddenCount} hidden)
            </button>
          )}
        </div>

        {/* Optional Moving Average Overlay Toggle */}
        <div
          className="inline-flex items-center rounded-full p-0.5 bg-surface-muted-light dark:bg-canvas-dark/80 border border-black/[0.05] dark:border-white/[0.06] shrink-0"
          role="group"
          aria-label="Trendline overlay"
        >
          {(
            [
              { value: 'off', label: 'Bars' },
              { value: 'avg3', label: '3M Avg' },
              { value: 'avg12', label: '12M Avg' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              data-testid={`recap-overlay-${opt.value}`}
              onClick={() => setOverlayMode(opt.value)}
              className={[
                'px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap',
                overlayMode === opt.value
                  ? 'bg-surface-light dark:bg-surface-muted-dark text-ink-light dark:text-white shadow-2xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                  : 'text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
              ].join(' ')}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Inline Active Month Readout Strip */}
      {activePoint && (
        <div
          className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 px-3.5 py-2.5 space-y-2 text-xs"
          data-testid="recap-active-readout"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
              <span className="font-semibold text-ink-light dark:text-ink-dark">
                {formatYearMonthLabel(activePoint.yearMonth)}
              </span>
              {privacyMask ? (
                <span className="font-semibold text-ink-light dark:text-ink-dark">
                  {currency}••••
                </span>
              ) : (
                <TabularAmount
                  amount={activePoint.total}
                  currency={currency}
                  decimals={0}
                  className="font-semibold text-ink-light dark:text-ink-dark"
                />
              )}
              {activePoint.momPct !== null && (
                <span
                  className={[
                    'text-[11px] font-medium',
                    activePoint.momPct <= 0
                      ? 'text-sage-mint dark:text-pine-text'
                      : 'text-coral',
                  ].join(' ')}
                >
                  {privacyMask
                    ? '••% MoM'
                    : `${activePoint.momPct >= 0 ? '+' : ''}${activePoint.momPct.toFixed(1)}% MoM`}
                </span>
              )}
              {overlayMode !== 'off' && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[#3D6582] dark:text-[#98BDD8]">
                  <span className="w-3 h-0.5 bg-[#6089A8] rounded-full inline-block" />
                  <span>{overlayMode === 'avg3' ? '3M Avg' : '12M Avg'}</span>
                  {privacyMask ? (
                    <span className="font-medium">{currency}••••</span>
                  ) : (
                    <TabularAmount
                      amount={overlayMode === 'avg3' ? activePoint.avg3 : activePoint.avg12}
                      currency={currency}
                      decimals={0}
                      className="font-medium"
                    />
                  )}
                </span>
              )}
            </div>

            {pinnedIdx !== null && (
              <button
                type="button"
                onClick={() => setPinnedIdx(null)}
                className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark cursor-pointer"
              >
                Pinned · Clear
              </button>
            )}
          </div>

          {/* Active Month Sorted Category Breakdown Pills */}
          {activeBreakdown.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeBreakdown.map((item) => {
                const isEmphasized = hoveredSeriesKey === item.key;
                const isDimmed = hoveredSeriesKey !== null && !isEmphasized;
                return (
                  <span
                    key={item.key}
                    onMouseEnter={() => setHoveredSeriesKey(item.key)}
                    onMouseLeave={() => setHoveredSeriesKey(null)}
                    className={[
                      'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] tabular-nums bg-surface-light/85 dark:bg-surface-dark/80 border border-black/[0.05] dark:border-white/[0.06] transition-opacity',
                      isDimmed ? 'opacity-40' : 'opacity-100',
                    ].join(' ')}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="text-ink-muted-light dark:text-ink-muted-dark">
                      {item.label}
                    </span>
                    <span className="font-semibold text-ink-light dark:text-ink-dark">
                      {privacyMask ? (
                        `${currency}••••`
                      ) : (
                        <TabularAmount
                          amount={item.amount}
                          currency={currency}
                          decimals={0}
                        />
                      )}
                    </span>
                    <span className="text-[10px] text-ink-muted-light/80 dark:text-ink-muted-dark/80">
                      {privacyMask ? '••%' : `${item.pct.toFixed(0)}%`}
                    </span>
                  </span>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              {visibleSeries.length === 0
                ? 'All categories hidden — click a legend item or Reset to show data.'
                : 'No expenses recorded in this month.'}
            </p>
          )}
        </div>
      )}

      {/* Stacked Vertical Bar Chart SVG */}
      <div ref={containerRef} className="w-full">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${chartWidth} ${height}`}
          className="w-full overflow-visible touch-pan-y cursor-crosshair"
          style={{ height }}
          role="img"
          aria-label="Monthly expenses recap stacked bar chart"
          {...svgHandlers}
        >
          {/* Horizontal Gridlines & Y-Axis Labels */}
          {geometry.yTicks.map((tick, idx) => {
            const isZero = tick.value === 0;
            const isTop = idx === geometry.yTicks.length - 1;
            return (
              <g key={`ytick-${tick.value}`}>
                <line
                  x1={PAD_LEFT}
                  y1={tick.y}
                  x2={chartWidth - PAD_RIGHT}
                  y2={tick.y}
                  stroke="currentColor"
                  strokeOpacity={isZero ? 0.18 : 0.08}
                  strokeWidth={1}
                />
                {(!privacyMask || isTop || isZero) && (
                  <text
                    x={PAD_LEFT - 8}
                    y={tick.y + 3.5}
                    textAnchor="end"
                    fontSize={9.5}
                    fill="currentColor"
                    fillOpacity={0.48}
                    className="tabular-nums"
                  >
                    {privacyMask
                      ? isZero
                        ? `${currency}0`
                        : `${currency}•••`
                      : formatCompactTick(tick.value, currency)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Stacked Month Columns */}
          {geometry.cols.map((col, i) => {
            const isActiveCol = activeIdx === i;
            const barX = col.centerX - geometry.barW / 2;
            const isLast = i === geometry.cols.length - 1;
            const showLabel =
              isLast ||
              (i % labelStep === 0 &&
                (labelStep === 1 || geometry.cols.length - 1 - i >= Math.ceil(labelStep * 0.6)));
            const colOpacity =
              isInteracting && !isActiveCol ? 0.45 : 1;

            return (
              <g
                key={col.yearMonth}
                data-testid={`recap-bar-${col.yearMonth}`}
                onMouseEnter={() => setScrubIdx(i)}
                onClick={() => setPinnedIdx((prev) => (prev === i ? null : i))}
                className="cursor-pointer"
              >
                {/* Hover / Active Column Hit Area + Subtle Highlight */}
                <rect
                  x={col.centerX - geometry.slotW / 2}
                  y={PAD_TOP}
                  width={geometry.slotW}
                  height={geometry.innerH}
                  rx={4}
                  fill="currentColor"
                  fillOpacity={isInteracting && isActiveCol ? 0.045 : 0}
                />

                {/* Stacked Category Segments */}
                <g opacity={colOpacity}>
                  {col.rects.map((rect, rIdx) => {
                    const isTopSegment = rIdx === col.rects.length - 1;
                    const segOpacity =
                      hoveredSeriesKey !== null && hoveredSeriesKey !== rect.key
                        ? 0.22
                        : 1;
                    const radius = Math.min(3, geometry.barW / 2);

                    return isTopSegment ? (
                      <path
                        key={rect.key}
                        data-testid={`recap-seg-${col.yearMonth}-${rect.key}`}
                        d={topRoundedRectPath(barX, rect.y, geometry.barW, rect.h, radius)}
                        fill={rect.color}
                        fillOpacity={segOpacity}
                        onMouseEnter={() => {
                          setScrubIdx(i);
                          setHoveredSeriesKey(rect.key);
                        }}
                        onMouseLeave={() => setHoveredSeriesKey(null)}
                      />
                    ) : (
                      <rect
                        key={rect.key}
                        data-testid={`recap-seg-${col.yearMonth}-${rect.key}`}
                        x={barX}
                        y={rect.y}
                        width={geometry.barW}
                        height={rect.h}
                        fill={rect.color}
                        fillOpacity={segOpacity}
                        onMouseEnter={() => {
                          setScrubIdx(i);
                          setHoveredSeriesKey(rect.key);
                        }}
                        onMouseLeave={() => setHoveredSeriesKey(null)}
                      />
                    );
                  })}
                </g>

                {/* X-Axis Month Label (YY-MM) */}
                {showLabel && (
                  <text
                    x={col.centerX}
                    y={height - 8}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill="currentColor"
                    fillOpacity={isActiveCol && isInteracting ? 0.92 : 0.52}
                    fontWeight={isActiveCol && isInteracting ? 600 : 400}
                    className="tabular-nums"
                  >
                    {col.yearMonth.slice(2)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Optional 3M / 12M Moving Average Line Overlay */}
          {geometry.overlayPath && (
            <g pointerEvents="none" data-testid="recap-overlay-line">
              <path
                d={geometry.overlayPath}
                fill="none"
                className="stroke-surface-light dark:stroke-surface-dark"
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={0.85}
              />
              <path
                d={geometry.overlayPath}
                fill="none"
                stroke="#6089A8"
                strokeWidth={2.25}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {activeIdx !== null &&
                geometry.cols[activeIdx] &&
                geometry.cols[activeIdx].overlayY !== null && (
                  <circle
                    cx={geometry.cols[activeIdx].centerX}
                    cy={geometry.cols[activeIdx].overlayY as number}
                    r={4}
                    fill="#6089A8"
                    className="stroke-surface-light dark:stroke-surface-dark"
                    strokeWidth={2}
                  />
                )}
            </g>
          )}
        </svg>
      </div>

      {/* Subtle hint when hovering a single category across all months */}
      {hoveredSeriesKey && seriesByKey.has(hoveredSeriesKey) && (
        <div className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark flex items-center justify-between px-1">
          <span>
            Highlighting <strong className="font-semibold">{seriesByKey.get(hoveredSeriesKey)!.label}</strong> across visible months
          </span>
          <span className="tabular-nums">
            Window total:{' '}
            {privacyMask ? (
              `${currency}••••`
            ) : (
              <TabularAmount
                amount={seriesByKey.get(hoveredSeriesKey)!.total}
                currency={currency}
                decimals={0}
                className="font-semibold text-ink-light dark:text-ink-dark"
              />
            )}
          </span>
        </div>
      )}
    </div>
  );
};
