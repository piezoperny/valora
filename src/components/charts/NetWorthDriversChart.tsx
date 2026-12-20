import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { NetWorthDriversResult } from '../../domain/drivers';
import { TabularAmount } from '../ui/TabularAmount';
import { useSvgChartScrub } from './useSvgChartScrub';

export interface NetWorthDriversChartProps {
  drivers: NetWorthDriversResult;
  currency?: string;
  privacyMask?: boolean;
  className?: string;
}

const DEFAULT_CHART_W = 640;
const PAD_TOP = 18;
const PAD_BOTTOM = 28;

const SAVED_COLOR = '#2D7A59';
const GROWN_COLOR = '#6089A8';
const PORTFOLIO_PALETTE = [
  '#6089A8',
  '#3B966E',
  '#E6A23C',
  '#52AD84',
  '#E57373',
  '#5E8B7E',
];

function formatCompactPeriodLabel(period: string): string {
  return /^\d{4}-\d{2}$/.test(period) ? period.slice(2) : period;
}

function formatCompactAxis(val: number, currency: string, privacyMask: boolean): string {
  if (privacyMask) return `${currency}••••`;
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${currency}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${currency}${(abs / 1_000).toFixed(0)}k`;
  return `${sign}${currency}${Math.round(abs)}`;
}

export const NetWorthDriversChart: React.FC<NetWorthDriversChartProps> = ({
  drivers,
  currency = '€',
  privacyMask = false,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const savedGradId = `driversSavedGrad-${uid}`;
  const grownGradId = `driversGrownGrad-${uid}`;
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState(DEFAULT_CHART_W);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const periods = drivers.periods;
  const groups = drivers.portfolioGroups;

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
  }, [periods.length > 0]);

  const isCompact = chartWidth < 460;
  const topH = isCompact ? 236 : 214;
  const botH = isCompact ? 236 : 204;
  const padX = isCompact ? 10 : 20;

  const topGeometry = useMemo(() => {
    if (periods.length === 0) {
      return {
        minY: 0,
        maxY: 100,
        savedLine: '',
        savedArea: '',
        grownLine: '',
        grownArea: '',
        zeroY: topH - PAD_BOTTOM,
        pts: [] as Array<{ x: number; savedY: number; grownY: number }>,
      };
    }

    let minVal = 0;
    let maxVal = 0;
    for (const p of periods) {
      minVal = Math.min(minVal, p.cumulativeSaved, p.cumulativeGrown);
      maxVal = Math.max(maxVal, p.cumulativeSaved, p.cumulativeGrown);
    }
    if (maxVal === minVal) {
      maxVal += 100;
    }
    const padRange = (maxVal - minVal) * 0.1;
    const minY = minVal - (minVal < 0 ? padRange : 0);
    const maxY = maxVal + padRange;
    const span = Math.max(1, maxY - minY);

    const innerW = chartWidth - padX * 2;
    const innerH = topH - PAD_TOP - PAD_BOTTOM;
    const toY = (v: number) => PAD_TOP + ((maxY - v) / span) * innerH;
    const zeroY = toY(0);

    const pts = periods.map((p, i) => {
      const x =
        periods.length === 1
          ? padX + innerW / 2
          : padX + (i / (periods.length - 1)) * innerW;
      return {
        x,
        savedY: toY(p.cumulativeSaved),
        grownY: toY(p.cumulativeGrown),
      };
    });

    const savedLine = pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.savedY.toFixed(1)}`)
      .join(' ');
    const grownLine = pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.grownY.toFixed(1)}`)
      .join(' ');

    const firstX = pts[0].x.toFixed(1);
    const lastX = pts[pts.length - 1].x.toFixed(1);
    const base = zeroY.toFixed(1);

    const savedArea = `${savedLine} L ${lastX} ${base} L ${firstX} ${base} Z`;
    const grownArea = `${grownLine} L ${lastX} ${base} L ${firstX} ${base} Z`;

    return {
      minY,
      maxY,
      savedLine,
      savedArea,
      grownLine,
      grownArea,
      zeroY,
      pts,
    };
  }, [periods, chartWidth, topH, padX]);

  const botGeometry = useMemo(() => {
    if (periods.length === 0) {
      return {
        zeroY: botH - PAD_BOTTOM,
        slotW: 40,
        barW: 12,
        bars: [] as Array<{
          centerX: number;
          savedRect: { x: number; y: number; h: number };
          grownSegments: Array<{
            group: string;
            color: string;
            x: number;
            y: number;
            h: number;
            value: number;
          }>;
        }>,
      };
    }

    let minVal = 0;
    let maxVal = 0;
    for (const p of periods) {
      minVal = Math.min(minVal, p.saved);
      maxVal = Math.max(maxVal, p.saved);
      let posGrown = 0;
      let negGrown = 0;
      const groupKeys = Object.keys(p.grownByPortfolioGroup);
      if (groupKeys.length === 0) {
        posGrown = Math.max(0, p.grown);
        negGrown = Math.min(0, p.grown);
      } else {
        for (const k of groupKeys) {
          const val = p.grownByPortfolioGroup[k] ?? 0;
          if (val >= 0) posGrown += val;
          else negGrown += val;
        }
        // Account for revalued assets grown if not in portfolio groups
        const sumPg = groupKeys.reduce((acc, k) => acc + (p.grownByPortfolioGroup[k] ?? 0), 0);
        const remainder = p.grown - sumPg;
        if (Math.abs(remainder) > 0.01) {
          if (remainder >= 0) posGrown += remainder;
          else negGrown += remainder;
        }
      }
      maxVal = Math.max(maxVal, posGrown);
      minVal = Math.min(minVal, negGrown);
    }

    if (maxVal === minVal) maxVal += 100;
    const span = Math.max(1, maxVal - minVal);
    const innerW = chartWidth - padX * 2;
    const innerH = botH - PAD_TOP - PAD_BOTTOM;
    const toY = (v: number) => PAD_TOP + ((maxVal - v) / span) * innerH;
    const zeroY = toY(0);

    const slotW = innerW / periods.length;
    const barW = Math.min(18, Math.max(4, slotW * (isCompact ? 0.36 : 0.32)));
    const gap = Math.max(1.5, barW * 0.22);

    const bars = periods.map((p, i) => {
      const centerX = padX + i * slotW + slotW / 2;
      const savedX = centerX - barW - gap / 2;
      const grownX = centerX + gap / 2;

      const savedY = p.saved >= 0 ? toY(p.saved) : zeroY;
      const savedH = Math.max(1, Math.abs(toY(p.saved) - zeroY));

      const grownSegments: Array<{
        group: string;
        color: string;
        x: number;
        y: number;
        h: number;
        value: number;
      }> = [];

      let posCursor = zeroY;
      let negCursor = zeroY;

      const effectiveGroups = [...groups];
      const sumPg = effectiveGroups.reduce(
        (acc, g) => acc + (p.grownByPortfolioGroup[g] ?? 0),
        0,
      );
      const otherGrown = p.grown - sumPg;

      effectiveGroups.forEach((g, gIdx) => {
        const val = p.grownByPortfolioGroup[g] ?? 0;
        if (Math.abs(val) < 0.01) return;
        const h = Math.max(1, Math.abs(toY(val) - zeroY));
        const color = PORTFOLIO_PALETTE[gIdx % PORTFOLIO_PALETTE.length];
        if (val >= 0) {
          posCursor -= h;
          grownSegments.push({ group: g, color, x: grownX, y: posCursor, h, value: val });
        } else {
          grownSegments.push({ group: g, color, x: grownX, y: negCursor, h, value: val });
          negCursor += h;
        }
      });

      if (Math.abs(otherGrown) >= 0.01) {
        const h = Math.max(1, Math.abs(toY(otherGrown) - zeroY));
        const color = '#5E8B7E';
        if (otherGrown >= 0) {
          posCursor -= h;
          grownSegments.push({
            group: 'Revalued Assets',
            color,
            x: grownX,
            y: posCursor,
            h,
            value: otherGrown,
          });
        } else {
          grownSegments.push({
            group: 'Revalued Assets',
            color,
            x: grownX,
            y: negCursor,
            h,
            value: otherGrown,
          });
        }
      }

      return {
        centerX,
        savedRect: { x: savedX, y: savedY, h: savedH },
        grownSegments,
      };
    });

    return { zeroY, slotW, barW, bars };
  }, [periods, groups, chartWidth, botH, padX, isCompact]);

  const hasRevaluedAssets = useMemo(
    () =>
      botGeometry.bars.some((b) =>
        b.grownSegments.some((s) => s.group === 'Revalued Assets'),
      ),
    [botGeometry],
  );

  const topPointXs = useMemo(() => topGeometry.pts.map((p) => p.x), [topGeometry.pts]);
  const botPointXs = useMemo(() => botGeometry.bars.map((b) => b.centerX), [botGeometry.bars]);
  const topScrub = useSvgChartScrub({
    pointXs: topPointXs,
    viewBoxWidth: chartWidth,
    viewBoxHeight: topH,
    resetKey: `${periods.length}:${chartWidth}`,
    onChangeIndex: setHoverIdx,
  });
  const botScrub = useSvgChartScrub({
    pointXs: botPointXs,
    viewBoxWidth: chartWidth,
    viewBoxHeight: botH,
    resetKey: `${periods.length}:${chartWidth}`,
    onChangeIndex: setHoverIdx,
  });

  const activePeriod =
    hoverIdx !== null && periods[hoverIdx]
      ? periods[hoverIdx]
      : periods.length > 0
        ? periods[periods.length - 1]
        : null;

  const maxLabels = isCompact ? 5 : 12;
  const labelStep =
    periods.length <= maxLabels ? 1 : Math.ceil(periods.length / maxLabels);

  if (periods.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
        Add at least two monthly snapshots to decompose Saved vs. Grown net worth drivers.
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={['w-full select-none space-y-4', className].filter(Boolean).join(' ')}
    >
      {/* Interactive Legend / Scrub Readout */}
      {activePeriod && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-ink-light dark:text-ink-dark tabular-nums">
              {activePeriod.period}
            </span>
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              {hoverIdx === null ? '(Latest)' : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: SAVED_COLOR }} />
              <span className="text-ink-muted-light dark:text-ink-muted-dark">Cum. Saved:</span>
              {privacyMask ? (
                <span className="tabular-nums font-semibold">{currency}••••</span>
              ) : (
                <TabularAmount
                  amount={activePeriod.cumulativeSaved}
                  currency={currency}
                  showSign
                  decimals={0}
                  className="font-semibold text-ink-light dark:text-ink-dark"
                />
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: GROWN_COLOR }} />
              <span className="text-ink-muted-light dark:text-ink-muted-dark">Cum. Grown:</span>
              {privacyMask ? (
                <span className="tabular-nums font-semibold">{currency}••••</span>
              ) : (
                <TabularAmount
                  amount={activePeriod.cumulativeGrown}
                  currency={currency}
                  showSign
                  decimals={0}
                  className="font-semibold text-ink-light dark:text-ink-dark"
                />
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-ink-muted-light dark:text-ink-muted-dark">Period Δ:</span>
              {privacyMask ? (
                <span className="tabular-nums font-semibold">{currency}••••</span>
              ) : (
                <TabularAmount
                  amount={activePeriod.deltaNetWorth}
                  currency={currency}
                  showSign
                  colorize
                  decimals={0}
                  className="font-semibold"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top Chart: Cumulative Saved vs. Grown */}
      <div>
        <div className="flex items-center justify-between mb-1.5 px-1">
          <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
            Cumulative Saved vs. Grown
          </span>
          <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
            {formatCompactAxis(topGeometry.maxY, currency, privacyMask)}
          </span>
        </div>
        <svg
          ref={topScrub.svgRef}
          viewBox={`0 0 ${chartWidth} ${topH}`}
          className="w-full h-auto overflow-visible touch-pan-y cursor-crosshair"
          role="img"
          aria-label="Cumulative saved vs grown net worth chart"
          {...topScrub.svgHandlers}
        >
          <defs>
            <linearGradient id={savedGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={SAVED_COLOR} stopOpacity="0.28" />
              <stop offset="100%" stopColor={SAVED_COLOR} stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id={grownGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={GROWN_COLOR} stopOpacity="0.28" />
              <stop offset="100%" stopColor={GROWN_COLOR} stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Zero baseline */}
          <line
            x1={padX}
            y1={topGeometry.zeroY}
            x2={chartWidth - padX}
            y2={topGeometry.zeroY}
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeDasharray="3 3"
          />

          {/* Areas & Lines */}
          {topGeometry.savedArea && (
            <path d={topGeometry.savedArea} fill={`url(#${savedGradId})`} />
          )}
          {topGeometry.grownArea && (
            <path d={topGeometry.grownArea} fill={`url(#${grownGradId})`} />
          )}
          {topGeometry.savedLine && (
            <path
              d={topGeometry.savedLine}
              fill="none"
              stroke={SAVED_COLOR}
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {topGeometry.grownLine && (
            <path
              d={topGeometry.grownLine}
              fill="none"
              stroke={GROWN_COLOR}
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Hover cursor & dots */}
          {hoverIdx !== null && topGeometry.pts[hoverIdx] && (
            <g>
              <line
                x1={topGeometry.pts[hoverIdx].x}
                y1={PAD_TOP}
                x2={topGeometry.pts[hoverIdx].x}
                y2={topH - PAD_BOTTOM}
                stroke="currentColor"
                strokeOpacity="0.22"
                strokeDasharray="2 2"
              />
              <circle
                cx={topGeometry.pts[hoverIdx].x}
                cy={topGeometry.pts[hoverIdx].savedY}
                r="4"
                fill={SAVED_COLOR}
                className="stroke-surface-light dark:stroke-surface-dark"
                strokeWidth="1.5"
              />
              <circle
                cx={topGeometry.pts[hoverIdx].x}
                cy={topGeometry.pts[hoverIdx].grownY}
                r="4"
                fill={GROWN_COLOR}
                className="stroke-surface-light dark:stroke-surface-dark"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* X-axis labels & invisible hit targets */}
          {topGeometry.pts.map((pt, i) => {
            const showLabel =
              i === periods.length - 1 ||
              (i % labelStep === 0 &&
                (labelStep === 1 || periods.length - 1 - i > labelStep / 2));
            const hitW = (chartWidth - padX * 2) / Math.max(1, periods.length);
            return (
              <g key={periods[i].period}>
                {showLabel && (
                  <text
                    x={pt.x}
                    y={topH - 6}
                    textAnchor="middle"
                    className="fill-ink-muted-light dark:fill-ink-muted-dark text-[10px] sm:text-[11px] tabular-nums"
                  >
                    {isCompact
                      ? formatCompactPeriodLabel(periods[i].period)
                      : periods[i].period}
                  </text>
                )}
                <rect
                  x={pt.x - hitW / 2}
                  y={0}
                  width={hitW}
                  height={topH}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoverIdx(i)}
                  onClick={() => setHoverIdx(hoverIdx === i ? null : i)}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Bottom Chart: Per-Period Breakdown (Saved vs Stacked Portfolio Grown) */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 px-1">
          <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
            Per-period breakdown (Saved vs. Grown by portfolio)
          </span>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs" style={{ backgroundColor: SAVED_COLOR }} />
              Saved
            </span>
            {groups.map((g, idx) => (
              <span key={g} className="inline-flex items-center gap-1">
                <span
                  className="w-2 h-2 rounded-xs"
                  style={{ backgroundColor: PORTFOLIO_PALETTE[idx % PORTFOLIO_PALETTE.length] }}
                />
                {g}
              </span>
            ))}
            {hasRevaluedAssets ? (
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs" style={{ backgroundColor: '#5E8B7E' }} />
                Revalued Assets
              </span>
            ) : null}
          </div>
        </div>

        <svg
          ref={botScrub.svgRef}
          viewBox={`0 0 ${chartWidth} ${botH}`}
          className="w-full h-auto overflow-visible touch-pan-y cursor-crosshair"
          role="img"
          aria-label="Per-period net worth drivers breakdown chart"
          {...botScrub.svgHandlers}
        >
          <line
            x1={padX}
            y1={botGeometry.zeroY}
            x2={chartWidth - padX}
            y2={botGeometry.zeroY}
            stroke="currentColor"
            strokeOpacity="0.16"
          />

          {botGeometry.bars.map((bar, i) => {
            const isActive = hoverIdx === i;
            const showLabel =
              i === periods.length - 1 ||
              (i % labelStep === 0 &&
                (labelStep === 1 || periods.length - 1 - i > labelStep / 2));
            return (
              <g
                key={periods[i].period}
                opacity={hoverIdx === null || isActive ? 1 : 0.45}
                onMouseEnter={() => setHoverIdx(i)}
                onClick={() => setHoverIdx(hoverIdx === i ? null : i)}
                className="cursor-pointer"
              >
                <rect
                  x={bar.savedRect.x}
                  y={bar.savedRect.y}
                  width={botGeometry.barW}
                  height={bar.savedRect.h}
                  rx={2}
                  fill={SAVED_COLOR}
                />
                {bar.grownSegments.map((seg, sIdx) => (
                  <rect
                    key={`${seg.group}-${sIdx}`}
                    x={seg.x}
                    y={seg.y}
                    width={botGeometry.barW}
                    height={seg.h}
                    rx={1.5}
                    fill={seg.color}
                  />
                ))}
                {showLabel && (
                  <text
                    x={bar.centerX}
                    y={botH - 6}
                    textAnchor="middle"
                    className="fill-ink-muted-light dark:fill-ink-muted-dark text-[10px] sm:text-[11px] tabular-nums"
                  >
                    {isCompact
                      ? formatCompactPeriodLabel(periods[i].period)
                      : periods[i].period}
                  </text>
                )}
                <rect
                  x={bar.centerX - botGeometry.slotW / 2}
                  y={0}
                  width={botGeometry.slotW}
                  height={botH}
                  fill="transparent"
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
