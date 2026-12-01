import React, { useMemo, useState } from 'react';
import type { NetWorthTimelinePoint } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';

export interface CashflowBarChartProps {
  timeline: readonly NetWorthTimelinePoint[];
  maxMonths?: number;
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const CHART_WIDTH = 640;
const PAD_X = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 24;

export const CashflowBarChart: React.FC<CashflowBarChartProps> = ({
  timeline,
  maxMonths = 12,
  currency = '€',
  privacyMask = false,
  height = 220,
  className = '',
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const visible = useMemo(
    () => timeline.slice(-Math.max(1, maxMonths)),
    [timeline, maxMonths],
  );

  const { maxVal, bars, trendPath } = useMemo(() => {
    if (visible.length === 0) {
      return { maxVal: 1, bars: [], trendPath: '' };
    }

    let max = 0;
    for (const p of visible) {
      if (p.income > max) max = p.income;
      if (p.expenses > max) max = p.expenses;
      if (p.movingAvg12m !== null && p.movingAvg12m > max) {
        max = p.movingAvg12m;
      }
    }
    if (max <= 0) max = 100;

    const innerW = CHART_WIDTH - PAD_X * 2;
    const innerH = height - PAD_TOP - PAD_BOTTOM;
    const slotW = innerW / visible.length;
    const barW = Math.min(18, Math.max(5, slotW * 0.32));
    const gap = Math.max(2, barW * 0.25);

    const mappedBars = visible.map((p, i) => {
      const centerX = PAD_X + i * slotW + slotW / 2;
      const incomeH = (p.income / max) * innerH;
      const expenseH = (p.expenses / max) * innerH;
      const avgY =
        p.movingAvg12m !== null
          ? PAD_TOP + innerH - (p.movingAvg12m / max) * innerH
          : null;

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

    return { maxVal: max, bars: mappedBars, trendPath: path };
  }, [visible, height]);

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
                <span className="text-sage-mint font-semibold">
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
                  className="text-sage-mint font-semibold"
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
              <span className="text-[#4959B8] dark:text-[#B5C0FF]">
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
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        onMouseLeave={() => setHoveredIdx(null)}
        role="img"
        aria-label="Monthly cashflow bar chart"
      >
        {/* Baseline */}
        <line
          x1={PAD_X}
          y1={height - PAD_BOTTOM}
          x2={CHART_WIDTH - PAD_X}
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
              onClick={() => setHoveredIdx(i)}
              className="cursor-pointer"
            >
              {isActive ? (
                <rect
                  x={b.centerX - b.barW * 1.4}
                  y={PAD_TOP}
                  width={b.barW * 2.8}
                  height={height - PAD_TOP - PAD_BOTTOM}
                  rx={6}
                  fill="currentColor"
                  fillOpacity={0.04}
                />
              ) : null}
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
              {(visible.length <= 12 || i % 2 === 0) && (
                <text
                  x={b.centerX}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize={9.5}
                  fill="currentColor"
                  fillOpacity={isActive ? 0.9 : 0.45}
                >
                  {b.point.yearMonth.slice(2)}
                </text>
              )}
            </g>
          );
        })}

        {/* 12M Moving Average Trendline */}
        {trendPath ? (
          <path
            d={trendPath}
            fill="none"
            stroke="#8C9EFF"
            strokeWidth={2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none"
          />
        ) : null}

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
  );
};
