import React, { useMemo } from 'react';
import type { CompoundProjectionHorizon } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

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

const BASE_COLOR = '#6089A8';
const CONTRIB_COLOR = '#3B966E';
const GROWTH_COLOR = '#2D7A59';
const NEG_COLOR = '#E57373';

export const InvestmentProjectionChart: React.FC<InvestmentProjectionChartProps> = ({
  currentNw,
  horizons,
  currency = '€',
  privacyMask = false,
  height = 240,
  className = '',
}) => {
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
      contributions: h.totalContributions,
      growth: h.totalGrowth,
      projectedNetWorth: h.projectedNetWorth,
    }));
    return [basePoint, ...rest];
  }, [currentNw, horizons]);

  const geometry = useMemo(() => {
    let minVal = 0;
    let maxVal = 0;
    for (const item of items) {
      const posStack =
        Math.max(0, item.baseNw) +
        Math.max(0, item.contributions) +
        Math.max(0, item.growth);
      const negStack =
        Math.min(0, item.baseNw) +
        Math.min(0, item.contributions) +
        Math.min(0, item.growth);
      minVal = Math.min(minVal, negStack, item.projectedNetWorth);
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
      let posCursor = baselineY;
      let negCursor = baselineY;

      const placeSegment = (val: number) => {
        const h = (Math.abs(val) / span) * innerH;
        if (val >= 0) {
          posCursor -= h;
          return { y: posCursor, h, isNeg: false };
        }
        const y = negCursor;
        negCursor += h;
        return { y, h, isNeg: true };
      };

      const baseSeg = placeSegment(item.baseNw);
      const contribSeg = placeSegment(item.contributions);
      const growthSeg = placeSegment(item.growth);

      return {
        centerX,
        barX: centerX - barW / 2,
        baseY: baseSeg.y,
        baseH: baseSeg.h,
        isNegBase: baseSeg.isNeg,
        contribY: contribSeg.y,
        contribH: contribSeg.h,
        isNegContrib: contribSeg.isNeg,
        growthY: growthSeg.y,
        growthH: growthSeg.h,
        isNegGrowth: growthSeg.isNeg,
      };
    });

    return { baselineY, slotW, barW, bars };
  }, [items, height]);

  const pointXs = useMemo(() => geometry.bars.map((b) => b.centerX), [geometry.bars]);
  const { svgRef, activeIndex: hoverIdx, setActiveIndex: setHoverIdx, svgHandlers } =
    useSvgChartScrub({
      pointXs,
      viewBoxWidth: CHART_W,
      viewBoxHeight: height,
      resetKey: `${currentNw}:${horizons.length}`,
    });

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
                  showSign
                  className={
                    activeItem.contributions < 0
                      ? 'font-medium text-coral'
                      : 'font-medium text-pine-bright dark:text-[#4EB889]'
                  }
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
                  showSign
                  className={
                    activeItem.growth < 0
                      ? 'font-medium text-coral'
                      : 'font-medium text-sage-mint dark:text-[#4EB889]'
                  }
                />
              )}
            </span>
          </div>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${CHART_W} ${height}`}
        className="w-full h-auto overflow-visible touch-pan-y cursor-crosshair"
        role="img"
        aria-label="Investment compound projection chart"
        {...svgHandlers}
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
                  fill={bar.isNegBase ? NEG_COLOR : BASE_COLOR}
                />
              )}
              {bar.contribH > 0 && (
                <rect
                  x={bar.barX}
                  y={bar.contribY}
                  width={geometry.barW}
                  height={bar.contribH}
                  rx={3}
                  fill={bar.isNegContrib ? NEG_COLOR : CONTRIB_COLOR}
                  fillOpacity={bar.isNegContrib ? 0.8 : 1}
                />
              )}
              {bar.growthH > 0 && (
                <rect
                  x={bar.barX}
                  y={bar.growthY}
                  width={geometry.barW}
                  height={bar.growthH}
                  rx={3}
                  fill={bar.isNegGrowth ? NEG_COLOR : GROWTH_COLOR}
                  fillOpacity={bar.isNegGrowth ? 0.65 : 1}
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
