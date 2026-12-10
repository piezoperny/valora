import React, { useMemo, useState } from 'react';
import type { CompoundProjectionHorizon } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';

export interface InvestmentProjectionChartProps {
  currentNw: number;
  horizons: readonly CompoundProjectionHorizon[];
  currency?: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const CHART_W = 640;
const PAD_X = 24;
const PAD_TOP = 20;
const PAD_BOTTOM = 28;

const BASE_COLOR = '#8C9EFF';
const CONTRIB_COLOR = '#3B966E';
const GROWTH_COLOR = '#2D7A59';

export const InvestmentProjectionChart: React.FC<InvestmentProjectionChartProps> = ({
  currentNw,
  horizons,
  currency = '€',
  privacyMask = false,
  height = 240,
  className = '',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const items = useMemo(() => {
    const basePoint = {
      label: 'Now',
      years: 0,
      baseNw: currentNw,
      contributions: 0,
      growth: 0,
      projectedNetWorth: currentNw,
    };
    const rest = horizons.map((h) => ({
      label: `${h.years}y`,
      years: h.years,
      baseNw: currentNw,
      contributions: Math.max(0, h.totalContributions),
      growth: Math.max(0, h.totalGrowth),
      projectedNetWorth: h.projectedNetWorth,
    }));
    return [basePoint, ...rest];
  }, [currentNw, horizons]);

  const geometry = useMemo(() => {
    let minVal = 0;
    let maxVal = 0;
    for (const item of items) {
      minVal = Math.min(minVal, item.baseNw, item.projectedNetWorth);
      const posStack = Math.max(0, item.baseNw) + item.contributions + item.growth;
      maxVal = Math.max(maxVal, posStack, item.projectedNetWorth);
    }
    if (maxVal === minVal) maxVal = minVal + 100;
    const span = Math.max(1, maxVal - minVal);

    const innerW = CHART_W - PAD_X * 2;
    const innerH = height - PAD_TOP - PAD_BOTTOM;
    const toY = (v: number) => PAD_TOP + ((maxVal - v) / span) * innerH;
    const baselineY = toY(0);
    const slotW = innerW / Math.max(1, items.length);
    const barW = Math.min(54, Math.max(20, slotW * 0.45));

    const bars = items.map((item, i) => {
      const centerX = PAD_X + i * slotW + slotW / 2;
      const basePosH = item.baseNw > 0 ? (item.baseNw / span) * innerH : 0;
      const baseNegH = item.baseNw < 0 ? (Math.abs(item.baseNw) / span) * innerH : 0;
      const contribH = (item.contributions / span) * innerH;
      const growthH = (item.growth / span) * innerH;

      const baseY = item.baseNw >= 0 ? baselineY - basePosH : baselineY;
      const baseH = item.baseNw >= 0 ? basePosH : baseNegH;
      const posAnchorY = item.baseNw >= 0 ? baseY : baselineY;
      const contribY = posAnchorY - contribH;
      const growthY = contribY - growthH;

      return {
        centerX,
        barX: centerX - barW / 2,
        baseY,
        baseH,
        isNegBase: item.baseNw < 0,
        contribY,
        contribH,
        growthY,
        growthH,
      };
    });

    return { baselineY, slotW, barW, bars };
  }, [items, height]);

  const activeItem =
    hoverIdx !== null && items[hoverIdx]
      ? items[hoverIdx]
      : items[items.length - 1];

  return (
    <div className={['w-full select-none space-y-3', className].filter(Boolean).join(' ')}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: BASE_COLOR }} />
            Starting Net Worth
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: CONTRIB_COLOR }} />
            Cumulative Contributions
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: GROWTH_COLOR }} />
            Compound Growth
          </span>
        </div>
      </div>

      {activeItem && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 px-3.5 py-2 text-xs">
          <span className="font-semibold">Horizon: {activeItem.label}</span>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Projected:{' '}
              {privacyMask ? (
                <span className="tabular-nums font-semibold text-ink-light dark:text-ink-dark">
                  {currency}••••
                </span>
              ) : (
                <TabularAmount
                  amount={activeItem.projectedNetWorth}
                  currency={currency}
                  decimals={0}
                  className="font-semibold text-ink-light dark:text-ink-dark"
                />
              )}
            </span>
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Contributions:{' '}
              {privacyMask ? (
                <span className="tabular-nums font-medium">{currency}••••</span>
              ) : (
                <TabularAmount
                  amount={activeItem.contributions}
                  currency={currency}
                  decimals={0}
                  className="font-medium text-pine-bright dark:text-[#4EB889]"
                />
              )}
            </span>
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Growth:{' '}
              {privacyMask ? (
                <span className="tabular-nums font-medium">{currency}••••</span>
              ) : (
                <TabularAmount
                  amount={activeItem.growth}
                  currency={currency}
                  decimals={0}
                  className="font-medium text-sage-mint dark:text-[#4EB889]"
                />
              )}
            </span>
          </div>
        </div>
      )}

      <svg
        viewBox={`0 0 ${CHART_W} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Investment compound projection chart"
        onMouseLeave={() => setHoverIdx(null)}
        onPointerCancel={() => setHoverIdx(null)}
      >
        <line
          x1={PAD_X}
          y1={geometry.baselineY}
          x2={CHART_W - PAD_X}
          y2={geometry.baselineY}
          stroke="currentColor"
          strokeOpacity="0.18"
        />

        {geometry.bars.map((bar, i) => {
          const isActive = hoverIdx === i;
          return (
            <g
              key={items[i].label}
              opacity={hoverIdx === null || isActive ? 1 : 0.5}
              onMouseEnter={() => setHoverIdx(i)}
              onClick={() => setHoverIdx(hoverIdx === i ? null : i)}
              className="cursor-pointer"
            >
              {bar.baseH > 0 && (
                <rect
                  x={bar.barX}
                  y={bar.baseY}
                  width={geometry.barW}
                  height={bar.baseH}
                  rx={3}
                  fill={bar.isNegBase ? '#E57373' : BASE_COLOR}
                />
              )}
              {bar.contribH > 0 && (
                <rect
                  x={bar.barX}
                  y={bar.contribY}
                  width={geometry.barW}
                  height={bar.contribH}
                  rx={3}
                  fill={CONTRIB_COLOR}
                />
              )}
              {bar.growthH > 0 && (
                <rect
                  x={bar.barX}
                  y={bar.growthY}
                  width={geometry.barW}
                  height={bar.growthH}
                  rx={3}
                  fill={GROWTH_COLOR}
                />
              )}
              <text
                x={bar.centerX}
                y={height - 8}
                textAnchor="middle"
                className="fill-ink-muted-light dark:fill-ink-muted-dark text-[11px] font-medium tabular-nums"
              >
                {items[i].label}
              </text>
              <rect
                x={bar.centerX - geometry.slotW / 2}
                y={0}
                width={geometry.slotW}
                height={height}
                fill="transparent"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};
