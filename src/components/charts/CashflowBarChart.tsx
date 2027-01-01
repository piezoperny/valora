import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { NetWorthTimelinePoint } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

export interface CashflowBarChartProps {
  timeline: readonly NetWorthTimelinePoint[];
  maxMonths?: number;
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const DEFAULT_CHART_WIDTH = 640;
const PAD_X = 20;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;

export const CashflowBarChart: React.FC<CashflowBarChartProps> = ({
  timeline,
  maxMonths = 12,
  currency = '€',
  privacyMask = false,
  height = 220,
  className = '',
}) => {
  const [chartWidth, setChartWidth] = useState<number>(DEFAULT_CHART_WIDTH);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const visible = useMemo(
    () => timeline.slice(-Math.max(1, maxMonths)),
    [timeline, maxMonths],
  );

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
  }, [visible.length > 0]);

  const { maxVal, bars, trendPath, slotW } = useMemo(() => {
    if (visible.length === 0) {
      return { maxVal: 1, bars: [], trendPath: '', slotW: 40 };
    }

    let max = 0;
    for (const p of visible) {
      const inc = Number.isFinite(p.income) ? Math.max(0, p.income) : 0;
      const exp = Number.isFinite(p.expenses) ? Math.max(0, p.expenses) : 0;
      const avg =
        p.movingAvg12m !== null && Number.isFinite(p.movingAvg12m)
          ? Math.max(0, p.movingAvg12m)
          : null;
      if (inc > max) max = inc;
      if (exp > max) max = exp;
      if (avg !== null && avg > max) max = avg;
    }
    if (max <= 0) max = 100;

    const innerW = chartWidth - PAD_X * 2;
    const innerH = height - PAD_TOP - PAD_BOTTOM;
    const slot = innerW / visible.length;
    const barW = Math.min(18, Math.max(4, slot * 0.32));
    const gap = Math.max(2, barW * 0.25);

    const mappedBars = visible.map((p, i) => {
      const inc = Number.isFinite(p.income) ? Math.max(0, p.income) : 0;
      const exp = Number.isFinite(p.expenses) ? Math.max(0, p.expenses) : 0;
      const avg =
        p.movingAvg12m !== null && Number.isFinite(p.movingAvg12m)
          ? Math.max(0, p.movingAvg12m)
          : null;
      const centerX = PAD_X + i * slot + slot / 2;
      const incomeH = (inc / max) * innerH;
      const expenseH = (exp / max) * innerH;
      const avgY =
        avg !== null ? PAD_TOP + innerH - (avg / max) * innerH : null;

      return {
        point: p,
        centerX,
        incomeX: centerX - barW - gap / 2,
        expenseX: centerX + gap / 2,
        barW,
        incomeY: PAD_TOP + innerH - incomeH,
        incomeH,
        expenseY: PAD_TOP + innerH - expenseH,
        expenseH,
        avgY,
      };
    });

    const avgPoints = mappedBars.filter((b) => b.avgY !== null);
    const path = avgPoints
      .map(
        (b, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${b.centerX.toFixed(1)} ${(b.avgY as number).toFixed(1)}`,
      )
      .join(' ');

    return { maxVal: max, bars: mappedBars, trendPath: path, slotW: slot };
  }, [visible, height, chartWidth]);

  const pointXs = useMemo(() => bars.map((b) => b.centerX), [bars]);
  const {
    svgRef,
    activeIndex: hoveredIdx,
    setActiveIndex: setHoveredIdx,
    svgHandlers,
  } = useSvgChartScrub({
    pointXs,
    viewBoxWidth: chartWidth,
    viewBoxHeight: height,
    resetKey: `${visible.length}:${maxMonths}`,
  });

  const activePoint =
    hoveredIdx !== null && bars[hoveredIdx]
      ? bars[hoveredIdx].point
      : visible.length > 0
        ? visible[visible.length - 1]
        : null;

  return (
    <div className={['w-full select-none', className].filter(Boolean).join(' ')}>
      {/* Legend + Active Month Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sage-mint" />
            <span>Income</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-coral" />
            <span>Expenses</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 bg-lavender rounded-full" />
            <span>12M Avg</span>
          </span>
        </div>

        {activePoint ? (
          <div className="flex items-center gap-2.5 tabular-nums">
            <span className="font-medium text-ink-muted-light dark:text-ink-muted-dark">
              {activePoint.yearMonth}
            </span>
            {privacyMask ? (
              <>
                <span className="text-sage-mint dark:text-[#4EB889] font-semibold">
                  {currency}••••
                </span>
                <span className="text-coral font-semibold">
                  {currency}••••
                </span>
              </>
            ) : (
              <>
                <TabularAmount
                  amount={activePoint.income}
                  currency={currency}
                  decimals={0}
                  className="text-sage-mint dark:text-[#4EB889] font-semibold"
                />
                <TabularAmount
                  amount={activePoint.expenses}
                  currency={currency}
                  decimals={0}
                  className="text-coral font-semibold"
                />
              </>
            )}
            {activePoint.movingAvg12m !== null ? (
              <span className="text-[#3D6582] dark:text-[#98BDD8]">
                Avg{' '}
                {privacyMask
                  ? `${currency}••••`
                  : `${currency}${Math.round(activePoint.movingAvg12m).toLocaleString('en-US')}`}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* SVG */}
      <div ref={containerRef} className="w-full">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${chartWidth} ${height}`}
          className="w-full overflow-visible touch-pan-y cursor-crosshair"
          style={{ height }}
          role="img"
          aria-label="Monthly cashflow bar chart"
          {...svgHandlers}
        >
          {/* Baseline */}
          <line
            x1={PAD_X}
            y1={height - PAD_BOTTOM}
            x2={chartWidth - PAD_X}
            y2={height - PAD_BOTTOM}
            stroke="currentColor"
            strokeOpacity={0.1}
            strokeWidth={1}
          />

          {/* Bars */}
          {bars.map((b, i) => {
            const isActive = hoveredIdx === i;
            return (
              <g
                key={b.point.yearMonth}
                onMouseEnter={() => setHoveredIdx(i)}
                onClick={() => setHoveredIdx(hoveredIdx === i ? null : i)}
                className="cursor-pointer"
              >
                <rect
                  x={b.centerX - slotW / 2}
                  y={PAD_TOP}
                  width={slotW}
                  height={height - PAD_TOP - PAD_BOTTOM}
                  rx={6}
                  fill="currentColor"
                  fillOpacity={isActive ? 0.04 : 0}
                />
                <rect
                  x={b.incomeX}
                  y={b.incomeY}
                  width={b.barW}
                  height={Math.max(1, b.incomeH)}
                  rx={4}
                  fill="#2D7A59"
                  fillOpacity={hoveredIdx !== null && !isActive ? 0.55 : 0.9}
                />
                <rect
                  x={b.expenseX}
                  y={b.expenseY}
                  width={b.barW}
                  height={Math.max(1, b.expenseH)}
                  rx={4}
                  fill="#E57373"
                  fillOpacity={hoveredIdx !== null && !isActive ? 0.55 : 0.9}
                />
                {(() => {
                  const labelStep =
                    slotW < 34 ? 3 : slotW < 48 || visible.length > 12 ? 2 : 1;
                  const showLabel =
                    labelStep === 1 ||
                    i % labelStep === 0 ||
                    (i === visible.length - 1 && (visible.length - 1) % labelStep >= labelStep - 1);
                  if (!showLabel) return null;
                  return (
                    <text
                      x={b.centerX}
                      y={height - 8}
                      textAnchor="middle"
                      fontSize={9.5}
                      fill="currentColor"
                      fillOpacity={isActive ? 0.9 : 0.45}
                    >
                      {b.point.yearMonth.slice(2)}
                    </text>
                  );
                })()}
              </g>
            );
          })}

          {/* 12M Moving Average Trendline (or single-point reference line + dot) */}
          {(() => {
            const avgBars = bars.filter((b) => b.avgY !== null);
            if (avgBars.length >= 2 && trendPath) {
              return (
                <path
                  d={trendPath}
                  fill="none"
                  stroke="#6089A8"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="pointer-events-none"
                />
              );
            }
            if (avgBars.length === 1) {
              const only = avgBars[0];
              const y = only.avgY as number;
              return (
                <g className="pointer-events-none">
                  <line
                    x1={PAD_X}
                    y1={y}
                    x2={chartWidth - PAD_X}
                    y2={y}
                    stroke="#6089A8"
                    strokeOpacity={0.55}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                  />
                  <circle
                    cx={only.centerX}
                    cy={y}
                    r={3.5}
                    fill="#6089A8"
                  />
                </g>
              );
            }
            return null;
          })()}

          {/* Max label */}
          <text
            x={PAD_X}
            y={11}
            fontSize={9.5}
            fill="currentColor"
            fillOpacity={0.4}
          >
            {privacyMask
              ? `${currency}••••`
              : `${currency}${Math.round(maxVal).toLocaleString('en-US')}`}
          </text>
        </svg>
      </div>
    </div>
  );
};
