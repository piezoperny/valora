import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChartColumnStacked, TrendingDown, TrendingUp } from 'lucide-react';
import type { NetWorthTimelinePoint, RunwayProjectionPoint } from '../../domain/analytics';
import { computeWealthSnapshot } from '../../domain/wealth';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
} from '../../types/models';
import { useSvgChartScrub } from '../charts/useSvgChartScrub';
import { Card, PillBadge, TabularAmount } from '../ui';
import type { DashboardPeriod } from './types';
import { formatPctDelta } from './types';

export type BalanceTrendFilter =
  | 'net_worth'
  | 'bank_cash'
  | 'portfolios'
  | 'other_assets'
  | 'liabilities'
  | `portfolio:${string}`;

export interface BalanceTrendWidgetProps {
  timeline: readonly NetWorthTimelinePoint[];
  projection12m: readonly RunwayProjectionPoint[];
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  period: DashboardPeriod;
  currency?: string;
  privacyMask?: boolean;
  onAddSnapshot?: () => void;
  onOpenBreakdown?: () => void;
}

interface SeriesPoint {
  yearMonth: string;
  value: number;
  isProjection: boolean;
}

const DEFAULT_CHART_WIDTH = 680;
const CHART_HEIGHT = 224;
const PAD_X = 20;
const PAD_TOP = 24;
const PAD_BOTTOM = 30;

