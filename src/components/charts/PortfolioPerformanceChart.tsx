import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  PortfolioPerformancePoint,
  PortfolioPerformanceRange,
} from '../../domain/portfolio';
import { Card } from '../ui/Card';
import { PillBadge } from '../ui/PillBadge';
import { SegmentedControl } from '../ui/SegmentedControl';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

export type PortfolioChartMode = 'value' | 'return';

export interface PortfolioPerformanceChartProps {
  series: readonly PortfolioPerformancePoint[];
  range: PortfolioPerformanceRange;
  onRangeChange: (range: PortfolioPerformanceRange) => void;
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const DEFAULT_CHART_WIDTH = 680;
const PAD_X = 20;
const PAD_LEFT_RETURN = 44;
const PAD_TOP = 24;
const PAD_BOTTOM = 30;
const NICE_PCT_STEPS = [2, 5, 10, 20, 25, 50, 100, 200] as const;

export function computeNicePctTicks(
  rawMin: number,
  rawMax: number,
): { yMin: number; yMax: number; ticks: number[] } {
  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) {
    return { yMin: -2, yMax: 2, ticks: [-2, 0, 2] };
  }
  const lo = Math.min(rawMin, rawMax);
  const hi = Math.max(rawMin, rawMax);
  const min0 = Math.min(lo, 0);
  const max0 = Math.max(hi, 0);
  if (min0 === max0) {
    return { yMin: -2, yMax: 2, ticks: [-2, 0, 2] };
  }

  const rawSpan = max0 - min0;
  const pad = rawSpan * 0.08;
  // Keep 0% pinned as an outer bound when the series is all-positive or all-negative
  const min = lo >= 0 ? 0 : min0 - pad;
  const max = hi <= 0 ? 0 : max0 + pad;
  const paddedSpan = max - min;

  let step: number =
    NICE_PCT_STEPS.find((s) => Math.ceil(paddedSpan / s) <= 6) ?? 0;
  if (step === 0) {
    step = Math.max(50, Math.ceil(paddedSpan / 5 / 50) * 50);
  }

  const startIdx = Math.floor(min / step);
  const endIdx = Math.ceil(max / step);
  const yMin = startIdx * step;
  const yMax = endIdx * step;
  const ticks: number[] = [];
  for (let k = startIdx; k <= endIdx; k++) {
    ticks.push(k * step);
  }
  return { yMin, yMax, ticks };
}

function clientToSvgX(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  vbWidth: number,
  vbHeight: number,
): number {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (ctm && typeof svg.createSVGPoint === 'function') {
    try {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const local = pt.matrixTransform(ctm.inverse());
      if (Number.isFinite(local.x)) return local.x;
    } catch {
      // fall back to manual xMidYMid meet math
    }
  }
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return 0;
  const scale = Math.min(rect.width / vbWidth, rect.height / vbHeight);
  const renderedW = vbWidth * scale;
  const offsetX = (rect.width - renderedW) / 2;
  return (clientX - rect.left - offsetX) / scale;
}

const RANGES: readonly { value: PortfolioPerformanceRange; label: string }[] = [
  { value: '3M', label: '3M' },
  { value: '6M', label: '6M' },
  { value: 'YTD', label: 'YTD' },
  { value: '1Y', label: '1Y' },
  { value: 'ALL', label: 'All' },
];

function formatPeriodLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const monthNames = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const idx = Number(m) - 1;
  return `${monthNames[idx] ?? m} ${y}`;
}

export const PortfolioPerformanceChart: React.FC<
  PortfolioPerformanceChartProps
