import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  NetWorthTimelinePoint,
  RunwayProjectionPoint,
} from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';

export type NetWorthTimeframe = '6M' | '1Y' | 'ALL';

export interface ScrubbedPoint {
  yearMonth: string;
  netWorth: number;
  momChange: number | null;
  momChangePct: number | null;
  isProjection: boolean;
}

export interface NetWorthScrubChartProps {
  timeline: readonly NetWorthTimelinePoint[];
  projection?: readonly RunwayProjectionPoint[];
  timeframe?: NetWorthTimeframe;
  onTimeframeChange?: (tf: NetWorthTimeframe) => void;
  showRunway?: boolean;
  onToggleRunway?: (show: boolean) => void;
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  onHoverPoint?: (point: ScrubbedPoint | null) => void;
  className?: string;
}

const DEFAULT_CHART_WIDTH = 640;
const PAD_X = 16;
const PAD_TOP = 24;
const PAD_BOTTOM = 28;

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

export const NetWorthScrubChart: React.FC<NetWorthScrubChartProps> = ({
  timeline,
  projection = [],
  timeframe: controlledTimeframe,
  onTimeframeChange,
  showRunway: controlledShowRunway,
  onToggleRunway,
  currency = '€',
  privacyMask = false,
  height = 210,
  onHoverPoint,
  className = '',
}) => {
  const rawId = useId();
  const gradId = `valoraNwGrad-${rawId.replace(/:/g, '')}`;
  const [internalTf, setInternalTf] = useState<NetWorthTimeframe>('1Y');
  const [internalRunway, setInternalRunway] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(DEFAULT_CHART_WIDTH);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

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
  }, []);

  const timeframe = controlledTimeframe ?? internalTf;
  const showRunway = controlledShowRunway ?? internalRunway;

  const setTimeframe = (tf: NetWorthTimeframe) => {
    setInternalTf(tf);
    onTimeframeChange?.(tf);
  };

  const toggleRunway = () => {
    const next = !showRunway;
    setInternalRunway(next);
    onToggleRunway?.(next);
  };

  const visibleHistory = useMemo(() => {
    if (timeline.length === 0) return [];
    if (timeframe === '6M') return timeline.slice(-6);
    if (timeframe === '1Y') return timeline.slice(-12);
    return timeline;
  }, [timeline, timeframe]);

  const combinedPoints = useMemo<ScrubbedPoint[]>(() => {
    const hist: ScrubbedPoint[] = visibleHistory.map((p) => ({
      yearMonth: p.yearMonth,
      netWorth: p.totalNetWorth,
      momChange: p.momChange,
      momChangePct: p.momChangePct,
      isProjection: false,
    }));

    if (showRunway && projection.length > 0 && hist.length > 0) {
      const proj: ScrubbedPoint[] = projection.map((p) => ({
        yearMonth: p.yearMonth,
        netWorth: p.projectedNetWorth,
        momChange: null,
        momChangePct: null,
        isProjection: true,
      }));
      return [...hist, ...proj];
    }

    return hist;
  }, [visibleHistory, showRunway, projection]);

  const { minVal, maxVal, coords, historyCount } = useMemo(() => {
    const hCount = visibleHistory.length;
    if (combinedPoints.length === 0) {
      return { minVal: 0, maxVal: 1, coords: [], historyCount: 0 };
    }
    let min = Infinity;
    let max = -Infinity;
    for (const pt of combinedPoints) {
      if (pt.netWorth < min) min = pt.netWorth;
      if (pt.netWorth > max) max = pt.netWorth;
    }
    if (min === max) {
      min = min - 100;
      max = max + 100;
    } else {
      const pad = (max - min) * 0.1;
      min -= pad;
      max += pad;
    }

    const innerW = chartWidth - PAD_X * 2;
    const innerH = height - PAD_TOP - PAD_BOTTOM;
    const denom = Math.max(1, combinedPoints.length - 1);

    const mapped = combinedPoints.map((pt, i) => {
      const x =
        combinedPoints.length === 1
          ? PAD_X + innerW / 2
          : PAD_X + (i / denom) * innerW;
      const y =
        PAD_TOP + (1 - (pt.netWorth - min) / (max - min)) * innerH;
      return { x, y, pt };
    });

    return { minVal: min, maxVal: max, coords: mapped, historyCount: hCount };
  }, [combinedPoints, visibleHistory.length, height, chartWidth]);

  const historyCoords = coords.slice(0, historyCount);
  const projectionCoords =
    showRunway && historyCount > 0 && coords.length > historyCount
      ? coords.slice(historyCount - 1)
      : [];

  const buildLinePath = (pts: typeof coords) =>
    pts.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');

  const historyPath = buildLinePath(historyCoords);
  const projectionPath = buildLinePath(projectionCoords);

  const areaPath =
    historyCoords.length > 1
      ? `${historyPath} L ${historyCoords[historyCoords.length - 1].x.toFixed(1)} ${(height - PAD_BOTTOM).toFixed(1)} L ${historyCoords[0].x.toFixed(1)} ${(height - PAD_BOTTOM).toFixed(1)} Z`
      : '';

  const handlePointer = (clientX: number, clientY: number) => {
    if (!svgRef.current || coords.length === 0) return;
    const relX = clientToSvgX(
      svgRef.current,
      clientX,
      clientY,
      chartWidth,
      height,
    );

    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const d = Math.abs(coords[i].x - relX);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    setActiveIndex(bestIdx);
    onHoverPoint?.(coords[bestIdx].pt);
  };

  const clearPointer = () => {
    setActiveIndex(null);
    onHoverPoint?.(null);
  };

  const activeCoord =
    activeIndex !== null && coords[activeIndex] ? coords[activeIndex] : null;
  const displayPoint =
    activeCoord?.pt ??
    (historyCoords.length > 0
      ? historyCoords[historyCoords.length - 1].pt
      : null);

  return (
    <div className={['w-full select-none', className].filter(Boolean).join(' ')}>
      {/* Scrub Header + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-h-[24px]">
          {displayPoint ? (
            <>
              <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                {displayPoint.yearMonth}
              </span>
              <TabularAmount
                amount={displayPoint.netWorth}
                currency={currency}
                privacyMask={privacyMask}
                className="text-sm font-semibold text-ink-light dark:text-ink-dark"
              />
              {displayPoint.isProjection ? (
                <span className="rounded-full bg-lavender/15 text-[#3D6582] dark:text-[#98BDD8] px-2 py-0.5 text-[11px] font-medium">
                  1Y Runway
                </span>
              ) : displayPoint.momChange !== null ? (
                <span
                  className={[
                    'text-xs font-medium tabular-nums',
                    displayPoint.momChange >= 0
                      ? 'text-sage-mint dark:text-[#4EB889]'
                      : 'text-coral',
                  ].join(' ')}
                >
                  {displayPoint.momChange >= 0 ? '+' : '-'}
                  {privacyMask ? (
                    `${currency}••••`
                  ) : (
                    <>
                      {currency}
                      {Math.abs(displayPoint.momChange).toLocaleString('en-US', {
                        maximumFractionDigits: 0,
                      })}
                      {displayPoint.momChangePct !== null
                        ? ` (${displayPoint.momChangePct >= 0 ? '+' : ''}${displayPoint.momChangePct.toFixed(1)}%)`
                        : ''}
                    </>
                  )}
                </span>
              ) : null}
            </>
          ) : (
            <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              No snapshot data yet
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {(['6M', '1Y', 'ALL'] as const).map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={[
                  'rounded-full px-2.5 py-1 text-xs font-medium transition-all duration-150 cursor-pointer',
                  active
                    ? 'bg-surface-elevated-light dark:bg-surface-elevated-dark text-ink-light dark:text-ink-dark font-semibold shadow-2xs'
                    : 'text-ink-muted-light dark:text-ink-muted-dark hover:bg-surface-muted-light/70 dark:hover:bg-surface-muted-dark/70',
                ].join(' ')}
              >
                {tf === 'ALL' ? 'All' : tf}
              </button>
            );
          })}
          {projection.length > 0 ? (
            <button
              type="button"
              onClick={toggleRunway}
              aria-pressed={showRunway}
              className={[
                'rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                showRunway
                  ? 'bg-lavender/18 text-[#3D6582] dark:text-[#98BDD8] font-semibold'
                  : 'bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
              ].join(' ')}
            >
              +1Y Runway
            </button>
          ) : null}
        </div>
      </div>

      {/* SVG Canvas */}
      <div ref={containerRef} className="relative w-full">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${chartWidth} ${height}`}
          className="w-full overflow-visible touch-none cursor-crosshair"
          style={{ height }}
          onPointerDown={(e) => handlePointer(e.clientX, e.clientY)}
          onPointerMove={(e) => handlePointer(e.clientX, e.clientY)}
          onPointerUp={clearPointer}
          onPointerCancel={clearPointer}
          onPointerLeave={clearPointer}
          role="img"
          aria-label="Net worth chart"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34B37E" stopOpacity="0.24" />
              <stop offset="65%" stopColor="#34B37E" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#34B37E" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Subtle horizontal baseline */}
          <line
            x1={PAD_X}
            y1={height - PAD_BOTTOM}
            x2={chartWidth - PAD_X}
            y2={height - PAD_BOTTOM}
            stroke="currentColor"
            strokeOpacity={0.06}
            strokeWidth={1}
          />

          {/* Area fill */}
          {areaPath ? (
            <path d={areaPath} fill={`url(#${gradId})`} />
          ) : null}

          {/* Historical line */}
          {historyPath ? (
            <path
              d={historyPath}
              fill="none"
              stroke="#34B37E"
              strokeWidth={2.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {/* +1Y Runway dashed projection */}
          {projectionPath ? (
            <path
              d={projectionPath}
              fill="none"
              stroke="#6089A8"
              strokeWidth={2.25}
              strokeDasharray="6 5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {/* Single-point centered dot */}
          {coords.length === 1 && !activeCoord ? (
            <circle
              cx={coords[0].x}
              cy={coords[0].y}
              r={4.5}
              fill={coords[0].pt.isProjection ? '#6089A8' : '#34B37E'}
              className="stroke-surface-light dark:stroke-surface-dark"
              strokeWidth={2}
              data-testid="single-point-dot"
            />
          ) : null}

          {/* Active scrub crosshair & dot */}
          {activeCoord ? (
            <g>
              <line
                x1={activeCoord.x}
                y1={PAD_TOP - 4}
                x2={activeCoord.x}
                y2={height - PAD_BOTTOM}
                stroke="currentColor"
                strokeOpacity={0.2}
                strokeDasharray="3 3"
                strokeWidth={1.2}
              />
              <circle
                cx={activeCoord.x}
                cy={activeCoord.y}
                r={5.5}
                fill={activeCoord.pt.isProjection ? '#6089A8' : '#34B37E'}
                className="stroke-surface-light dark:stroke-surface-dark"
                strokeWidth={2}
              />
            </g>
          ) : null}

          {/* Min / Max subtle axis hints */}
          {coords.length === 1 ? (
            <>
              <text
                x={coords[0].x}
                y={height - 6}
                fontSize={10}
                textAnchor="middle"
                fill="currentColor"
                fillOpacity={0.42}
              >
                {coords[0].pt.yearMonth}
              </text>
              <text
                x={chartWidth - PAD_X}
                y={13}
                fontSize={10}
                textAnchor="end"
                fill="currentColor"
                fillOpacity={0.36}
              >
                {privacyMask
                  ? `${currency}••••`
                  : `${currency}${Math.round(coords[0].pt.netWorth).toLocaleString('en-US')}`}
              </text>
            </>
          ) : coords.length > 1 ? (
            <>
              <text
                x={PAD_X}
                y={height - 6}
                fontSize={10}
                fill="currentColor"
                fillOpacity={0.42}
              >
                {coords[0].pt.yearMonth}
              </text>
              <text
                x={chartWidth - PAD_X}
                y={height - 6}
                fontSize={10}
                textAnchor="end"
                fill="currentColor"
                fillOpacity={0.42}
              >
                {coords[coords.length - 1].pt.yearMonth}
              </text>
              <text
                x={chartWidth - PAD_X}
                y={13}
                fontSize={10}
                textAnchor="end"
                fill="currentColor"
                fillOpacity={0.36}
              >
                {privacyMask
                  ? `${currency}•••• / ${currency}••••`
                  : `${currency}${Math.round(maxVal).toLocaleString('en-US')} / ${currency}${Math.round(minVal).toLocaleString('en-US')}`}
              </text>
            </>
          ) : null}
        </svg>
      </div>
    </div>
  );
};
