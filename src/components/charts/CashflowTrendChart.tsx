import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

export interface CashflowTrendPoint {
  yearMonth: string;
  income: number;
  expenses: number;
  savingsRatePct: number;
}

export interface CashflowTrendChartProps {
  points: readonly CashflowTrendPoint[];
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const DEFAULT_CHART_WIDTH = 560;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;

export const CashflowTrendChart: React.FC<CashflowTrendChartProps> = ({
  points,
  currency = '€',
  privacyMask = false,
  height = 164,
  className = '',
}) => {
  const [chartWidth, setChartWidth] = useState(DEFAULT_CHART_WIDTH);
  const containerRef = useRef<HTMLDivElement | null>(null);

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
  }, [points.length > 0]);

  const isCompact = chartWidth < 460;
  const effectiveHeight = isCompact ? Math.max(height, 172) : height;
  const padX = isCompact ? 8 : 20;

  const { bars, ratePath, rateDots } = useMemo(() => {
    if (points.length === 0) {
      return { bars: [], ratePath: '', rateDots: [] };
    }

    let maxAmount = 0;
    for (const p of points) {
      const inc = Number.isFinite(p.income) ? Math.max(0, p.income) : 0;
      const exp = Number.isFinite(p.expenses) ? Math.max(0, p.expenses) : 0;
      if (inc > maxAmount) maxAmount = inc;
      if (exp > maxAmount) maxAmount = exp;
    }
    if (maxAmount <= 0) maxAmount = 100;

    const innerW = chartWidth - padX * 2;
    const innerH = effectiveHeight - PAD_TOP - PAD_BOTTOM;
    const slotW = innerW / points.length;
    const barW = Math.min(14, Math.max(4, slotW * 0.28));
    const gap = Math.max(2, barW * 0.25);

    const mapped = points.map((p, i) => {
      const inc = Number.isFinite(p.income) ? Math.max(0, p.income) : 0;
      const exp = Number.isFinite(p.expenses) ? Math.max(0, p.expenses) : 0;
      const rawRate = Number.isFinite(p.savingsRatePct) ? p.savingsRatePct : 0;
      const centerX = padX + i * slotW + slotW / 2;
      const incomeH = (inc / maxAmount) * innerH;
      const expenseH = (exp / maxAmount) * innerH;
      const clampedRate = Math.max(-25, Math.min(100, rawRate));
      const rateNorm = (clampedRate + 25) / 125;
      const rateY = PAD_TOP + innerH - rateNorm * innerH;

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
        rateY,
      };
    });

    const path = mapped
      .map(
        (b, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${b.centerX.toFixed(1)} ${b.rateY.toFixed(1)}`,
      )
      .join(' ');

    return {
      bars: mapped,
      ratePath: path,
      rateDots: mapped.map((b) => ({
        x: b.centerX,
        y: b.rateY,
        rate: Number.isFinite(b.point.savingsRatePct) ? b.point.savingsRatePct : 0,
      })),
    };
  }, [points, chartWidth, effectiveHeight, padX]);

  const pointXs = useMemo(() => bars.map((b) => b.centerX), [bars]);
  const {
    svgRef,
    activeIndex: hoveredIdx,
    setActiveIndex: setHoveredIdx,
    svgHandlers,
  } = useSvgChartScrub({
    pointXs,
    viewBoxWidth: chartWidth,
    viewBoxHeight: effectiveHeight,
    resetKey: `${points.length}:${chartWidth}`,
  });

  const activePoint =
    hoveredIdx !== null && bars[hoveredIdx]
      ? bars[hoveredIdx].point
      : points.length > 0
        ? points[points.length - 1]
        : null;

  const maxLabels = isCompact ? (bars.length <= 6 ? 6 : 4) : 6;
  const labelStep = bars.length <= maxLabels ? 1 : Math.ceil(bars.length / maxLabels);

  if (points.length === 0) {
    return (
      <div className="h-32 flex items-center justify-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
        No cashflow history yet for this period.
      </div>
    );
  }

  return (
    <div ref={containerRef} className={['w-full select-none', className].filter(Boolean).join(' ')}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
        <div className="flex items-center gap-3 text-ink-muted-light dark:text-ink-muted-dark">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-sage-mint" />
            <span>Income</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-coral" />
            <span>Expenses</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t-2 border-dashed border-amber-pastel" />
            <span>Savings rate %</span>
          </span>
        </div>

        {activePoint ? (
          <div className="flex items-center gap-2 tabular-nums text-[11px]">
            <span className="font-medium text-ink-muted-light dark:text-ink-muted-dark">
              {activePoint.yearMonth}
            </span>
            {privacyMask ? (
              <span className="font-medium text-sage-mint dark:text-[#4EB889]">
                {currency}••••
              </span>
            ) : (
              <TabularAmount
                amount={activePoint.income}
                currency={currency}
                decimals={0}
                className="text-sage-mint dark:text-[#4EB889]"
              />
            )}
            <span className="text-ink-muted-light dark:text-ink-muted-dark">/</span>
            {privacyMask ? (
              <span className="font-medium text-coral">{currency}••••</span>
            ) : (
              <TabularAmount
                amount={activePoint.expenses}
                currency={currency}
                decimals={0}
                className="text-coral"
              />
            )}
            <span className="text-amber-pastel font-medium">
              {privacyMask
                ? '••%'
                : `${(Number.isFinite(activePoint.savingsRatePct) ? activePoint.savingsRatePct : 0).toFixed(0)}%`}
            </span>
          </div>
        ) : null}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${chartWidth} ${effectiveHeight}`}
        className="w-full h-auto overflow-visible touch-pan-y cursor-crosshair"
        role="img"
        aria-label="Previous periods cashflow trend and savings rate"
        {...svgHandlers}
      >
        <line
          x1={padX}
          y1={effectiveHeight - PAD_BOTTOM}
          x2={chartWidth - padX}
          y2={effectiveHeight - PAD_BOTTOM}
          stroke="currentColor"
          strokeOpacity={0.1}
          strokeWidth={1}
        />

        {bars.map((b, idx) => {
          const isHovered = hoveredIdx === idx;
          const showLabel =
            idx === bars.length - 1 ||
            (idx % labelStep === 0 &&
              (labelStep === 1 || bars.length - 1 - idx > labelStep / 2));
          return (
            <g
              key={b.point.yearMonth}
              onMouseEnter={() => setHoveredIdx(idx)}
              onClick={() => setHoveredIdx(hoveredIdx === idx ? null : idx)}
              className="cursor-pointer"
            >
              <rect
                x={b.centerX - (chartWidth - padX * 2) / (bars.length * 2)}
                y={PAD_TOP}
                width={(chartWidth - padX * 2) / bars.length}
                height={effectiveHeight - PAD_TOP - PAD_BOTTOM}
                fill="currentColor"
                fillOpacity={isHovered ? 0.04 : 0}
                rx={4}
              />
              <rect
                x={b.incomeX}
                y={b.incomeY}
                width={b.barW}
                height={Math.max(1.5, b.incomeH)}
                rx={2}
                fill="#2D7A59"
                fillOpacity={isHovered ? 1 : 0.85}
              />
              <rect
                x={b.expenseX}
                y={b.expenseY}
                width={b.barW}
                height={Math.max(1.5, b.expenseH)}
                rx={2}
                fill="#E57373"
                fillOpacity={isHovered ? 1 : 0.85}
              />
              {showLabel ? (
                <text
                  x={b.centerX}
                  y={effectiveHeight - 8}
                  textAnchor="middle"
                  fontSize="11"
                  className="fill-ink-muted-light dark:fill-ink-muted-dark tabular-nums"
                >
                  {b.point.yearMonth.slice(2)}
                </text>
              ) : null}
            </g>
          );
        })}

        {ratePath ? (
          <path
            d={ratePath}
            fill="none"
            stroke="#E6A23C"
            strokeWidth={1.75}
            strokeDasharray="4 3"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none"
          />
        ) : null}

        {rateDots.map((d, i) => (
          <circle
            key={i}
            cx={d.x}
            cy={d.y}
            r={hoveredIdx === i ? 3.5 : 2.25}
            fill="#E6A23C"
            className="pointer-events-none"
          />
        ))}
      </svg>
    </div>
  );
};