export const BalanceTrendWidget: React.FC<BalanceTrendWidgetProps> = ({
  timeline,
  projection12m,
  accounts,
  holdings,
  accountSnapshots,
  holdingSnapshots,
  period,
  currency = '€',
  privacyMask = false,
  onAddSnapshot,
  onOpenBreakdown,
}) => {
  const uid = useId().replace(/:/g, '');
  const gradId = `balanceTrendGrad-${uid}`;
  const [filter, setFilter] = useState<BalanceTrendFilter>('net_worth');
  const [showProjection, setShowProjection] = useState(false);
  const [chartWidth, setChartWidth] = useState(DEFAULT_CHART_WIDTH);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w >= 200) setChartWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isCompact = chartWidth < 460;
  const effectiveHeight = isCompact ? 176 : CHART_HEIGHT;
  const padX = isCompact ? 12 : PAD_X;

  const portfolioGroups = useMemo(() => {
    const groups = new Set<string>();
    for (const h of holdings) {
      if (h.deleted_at_ms === null && h.is_archived === 0) {
        groups.add(h.portfolio_group?.trim() || 'Core Portfolio');
      }
    }
    return Array.from(groups).sort((a, b) => a.localeCompare(b));
  }, [holdings]);

  useEffect(() => {
    if (filter.startsWith('portfolio:')) {
      const targetGroup = filter.replace(/^portfolio:/, '');
      if (!portfolioGroups.includes(targetGroup)) {
        setFilter('net_worth');
      }
    }
  }, [filter, portfolioGroups]);

  // Filter timeline to selected period window
  const periodTimeline = useMemo(() => {
    if (timeline.length === 0) return [];
    if (period.mode === 'year') {
      const filtered = timeline.filter((p) => p.yearMonth.startsWith(`${period.year}-`));
      return filtered.length > 0 ? filtered : timeline.slice(-12);
    }
    if (period.mode === 'month') {
      let end = -1;
      for (let i = 0; i < timeline.length; i++) {
        if (timeline[i].yearMonth <= period.yearMonth) {
          end = i + 1;
        }
      }
      if (end === -1) end = timeline.length;
      return timeline.slice(Math.max(0, end - 12), end);
    }
    return timeline;
  }, [timeline, period]);

  const now = new Date();
  const currentLocalYear = String(now.getFullYear());
  const currentLocalYm = `${currentLocalYear}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const isHistoricalPeriod =
    (period.mode === 'month' && period.yearMonth < currentLocalYm) ||
    (period.mode === 'year' && period.year < currentLocalYear);

  const series = useMemo<SeriesPoint[]>(() => {
    const base: SeriesPoint[] = periodTimeline.map((pt) => {
      if (filter === 'net_worth') {
        return { yearMonth: pt.yearMonth, value: pt.totalNetWorth, isProjection: false };
      }
      if (filter === 'bank_cash') {
        return { yearMonth: pt.yearMonth, value: pt.totalLiquidity, isProjection: false };
      }
      if (filter === 'portfolios') {
        return { yearMonth: pt.yearMonth, value: pt.totalStocks, isProjection: false };
      }
      if (filter === 'other_assets') {
        return { yearMonth: pt.yearMonth, value: pt.totalOtherAssets, isProjection: false };
      }
      if (filter === 'liabilities') {
        return { yearMonth: pt.yearMonth, value: pt.totalLiabilities, isProjection: false };
      }
      const targetGroup = filter.replace(/^portfolio:/, '');
      const w = computeWealthSnapshot({
        accounts,
        holdings,
        accountSnapshots,
        holdingSnapshots,
        yearMonth: pt.yearMonth,
      });
      const pg = w.byPortfolioGroup.find((g) => g.portfolioGroup === targetGroup);
      return {
        yearMonth: pt.yearMonth,
        value: pg ? pg.value : 0,
        isProjection: false,
      };
    });

    if (
      !isHistoricalPeriod &&
      showProjection &&
      filter === 'net_worth' &&
      projection12m.length > 0 &&
      base.length > 0
    ) {
      return [
        ...base,
        ...projection12m.map((p) => ({
          yearMonth: p.yearMonth,
          value: p.projectedNetWorth,
          isProjection: true,
        })),
      ];
    }

    return base;
  }, [
    periodTimeline,
    filter,
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots,
    isHistoricalPeriod,
    showProjection,
    projection12m,
  ]);

  const historySeries = useMemo(
    () => series.filter((s) => !s.isProjection),
    [series],
  );

  const { linePath, areaPath, projPath, coords, minIdx, maxIdx, gridLines } = useMemo(() => {
    if (series.length === 0) {
      return {
        linePath: '',
        areaPath: '',
        projPath: '',
        coords: [],
        minIdx: -1,
        maxIdx: -1,
        gridLines: [] as Array<{ y: number; value: number }>,
      };
    }

    let minV = Infinity;
    let maxV = -Infinity;
    let minI = 0;
    let maxI = 0;
    for (let i = 0; i < series.length; i++) {
      const v = series[i].value;
      if (v < minV) {
        minV = v;
        minI = i;
      }
      if (v > maxV) {
        maxV = v;
        maxI = i;
      }
    }
    const padRange = maxV === minV ? Math.max(100, Math.abs(maxV) * 0.1) : (maxV - minV) * 0.12;
    const lo = minV - padRange;
    const hi = maxV + padRange;
    const span = Math.max(1, hi - lo);

    const innerW = chartWidth - padX * 2;
    const innerH = effectiveHeight - PAD_TOP - PAD_BOTTOM;

    const mapped = series.map((pt, i) => {
      const x =
        series.length === 1
          ? padX + innerW / 2
          : padX + (i / (series.length - 1)) * innerW;
      const y = PAD_TOP + innerH - ((pt.value - lo) / span) * innerH;
      return { pt, x, y };
    });

    const hist = mapped.filter((m) => !m.pt.isProjection);
    const proj = mapped.filter((m) => m.pt.isProjection);

    const histPath = hist
      .map((m, idx) => `${idx === 0 ? 'M' : 'L'} ${m.x.toFixed(1)} ${m.y.toFixed(1)}`)
      .join(' ');
    const area =
      hist.length > 1
        ? `${histPath} L ${hist[hist.length - 1].x.toFixed(1)} ${(PAD_TOP + innerH).toFixed(1)} L ${hist[0].x.toFixed(1)} ${(PAD_TOP + innerH).toFixed(1)} Z`
        : '';

    const projStart = hist.length > 0 && proj.length > 0 ? [hist[hist.length - 1], ...proj] : [];
    const projLine = projStart
      .map((m, idx) => `${idx === 0 ? 'M' : 'L'} ${m.x.toFixed(1)} ${m.y.toFixed(1)}`)
      .join(' ');

    const gridLines = [
      { y: PAD_TOP, value: hi },
      { y: PAD_TOP + innerH / 2, value: (hi + lo) / 2 },
      { y: PAD_TOP + innerH, value: lo },
    ];

    return {
      linePath: histPath,
      areaPath: area,
      projPath: projLine,
      coords: mapped,
      minIdx: minI,
      maxIdx: maxI,
      gridLines,
    };
  }, [series, chartWidth, effectiveHeight, padX]);

  const periodKey =
    period.mode === 'month'
      ? `m:${period.yearMonth}`
      : period.mode === 'year'
        ? `y:${period.year}`
        : 'all';
  const pointXs = useMemo(() => coords.map((c) => c.x), [coords]);
  const {
    svgRef,
    activeIndex: hoveredIdx,
    setActiveIndex: setHoveredIdx,
    svgHandlers,
  } = useSvgChartScrub({
    pointXs,
    viewBoxWidth: chartWidth,
    viewBoxHeight: effectiveHeight,
    resetKey: `${periodKey}:${filter}:${showProjection ? '1' : '0'}:${chartWidth}`,
  });

  const latestPoint =
    historySeries.length > 0 ? historySeries[historySeries.length - 1] : null;
  const activeIdx =
    hoveredIdx !== null && series[hoveredIdx]
      ? hoveredIdx
      : historySeries.length - 1;
  const activePoint =
    activeIdx >= 0 && series[activeIdx] ? series[activeIdx] : latestPoint;
  const previousPoint =
    activeIdx > 0 && series[activeIdx - 1] ? series[activeIdx - 1] : null;

  const deltaValue =
    activePoint && !activePoint.isProjection && previousPoint
      ? activePoint.value - previousPoint.value
      : null;
  const deltaPct =
    deltaValue !== null && previousPoint && previousPoint.value !== 0
      ? (deltaValue / Math.abs(previousPoint.value)) * 100
      : null;

  const filterLabel =
    filter === 'net_worth'
      ? 'Total Net Worth'
      : filter === 'bank_cash'
        ? 'Bank & Cash'
        : filter === 'portfolios'
          ? 'Portfolios'
          : filter === 'other_assets'
            ? 'Other Assets'
            : filter === 'liabilities'
              ? 'Liabilities'
              : filter.replace(/^portfolio:/, '');

  const isPositiveDelta =
    filter === 'liabilities'
      ? (deltaValue ?? 0) <= 0
      : (deltaValue ?? 0) >= 0;

  const maxLabels = isCompact ? 4 : 6;
  const labelStep = coords.length <= maxLabels ? 1 : Math.ceil(coords.length / maxLabels);

  return (
    <Card padding="none" className="p-4 sm:p-6" data-testid="widget-balance-trend">
      <div className="flex items-start justify-between gap-2 mb-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as BalanceTrendFilter)}
              aria-label="Balance trend series filter"
              data-testid="balance-trend-filter"
              className="text-xs font-medium rounded-full px-3 py-1 bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-ink-dark cursor-pointer"
            >
              <option value="net_worth">Total Net Worth</option>
              <option value="bank_cash">Bank & Cash</option>
              <option value="portfolios">Portfolios</option>
              <option value="other_assets">Other Assets</option>
              <option value="liabilities">Liabilities</option>
              {portfolioGroups.map((pg) => (
                <option key={pg} value={`portfolio:${pg}`}>
                  Portfolio: {pg}
                </option>
              ))}
            </select>
            {activePoint ? (
              <span className="hidden sm:inline text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                {`${activePoint.yearMonth}${activePoint.isProjection ? ' · Projected' : ''}`}
              </span>
            ) : null}
          </div>
          {activePoint ? (
            <span className="block sm:hidden mt-1 text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
              {`${activePoint.yearMonth}${activePoint.isProjection ? ' · Projected' : ''}`}
            </span>
          ) : null}

          <div className="mt-2 flex flex-wrap items-baseline gap-2.5">
            {onOpenBreakdown ? (
              <button
                type="button"
                onClick={onOpenBreakdown}
                data-testid="balance-trend-hero-trigger"
                aria-label="Open Net Worth breakdown"
                title="Open Net Worth breakdown"
                className="text-left rounded-xl -mx-1 px-1 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                {privacyMask ? (
                  <span className="text-3xl sm:text-[38px] leading-[1.08] font-bold kpi-figure">
                    {currency}••••
                  </span>
                ) : (
                  <TabularAmount
                    amount={activePoint?.value ?? 0}
                    currency={currency}
                    mutedDecimals
                    className="text-3xl sm:text-[38px] leading-[1.08] font-bold kpi-figure"
                  />
                )}
              </button>
            ) : privacyMask ? (
              <span className="text-3xl sm:text-[38px] leading-[1.08] font-bold kpi-figure">
                {currency}••••
              </span>
            ) : (
              <TabularAmount
                amount={activePoint?.value ?? 0}
                currency={currency}
                mutedDecimals
                className="text-3xl sm:text-[38px] leading-[1.08] font-bold kpi-figure"
              />
            )}

            {deltaValue !== null && !activePoint?.isProjection ? (
              <PillBadge
                variant={isPositiveDelta ? 'mint' : 'coral'}
                icon={
                  isPositiveDelta ? (
                    <TrendingUp className="w-3 h-3" />
                  ) : (
                    <TrendingDown className="w-3 h-3" />
                  )
                }
              >
                <span className="tabular-nums">
                  {privacyMask ? `${currency}••••` : (
                    <TabularAmount
                      amount={deltaValue}
                      currency={currency}
                      decimals={0}
                      showSign
                    />
                  )}{' '}
                  ({formatPctDelta(deltaPct)}) vs prev
                </span>
              </PillBadge>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isHistoricalPeriod && filter === 'net_worth' && projection12m.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowProjection((v) => !v)}
              title="12-month projected Net Worth (trailing savings + 5% real return)"
              className={[
                'text-xs font-medium px-3 py-1.5 rounded-full transition-colors cursor-pointer hidden sm:inline-flex',
                showProjection
                  ? 'bg-surface-elevated-light dark:bg-surface-elevated-dark text-ink-light dark:text-ink-dark font-semibold'
                  : 'bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
              ].join(' ')}
            >
              12M projection
            </button>
          ) : null}
          {onOpenBreakdown ? (
            <button
              type="button"
              onClick={onOpenBreakdown}
              data-testid="balance-trend-breakdown-btn"
              aria-label="Open Net Worth breakdown"
              title="View asset class breakdown & Saved vs. Grown"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sage-mint/14 text-pine-text text-xs font-semibold hover:bg-sage-mint/22 active:scale-[0.98] transition-all ease-snappy cursor-pointer"
            >
              <ChartColumnStacked className="w-3.5 h-3.5 shrink-0" />
              <span>Breakdown</span>
            </button>
          ) : null}
        </div>
      </div>

      {!isHistoricalPeriod && filter === 'net_worth' && projection12m.length > 0 ? (
        <div className="mb-2 sm:hidden">
          <button
            type="button"
            onClick={() => setShowProjection((v) => !v)}
            title="12-month projected Net Worth (trailing savings + 5% real return)"
            className={[
              'text-xs font-medium px-3 py-1 rounded-full transition-colors cursor-pointer',
              showProjection
                ? 'bg-surface-elevated-light dark:bg-surface-elevated-dark text-ink-light dark:text-ink-dark font-semibold'
                : 'bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
            ].join(' ')}
          >
            12M projection
          </button>
        </div>
      ) : null}

      <div ref={chartContainerRef} className="w-full pt-1">
      {series.length === 0 ? (
        <div className="h-44 flex flex-col items-center justify-center text-center gap-2 rounded-2xl bg-surface-muted-light/50 dark:bg-surface-muted-dark/40 p-4">
          <p className="text-sm font-medium text-ink-light dark:text-ink-dark">
            No monthly snapshots yet
          </p>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark max-w-sm">
            Record your first monthly check-in in Snapshots to track net worth and asset growth over time.
          </p>
          {onAddSnapshot ? (
            <button
              type="button"
              onClick={onAddSnapshot}
              className="mt-1 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-pine text-white hover:bg-pine-deep cursor-pointer"
            >
              Open Snapshots
            </button>
          ) : null}
        </div>
      ) : (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${chartWidth} ${effectiveHeight}`}
          className="w-full h-auto overflow-visible select-none touch-pan-y cursor-crosshair"
          role="img"
          aria-label={`${filterLabel} balance trend chart`}
          {...svgHandlers}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                stopColor={filter === 'liabilities' ? '#E57373' : '#34B37E'}
                stopOpacity={0.24}
              />
              <stop
                offset="65%"
                stopColor={filter === 'liabilities' ? '#E57373' : '#34B37E'}
                stopOpacity={0.05}
              />
              <stop
                offset="100%"
                stopColor={filter === 'liabilities' ? '#E57373' : '#34B37E'}
                stopOpacity={0}
              />
            </linearGradient>
          </defs>

          {gridLines.map((gl, idx) => {
            const abs = Math.abs(gl.value);
            const sign = gl.value < 0 ? '-' : '';
            const compact =
              abs >= 1_000_000
                ? `${sign}${currency}${(abs / 1_000_000).toFixed(1)}M`
                : abs >= 1_000
                  ? `${sign}${currency}${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}k`
                  : `${sign}${currency}${Math.round(abs)}`;
            const isEdge = idx === 0 || idx === gridLines.length - 1;
            return (
              <g key={`bt-grid-${idx}`} className="pointer-events-none">
                <line
                  x1={padX}
                  y1={gl.y}
                  x2={chartWidth - padX}
                  y2={gl.y}
                  stroke="currentColor"
                  strokeWidth={1}
                  className="text-black/[0.045] dark:text-white/[0.055]"
                />
                {isEdge && (
                  <text
                    x={chartWidth - padX}
                    y={gl.y - 4}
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

          {areaPath ? <path d={areaPath} fill={`url(#${gradId})`} /> : null}

          {linePath ? (
            <path
              d={linePath}
              fill="none"
              stroke={filter === 'liabilities' ? '#E57373' : '#34B37E'}
              strokeWidth={2.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {projPath ? (
            <path
              d={projPath}
              fill="none"
              stroke="#6089A8"
              strokeWidth={2}
              strokeDasharray="5 4"
              strokeLinecap="round"
            />
          ) : null}

          {/* Single-point dot */}
          {coords.length === 1 && hoveredIdx === null ? (
            <circle
              cx={coords[0].x}
              cy={coords[0].y}
              r={4.5}
              fill={filter === 'liabilities' ? '#E57373' : '#34B37E'}
              className="stroke-surface-light dark:stroke-surface-dark"
              strokeWidth={2}
              data-testid="single-point-dot"
            />
          ) : null}

          {/* Peak & dip milestone dots */}
          {coords.length > 2 && maxIdx >= 0 && coords[maxIdx] ? (
            <circle
              cx={coords[maxIdx].x}
              cy={coords[maxIdx].y}
              r={3.5}
              fill={filter === 'liabilities' ? '#E57373' : '#34B37E'}
              className="stroke-surface-light dark:stroke-surface-dark"
              strokeWidth={1.75}
              data-testid="balance-trend-max-dot"
            />
          ) : null}
          {coords.length > 2 && minIdx >= 0 && minIdx !== maxIdx && coords[minIdx] ? (
            <circle
              cx={coords[minIdx].x}
              cy={coords[minIdx].y}
              r={3.5}
              fill={filter === 'liabilities' ? '#2D7A59' : '#E6A23C'}
              className="stroke-surface-light dark:stroke-surface-dark"
              strokeWidth={1.75}
              data-testid="balance-trend-min-dot"
            />
          ) : null}

          {hoveredIdx !== null && coords[hoveredIdx] ? (
            <g>
              <line
                x1={coords[hoveredIdx].x}
                y1={PAD_TOP}
                x2={coords[hoveredIdx].x}
                y2={effectiveHeight - PAD_BOTTOM}
                stroke="currentColor"
                strokeOpacity={0.16}
                strokeDasharray="2 3"
              />
              <circle
                cx={coords[hoveredIdx].x}
                cy={coords[hoveredIdx].y}
                r={5}
                fill={
                  coords[hoveredIdx].pt.isProjection
                    ? '#6089A8'
                    : filter === 'liabilities'
                      ? '#E57373'
                      : '#34B37E'
                }
                className="stroke-surface-light dark:stroke-surface-dark"
                strokeWidth={2}
              />
            </g>
          ) : null}

          {coords.map((c, idx) => {
            const slotW = (chartWidth - padX * 2) / Math.max(1, coords.length);
            const showLabel =
              idx === coords.length - 1 ||
              (idx % labelStep === 0 &&
                (labelStep === 1 || coords.length - 1 - idx > labelStep / 2));
            const textAnchor =
              coords.length === 1
                ? 'middle'
                : idx === 0
                  ? 'start'
                  : idx === coords.length - 1
                    ? 'end'
                    : 'middle';
            return (
              <g
                key={`${c.pt.yearMonth}-${idx}`}
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(hoveredIdx === idx ? null : idx)}
                className="cursor-crosshair"
              >
                <rect
                  x={c.x - slotW / 2}
                  y={PAD_TOP}
                  width={slotW}
                  height={effectiveHeight - PAD_TOP - PAD_BOTTOM}
                  fill="transparent"
                />
                {showLabel ? (
                  <text
                    x={c.x}
                    y={effectiveHeight - 8}
                    textAnchor={textAnchor}
                    fontSize="10.5"
                    fillOpacity={0.65}
                    className="fill-ink-muted-light dark:fill-ink-muted-dark tabular-nums"
                  >
                    {c.pt.yearMonth.slice(2)}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      )}
      </div>
    </Card>
  );
};
