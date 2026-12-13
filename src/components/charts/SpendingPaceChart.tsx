import React, { useId, useMemo } from 'react';
import type { SpendingPaceResult } from '../../domain/paceAndWatchlist';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

export interface SpendingPaceChartProps {
  pace: SpendingPaceResult;
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const CHART_WIDTH = 560;
const PAD_X = 20;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;

export const SpendingPaceChart: React.FC<SpendingPaceChartProps> = ({
  pace,
  currency = '€',
  privacyMask = false,
  height = 176,
  className = '',
}) => {
  const rawId = useId();
  const gradId = `spendingPaceGrad-${rawId.replace(/:/g, '')}`;

  const { coords, currentPath, avgPath, areaPath, lastCurrent } = useMemo(() => {
    const days = pace.curve.slice(0, pace.daysInMonth);
    if (days.length === 0) {
      return { coords: [], currentPath: '', avgPath: '', areaPath: '', lastCurrent: null };
    }

    let maxVal = 0;
    for (const d of days) {
      const avg = Number.isFinite(d.threeMonthAvgCumulative)
        ? Math.max(0, d.threeMonthAvgCumulative)
        : 0;
      const cur =
        d.currentCumulative !== null && Number.isFinite(d.currentCumulative)
          ? Math.max(0, d.currentCumulative)
          : null;
      if (avg > maxVal) maxVal = avg;
      if (cur !== null && cur > maxVal) {
        maxVal = cur;
      }
    }
    if (maxVal <= 0) maxVal = 100;

    const innerW = CHART_WIDTH - PAD_X * 2;
    const innerH = height - PAD_TOP - PAD_BOTTOM;

    const mapped = days.map((d, i) => {
      const x =
        days.length === 1
          ? PAD_X + innerW / 2
          : PAD_X + (i / (days.length - 1)) * innerW;
      const avg = Number.isFinite(d.threeMonthAvgCumulative)
        ? Math.max(0, d.threeMonthAvgCumulative)
        : 0;
      const cur =
        d.currentCumulative !== null && Number.isFinite(d.currentCumulative)
          ? Math.max(0, d.currentCumulative)
          : null;
      const avgY = PAD_TOP + innerH - (avg / maxVal) * innerH;
      const curY =
        cur !== null
          ? PAD_TOP + innerH - (cur / maxVal) * innerH
          : null;
      return {
        point: d,
        x,
        avgY,
        curY,
      };
    });

    const avgP = mapped
      .map((m, idx) => `${idx === 0 ? 'M' : 'L'} ${m.x.toFixed(1)} ${m.avgY.toFixed(1)}`)
      .join(' ');

    const curPoints = mapped.filter((m) => m.curY !== null);
    const curP = curPoints
      .map(
        (m, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${m.x.toFixed(1)} ${(m.curY as number).toFixed(1)}`,
      )
      .join(' ');

    const areaP =
      curPoints.length > 1
        ? `${curP} L ${curPoints[curPoints.length - 1].x.toFixed(1)} ${(PAD_TOP + innerH).toFixed(1)} L ${curPoints[0].x.toFixed(1)} ${(PAD_TOP + innerH).toFixed(1)} Z`
        : '';

    return {
      coords: mapped,
      currentPath: curP,
      avgPath: avgP,
      areaPath: areaP,
      lastCurrent: curPoints.length > 0 ? curPoints[curPoints.length - 1] : null,
    };
  }, [pace, height]);

  const pointXs = useMemo(() => coords.map((c) => c.x), [coords]);
  const {
    svgRef,
    activeIndex: hoveredIdx,
    setActiveIndex: setHoveredIdx,
    svgHandlers,
  } = useSvgChartScrub({
    pointXs,
    viewBoxWidth: CHART_WIDTH,
    viewBoxHeight: height,
    resetKey: `${pace.activeYearMonth}:${pace.daysInMonth}`,
  });

  const activeCoord = useMemo(() => {
    if (hoveredIdx !== null && coords[hoveredIdx]) {
      return coords[hoveredIdx];
    }
    return lastCurrent ?? (coords.length > 0 ? coords[coords.length - 1] : null);
  }, [hoveredIdx, coords, lastCurrent]);

  const isAboveAvg =
    pace.pctVsThreeMonthAvg !== null && pace.pctVsThreeMonthAvg > 5;
  const strokeColor = isAboveAvg ? '#E57373' : '#2D7A59';

  return (
    <div className={['w-full select-none', className].filter(Boolean).join(' ')}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
        <div className="flex items-center gap-3 text-ink-muted-light dark:text-ink-muted-dark">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-0.5 w-3.5 rounded-full"
              style={{ backgroundColor: strokeColor }}
            />
            <span>This month</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 border-t-2 border-dashed border-ink-muted-light/50 dark:border-ink-muted-dark/50" />
            <span>3-mo avg</span>
          </span>
        </div>

        {activeCoord ? (
          <div className="flex items-center gap-2 tabular-nums text-[11px]">
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Day {activeCoord.point.day}
            </span>
            {activeCoord.point.currentCumulative !== null ? (
              privacyMask ? (
                <span className="font-semibold text-ink-light dark:text-ink-dark">
                  {currency}••••
                </span>
              ) : (
                <TabularAmount
                  amount={activeCoord.point.currentCumulative}
                  currency={currency}
                  decimals={0}
                  className="text-ink-light dark:text-ink-dark font-semibold"
                />
              )
            ) : null}
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              vs{' '}
              {privacyMask ? (
                `${currency}••••`
              ) : (
                <TabularAmount
                  amount={activeCoord.point.threeMonthAvgCumulative}
                  currency={currency}
                  decimals={0}
                />
              )}
            </span>
          </div>
        ) : null}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${CHART_WIDTH} ${height}`}
        className="w-full h-auto overflow-visible touch-pan-y cursor-crosshair"
        role="img"
        aria-label="Spending pace cumulative curve versus 3-month average"
        {...svgHandlers}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity={0.18} />
            <stop offset="100%" stopColor={strokeColor} stopOpacity={0.01} />
          </linearGradient>
        </defs>

        <line
          x1={PAD_X}
          y1={height - PAD_BOTTOM}
          x2={CHART_WIDTH - PAD_X}
          y2={height - PAD_BOTTOM}
          stroke="currentColor"
          strokeOpacity={0.1}
          strokeWidth={1}
        />

        {areaPath ? <path d={areaPath} fill={`url(#${gradId})`} /> : null}

        {avgPath ? (
          <path
            d={avgPath}
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.38}
            strokeWidth={1.75}
            strokeDasharray="4 4"
            strokeLinecap="round"
          />
        ) : null}

        {currentPath ? (
          <path
            d={currentPath}
            fill="none"
            stroke={strokeColor}
            strokeWidth={2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {lastCurrent && lastCurrent.curY !== null ? (
          <circle
            cx={lastCurrent.x}
            cy={lastCurrent.curY}
            r={3.5}
            fill={strokeColor}
          />
        ) : null}

        {activeCoord ? (
          <g className="pointer-events-none">
            <line
              x1={activeCoord.x}
              y1={PAD_TOP}
              x2={activeCoord.x}
              y2={height - PAD_BOTTOM}
              stroke="currentColor"
              strokeOpacity={0.15}
              strokeDasharray="2 3"
            />
            {activeCoord.curY !== null ? (
              <circle
                cx={activeCoord.x}
                cy={activeCoord.curY}
                r={4}
                fill={strokeColor}
                className="stroke-surface-light dark:stroke-surface-dark"
                strokeWidth={1.5}
                data-testid="spending-pace-active-dot"
              />
            ) : null}
          </g>
        ) : null}

        {/* Invisible hover columns for each day */}
        {coords.map((c, idx) => {
          const slotW = (CHART_WIDTH - PAD_X * 2) / Math.max(1, coords.length);
          return (
            <g
              key={c.point.day}
              onMouseEnter={() => setHoveredIdx(idx)}
              onClick={() => setHoveredIdx(hoveredIdx === idx ? null : idx)}
              className="cursor-crosshair"
            >
              <rect
                x={c.x - slotW / 2}
                y={PAD_TOP}
                width={slotW}
                height={height - PAD_TOP - PAD_BOTTOM}
                fill="transparent"
              />
              {idx === 0 ||
              c.point.day === 10 ||
              c.point.day === 20 ||
              idx === coords.length - 1 ? (
                <text
                  x={c.x}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize="10"
                  fill="currentColor"
                  opacity={0.5}
                  className="tabular-nums"
                >
                  {c.point.day}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