> = ({
  series,
  range,
  onRangeChange,
  currency = '€',
  privacyMask = false,
  height = 220,
  className = '',
}) => {
  const [mode, setMode] = useState<PortfolioChartMode>('value');
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(DEFAULT_CHART_WIDTH);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const uid = useId().replace(/:/g, '');
  const valuePineGradId = `portfolioValuePineGrad-${uid}`;
  const pineGradId = `portfolioPineGrad-${uid}`;
  const coralGradId = `portfolioCoralGrad-${uid}`;
  const aboveClipId = `portfolioAboveZeroClip-${uid}`;
  const belowClipId = `portfolioBelowZeroClip-${uid}`;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w >= 240) setChartWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [series.length > 0]);

  const firstPoint = series[0] ?? null;
  const lastPoint = series[series.length - 1] ?? null;
  const displayPoint =
    activeIndex !== null && series[activeIndex]
      ? series[activeIndex]
      : lastPoint;

  const periodGain = useMemo(() => {
    if (!firstPoint || !displayPoint) return 0;
    return displayPoint.unrealizedGain - firstPoint.unrealizedGain;
  }, [firstPoint, displayPoint]);

  const periodGainPct = useMemo(() => {
    if (!firstPoint || !displayPoint) return 0;
    if (firstPoint.marketValue > 0) {
      return (periodGain / firstPoint.marketValue) * 100;
    }
    if (displayPoint.netInvested > 0) {
      return (periodGain / displayPoint.netInvested) * 100;
    }
    return 0;
  }, [firstPoint, displayPoint, periodGain]);

  const unrealizedGainPct = useMemo(() => {
    if (!displayPoint || displayPoint.netInvested <= 0) return 0;
    return (displayPoint.unrealizedGain / displayPoint.netInvested) * 100;
  }, [displayPoint]);

  const chartGeometry = useMemo(() => {
    if (series.length === 0) return null;
    const padLeft = mode === 'return' ? PAD_LEFT_RETURN : PAD_X;
    const padRight = PAD_X;
    const plotW = Math.max(1, chartWidth - padLeft - padRight);
    const plotH = Math.max(1, height - PAD_TOP - PAD_BOTTOM);

    let minVal = 0;
    let maxVal = 0;
    let rawTicks: number[] = [];

    if (mode === 'value') {
      const values = series.flatMap((p) => [
        Number.isFinite(p.marketValue) ? p.marketValue : 0,
        Number.isFinite(p.netInvested) ? p.netInvested : 0,
      ]);
      minVal = Math.min(...values);
      maxVal = Math.max(...values);
      if (minVal === maxVal) {
        minVal -= 1;
        maxVal += 1;
      }
      const pad = (maxVal - minVal) * 0.08;
      minVal -= pad;
      maxVal += pad;
      rawTicks = [minVal, (minVal + maxVal) / 2, maxVal];
    } else {
      const rawValues = series.map((p) =>
        Number.isFinite(p.twrPct) ? p.twrPct : 0,
      );
      const nice = computeNicePctTicks(
        Math.min(...rawValues),
        Math.max(...rawValues),
      );
      minVal = nice.yMin;
      maxVal = nice.yMax;
      rawTicks = nice.ticks;
    }

    const toX = (i: number) =>
      series.length === 1
        ? padLeft + plotW / 2
        : padLeft + (i / (series.length - 1)) * plotW;

    const toY = (v: number) =>
      PAD_TOP + plotH - ((v - minVal) / (maxVal - minVal)) * plotH;

    const yTicks = rawTicks.map((value) => ({
      value,
      y: toY(value),
    }));

    const mainPts = series.map((p, i) => {
      const val =
        mode === 'value'
          ? Number.isFinite(p.marketValue)
            ? p.marketValue
            : 0
          : Number.isFinite(p.twrPct)
            ? p.twrPct
            : 0;
      return {
        x: toX(i),
        y: toY(val),
        point: p,
      };
    });

    const mainPath = mainPts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');

    const baselineY = mode === 'value' ? PAD_TOP + plotH : toY(0);
    const areaPath =
      mainPts.length > 0
        ? `${mainPath} L ${mainPts[mainPts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${mainPts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : '';

    let investedStepPath = '';
    if (mode === 'value' && series.length > 0) {
      const parts: string[] = [];
      series.forEach((p, i) => {
        const x = toX(i);
        const netInvested = Number.isFinite(p.netInvested) ? p.netInvested : 0;
        const y = toY(netInvested);
        if (i === 0) {
          parts.push(`M ${x.toFixed(1)} ${y.toFixed(1)}`);
        } else {
          const prevNetInvested = Number.isFinite(series[i - 1].netInvested)
            ? series[i - 1].netInvested
            : 0;
          const prevY = toY(prevNetInvested);
          parts.push(`L ${x.toFixed(1)} ${prevY.toFixed(1)}`);
          parts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
        }
      });
      investedStepPath = parts.join(' ');
    }

    return {
      padLeft,
      padRight,
      yTicks,
      mainPts,
      mainPath,
      areaPath,
      investedStepPath,
      zeroY: toY(0),
      baselineY,
    };
  }, [series, mode, height, chartWidth]);

  const pointXs = useMemo(
    () => (chartGeometry ? chartGeometry.mainPts.map((p) => p.x) : []),
    [chartGeometry],
  );

  const { svgRef, svgHandlers } = useSvgChartScrub({
    pointXs,
    viewBoxWidth: chartWidth,
    viewBoxHeight: height,
    resetKey: `${mode}:${range}:${series.length}`,
    onChangeIndex: setActiveIndex,
  });

  const activePt =
    activeIndex !== null && chartGeometry?.mainPts[activeIndex]
      ? chartGeometry.mainPts[activeIndex]
      : null;

  return (
    <Card padding="lg" className={className}>
      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
        <SegmentedControl
          value={mode}
          onChange={setMode}
          size="sm"
          options={[
            { value: 'value', label: 'Value' },
            { value: 'return', label: 'Return %' },
          ]}
        />

        <div
          className="inline-flex items-center gap-0.5 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark/80 p-1"
          role="group"
          aria-label="Performance range"
        >
          {RANGES.map((r) => {
            const active = range === r.value;
            return (
              <button
                key={r.value}
                type="button"
                onClick={() => onRangeChange(r.value)}
                className={[
                  'px-2.5 py-1 rounded-full text-xs transition-all duration-200 ease-spring cursor-pointer',
                  active
                    ? 'bg-surface-light dark:bg-surface-elevated-dark text-ink-light dark:text-ink-dark font-semibold shadow-2xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                    : 'font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
                ].join(' ')}
              >
                {r.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Summary Block */}
      <div className="mb-4">
        {mode === 'return' ? (
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span
              data-testid="return-kpi-value"
              className={[
                'text-3xl sm:text-[36px] leading-[1.1] font-bold kpi-figure',
                (displayPoint?.twrPct ?? 0) >= 0
                  ? 'text-pine-text'
                  : 'text-[#E57373]',
              ].join(' ')}
            >
              {privacyMask
                ? '••••'
                : `${(displayPoint?.twrPct ?? 0) >= 0 ? '+' : ''}${(displayPoint?.twrPct ?? 0).toFixed(2)}%`}
            </span>
            <PillBadge
              variant={(displayPoint?.twrPct ?? 0) >= 0 ? 'mint' : 'coral'}
              size="sm"
            >
              Time-weighted return
            </PillBadge>
            {displayPoint && (
              <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                {formatPeriodLabel(displayPoint.period)}
              </span>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-baseline gap-2.5">
            <TabularAmount
              amount={displayPoint?.marketValue ?? 0}
              currency={currency}
              privacyMask={privacyMask}
              className="text-3xl sm:text-[36px] leading-[1.1] font-bold kpi-figure text-ink-light dark:text-ink-dark"
            />
            {displayPoint && (
              <PillBadge
                variant={periodGain >= 0 ? 'mint' : 'coral'}
                size="sm"
              >
                {privacyMask ? (
                  '••••'
                ) : (
                  <span className="tabular-nums">
                    {periodGain >= 0 ? '+' : '-'}
                    {currency}
                    {Math.abs(periodGain).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    ({periodGainPct >= 0 ? '+' : ''}
                    {periodGainPct.toFixed(2)}%)
                  </span>
                )}
              </PillBadge>
            )}
            {activePt && (
              <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                {formatPeriodLabel(activePt.point.period)}
              </span>
            )}
          </div>
        )}

        {/* Secondary Metrics Row */}
        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink-muted-light dark:text-ink-muted-dark">
          {mode === 'return' && (
            <div className="flex items-center gap-1.5">
              <span>Market value</span>
              <TabularAmount
                amount={displayPoint?.marketValue ?? 0}
                currency={currency}
                privacyMask={privacyMask}
                className="font-semibold text-ink-light dark:text-ink-dark"
              />
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <span>Net invested</span>
            <TabularAmount
              amount={displayPoint?.netInvested ?? 0}
              currency={currency}
              privacyMask={privacyMask}
              className="font-semibold text-ink-light dark:text-ink-dark"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span>Unrealized gain</span>
            <TabularAmount
              amount={displayPoint?.unrealizedGain ?? 0}
              currency={currency}
              showSign
              colorize
              privacyMask={privacyMask}
              className="font-semibold"
            />
            {!privacyMask && displayPoint && (
              <span
                className={[
                  'tabular-nums font-medium',
                  unrealizedGainPct >= 0
                    ? 'text-pine-text'
                    : 'text-[#C84B31] dark:text-[#E56B52]',
                ].join(' ')}
              >
                ({unrealizedGainPct >= 0 ? '+' : ''}
                {unrealizedGainPct.toFixed(2)}%)
              </span>
            )}
          </div>

          {mode === 'value' && (
            <div className="flex items-center gap-1.5">
              <span>Time-weighted return</span>
              <span
                className={[
                  'tabular-nums font-semibold',
                  (displayPoint?.twrPct ?? 0) >= 0
                    ? 'text-pine-text'
                    : 'text-[#C84B31] dark:text-[#E56B52]',
                ].join(' ')}
              >
                {privacyMask
                  ? '••••'
                  : `${(displayPoint?.twrPct ?? 0) >= 0 ? '+' : ''}${(displayPoint?.twrPct ?? 0).toFixed(2)}%`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Scrubbable SVG Chart */}
      {series.length === 0 || !chartGeometry ? (
        <div
          className="flex items-center justify-center rounded-2xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/50 text-xs text-ink-muted-light dark:text-ink-muted-dark"
          style={{ height }}
        >
          No portfolio snapshot history in this range yet.
        </div>
      ) : (
        <div ref={containerRef} className="w-full pt-1">
          {(() => {
            const clampedZeroY = Math.max(0, Math.min(height, chartGeometry.zeroY));
            const singlePt =
              series.length === 1 && chartGeometry.mainPts.length === 1
                ? chartGeometry.mainPts[0]
                : null;
            const scrubColor =
              activePt && mode === 'return' && activePt.point.twrPct < 0
                ? '#E57373'
                : '#34B37E';

            return (
              <svg
                ref={svgRef}
                viewBox={`0 0 ${chartWidth} ${height}`}
                className="w-full overflow-visible touch-none select-none cursor-crosshair"
                style={{ height }}
                {...svgHandlers}
                onPointerUp={(e) => {
                  svgHandlers.onPointerUp(e);
                  setActiveIndex(null);
                }}
                role="img"
                aria-label={
                  mode === 'value'
                    ? 'Portfolio market value vs net invested chart'
                    : 'Portfolio time-weighted return percentage chart'
                }
              >
                <defs>
                  <linearGradient
                    id={valuePineGradId}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="#34B37E" stopOpacity="0.24" />
                    <stop offset="65%" stopColor="#34B37E" stopOpacity="0.05" />
                    <stop offset="100%" stopColor="#34B37E" stopOpacity="0" />
                  </linearGradient>

                  <linearGradient
                    id={pineGradId}
                    gradientUnits="userSpaceOnUse"
                    x1="0"
                    y1={PAD_TOP}
                    x2="0"
                    y2={Math.max(PAD_TOP + 1, clampedZeroY)}
                  >
                    <stop offset="0%" stopColor="#34B37E" stopOpacity="0.24" />
                    <stop offset="100%" stopColor="#34B37E" stopOpacity="0.01" />
                  </linearGradient>

                  <linearGradient
                    id={coralGradId}
                    gradientUnits="userSpaceOnUse"
                    x1="0"
                    y1={Math.min(height - PAD_BOTTOM - 1, clampedZeroY)}
                    x2="0"
                    y2={height - PAD_BOTTOM}
                  >
                    <stop offset="0%" stopColor="#E57373" stopOpacity="0.01" />
                    <stop offset="100%" stopColor="#E57373" stopOpacity="0.22" />
                  </linearGradient>

                  <clipPath id={aboveClipId}>
                    <rect
                      x={0}
                      y={0}
                      width={chartWidth}
                      height={clampedZeroY}
                    />
                  </clipPath>

                  <clipPath id={belowClipId}>
                    <rect
                      x={0}
                      y={clampedZeroY}
                      width={chartWidth}
                      height={Math.max(0, height - clampedZeroY)}
                    />
                  </clipPath>
                </defs>

                {mode === 'value' &&
                  chartGeometry.yTicks.map((t, idx) => {
                    const abs = Math.abs(t.value);
                    const sign = t.value < 0 ? '-' : '';
                    const compact =
                      abs >= 1_000_000
                        ? `${sign}${currency}${(abs / 1_000_000).toFixed(1)}M`
                        : abs >= 1_000
                          ? `${sign}${currency}${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}k`
                          : `${sign}${currency}${Math.round(abs)}`;
                    const isEdge = idx === 0 || idx === chartGeometry.yTicks.length - 1;
                    return (
                      <g key={`val-grid-${idx}`} className="pointer-events-none">
                        <line
                          x1={chartGeometry.padLeft}
                          y1={t.y}
                          x2={chartWidth - chartGeometry.padRight}
                          y2={t.y}
                          stroke="currentColor"
                          strokeWidth={1}
                          className="text-black/[0.045] dark:text-white/[0.055]"
                        />
                        {isEdge && (
                          <text
                            x={chartWidth - chartGeometry.padRight}
                            y={t.y - 4}
                            textAnchor="end"
                            fontSize={9.5}
                            fill="currentColor"
                            fillOpacity={0.38}
                            className="tabular-nums"
                          >
                            {privacyMask ? `${currency}••••` : compact}
                          </text>
                        )}
                      </g>
                    );
                  })}

                {mode === 'return' &&
                  chartGeometry.yTicks.map((t) => (
                    <g key={t.value}>
                      <line
                        x1={chartGeometry.padLeft}
                        y1={t.y}
                        x2={chartWidth - chartGeometry.padRight}
                        y2={t.y}
                        stroke="currentColor"
                        strokeWidth={1}
                        {...(t.value === 0
                          ? { strokeOpacity: 0.22 }
                          : {
                              className:
                                'text-black/[0.05] dark:text-white/[0.06]',
                            })}
                      />
                      <text
                        x={chartGeometry.padLeft - 6}
                        y={t.y}
                        textAnchor="end"
                        dominantBaseline="middle"
                        fontSize={10}
                        fill="currentColor"
                        fillOpacity={0.44}
                        className="tabular-nums"
                      >
                        {privacyMask ? '••%' : `${t.value}%`}
                      </text>
                    </g>
                  ))}

                {mode === 'value' && chartGeometry.areaPath && (
                  <path
                    d={chartGeometry.areaPath}
                    fill={`url(#${valuePineGradId})`}
                  />
                )}

                {mode === 'value' && chartGeometry.investedStepPath && (
                  <path
                    d={chartGeometry.investedStepPath}
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.32"
                    strokeDasharray="4 4"
                    strokeWidth="1.5"
                  />
                )}

                {mode === 'value' ? (
                  <path
                    d={chartGeometry.mainPath}
                    fill="none"
                    stroke="#34B37E"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <>
                    <g
                      clipPath={`url(#${belowClipId})`}
                      data-testid="return-below-zero-group"
                    >
                      {chartGeometry.areaPath && (
                        <path
                          d={chartGeometry.areaPath}
                          fill={`url(#${coralGradId})`}
                        />
                      )}
                      <path
                        d={chartGeometry.mainPath}
                        fill="none"
                        stroke="#E57373"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                    <g
                      clipPath={`url(#${aboveClipId})`}
                      data-testid="return-above-zero-group"
                    >
                      {chartGeometry.areaPath && (
                        <path
                          d={chartGeometry.areaPath}
                          fill={`url(#${pineGradId})`}
                        />
                      )}
                      <path
                        d={chartGeometry.mainPath}
                        fill="none"
                        stroke="#2D7A59"
                        className="dark:stroke-pine-bright"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  </>
                )}

                {singlePt && !activePt && (
                  <circle
                    cx={singlePt.x}
                    cy={singlePt.y}
                    r="4.5"
                    fill={
                      mode === 'return' && singlePt.point.twrPct < 0
                        ? '#E57373'
                        : '#34B37E'
                    }
                    className="stroke-surface-light dark:stroke-surface-dark"
                    strokeWidth="2"
                    data-testid="single-point-dot"
                  />
                )}

                {activePt && (
                  <>
                    <line
                      x1={activePt.x}
                      y1={PAD_TOP}
                      x2={activePt.x}
                      y2={height - PAD_BOTTOM}
                      stroke={scrubColor}
                      strokeOpacity="0.3"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                    <circle
                      cx={activePt.x}
                      cy={activePt.y}
                      r="5"
                      fill={scrubColor}
                      className="stroke-surface-light dark:stroke-surface-dark"
                      strokeWidth="2"
                    />
                  </>
                )}

                {/* X-axis start/end labels */}
                <text
                  x={chartGeometry.padLeft}
                  y={height - 6}
                  fontSize="10"
                  fill="currentColor"
                  opacity="0.45"
                  className="tabular-nums"
                >
                  {formatPeriodLabel(series[0].period)}
                </text>
                {series.length > 1 && (
                  <text
                    x={chartWidth - chartGeometry.padRight}
                    y={height - 6}
                    textAnchor="end"
                    fontSize="10"
                    fill="currentColor"
                    opacity="0.45"
                    className="tabular-nums"
                  >
                    {formatPeriodLabel(series[series.length - 1].period)}
                  </text>
                )}
              </svg>
            );
          })()}

          {mode === 'return' ? (
            <p className="mt-1.5 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              Cumulative time-weighted return (Modified Dietz), rebased to 0% at range start.
            </p>
          ) : (
            <div className="mt-1.5 flex items-center gap-4 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#34B37E]" />
                Market value
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3 border-t border-dashed border-current opacity-55" />
                Net invested
              </span>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
