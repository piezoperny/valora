import React, { useMemo, useRef, useState } from 'react';
import type {
  PortfolioPerformancePoint,
  PortfolioPerformanceRange,
} from '../../domain/portfolio';
import { Card } from '../ui/Card';
import { PillBadge } from '../ui/PillBadge';
import { SegmentedControl } from '../ui/SegmentedControl';
import { TabularAmount } from '../ui/TabularAmount';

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

const CHART_WIDTH = 680;
const PAD_X = 16;
const PAD_TOP = 18;
const PAD_BOTTOM = 24;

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
  const svgRef = useRef<SVGSVGElement | null>(null);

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
    if (!firstPoint || firstPoint.marketValue <= 0) return 0;
    return (periodGain / firstPoint.marketValue) * 100;
  }, [firstPoint, periodGain]);

  const unrealizedGainPct = useMemo(() => {
    if (!displayPoint || displayPoint.netInvested <= 0) return 0;
    return (displayPoint.unrealizedGain / displayPoint.netInvested) * 100;
  }, [displayPoint]);

  const chartGeometry = useMemo(() => {
    if (series.length === 0) return null;
    const plotW = CHART_WIDTH - PAD_X * 2;
    const plotH = height - PAD_TOP - PAD_BOTTOM;

    const values =
      mode === 'value'
        ? series.flatMap((p) => [p.marketValue, p.netInvested])
        : [...series.map((p) => p.twrPct), 0];

    let minVal = Math.min(...values);
    let maxVal = Math.max(...values);
    if (minVal === maxVal) {
      minVal -= 1;
      maxVal += 1;
    }
    const pad = (maxVal - minVal) * 0.08;
    minVal -= pad;
    maxVal += pad;

    const toX = (i: number) =>
      series.length === 1
        ? PAD_X + plotW / 2
        : PAD_X + (i / (series.length - 1)) * plotW;

    const toY = (v: number) =>
      PAD_TOP + plotH - ((v - minVal) / (maxVal - minVal)) * plotH;

    const mainPts = series.map((p, i) => ({
      x: toX(i),
      y: toY(mode === 'value' ? p.marketValue : p.twrPct),
      point: p,
    }));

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
        const y = toY(p.netInvested);
        if (i === 0) {
          parts.push(`M ${x.toFixed(1)} ${y.toFixed(1)}`);
        } else {
          const prevY = toY(series[i - 1].netInvested);
          parts.push(`L ${x.toFixed(1)} ${prevY.toFixed(1)}`);
          parts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
        }
      });
      investedStepPath = parts.join(' ');
    }

    return {
      mainPts,
      mainPath,
      areaPath,
      investedStepPath,
      zeroY: toY(0),
      baselineY,
    };
  }, [series, mode, height]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current || series.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * CHART_WIDTH;
    const plotW = CHART_WIDTH - PAD_X * 2;
    const ratio = Math.max(0, Math.min(1, (relX - PAD_X) / plotW));
    const idx = Math.round(ratio * (series.length - 1));
    setActiveIndex(idx);
  };

  const activePt =
    activeIndex !== null && chartGeometry?.mainPts[activeIndex]
      ? chartGeometry.mainPts[activeIndex]
      : null;

  return (
    <Card padding="lg" className={className}>
      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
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
          className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] p-1"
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
                  'px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer',
                  active
                    ? 'bg-[#2D7A59] text-white shadow-sm'
                    : 'text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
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
        <div className="flex flex-wrap items-baseline gap-3">
          <TabularAmount
            amount={displayPoint?.marketValue ?? 0}
            currency={currency}
            privacyMask={privacyMask}
            className="text-2xl sm:text-3xl font-bold text-[#111312] dark:text-[#FAF8F5]"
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

        {/* Secondary Metrics Row */}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-ink-muted-light dark:text-ink-muted-dark">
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
                    ? 'text-[#2D7A59] dark:text-[#48A87E]'
                    : 'text-[#C84B31] dark:text-[#E56B52]',
                ].join(' ')}
              >
                ({unrealizedGainPct >= 0 ? '+' : ''}
                {unrealizedGainPct.toFixed(2)}%)
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span>Time-weighted return</span>
            <span
              className={[
                'tabular-nums font-semibold',
                (displayPoint?.twrPct ?? 0) >= 0
                  ? 'text-[#2D7A59] dark:text-[#48A87E]'
                  : 'text-[#C84B31] dark:text-[#E56B52]',
              ].join(' ')}
            >
              {privacyMask
                ? '••••'
                : `${(displayPoint?.twrPct ?? 0) >= 0 ? '+' : ''}${(displayPoint?.twrPct ?? 0).toFixed(2)}%`}
            </span>
          </div>
        </div>
      </div>

      {/* Scrubbable SVG Chart */}
      {series.length === 0 || !chartGeometry ? (
        <div
          className="flex items-center justify-center rounded-2xl border border-dashed border-black/10 dark:border-white/10 text-xs text-ink-muted-light dark:text-ink-muted-dark"
          style={{ height }}
        >
          No portfolio snapshot history in this range yet.
        </div>
      ) : (
        <div>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${CHART_WIDTH} ${height}`}
            className="w-full overflow-visible touch-none select-none cursor-crosshair"
            style={{ height }}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setActiveIndex(null)}
            role="img"
            aria-label={
              mode === 'value'
                ? 'Portfolio market value vs net invested chart'
                : 'Portfolio time-weighted return percentage chart'
            }
          >
            <defs>
              <linearGradient
                id="portfolioPineGradient"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor="#2D7A59" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#2D7A59" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {mode === 'return' && (
              <line
                x1={PAD_X}
                y1={chartGeometry.zeroY}
                x2={CHART_WIDTH - PAD_X}
                y2={chartGeometry.zeroY}
                stroke="currentColor"
                strokeOpacity="0.2"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
            )}

            {mode === 'value' && chartGeometry.areaPath && (
              <path
                d={chartGeometry.areaPath}
                fill="url(#portfolioPineGradient)"
              />
            )}

            {mode === 'value' && chartGeometry.investedStepPath && (
              <path
                d={chartGeometry.investedStepPath}
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.38"
                strokeDasharray="4 4"
                strokeWidth="1.5"
              />
            )}

            <path
              d={chartGeometry.mainPath}
              fill="none"
              stroke="#2D7A59"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {activePt && (
              <>
                <line
                  x1={activePt.x}
                  y1={PAD_TOP}
                  x2={activePt.x}
                  y2={height - PAD_BOTTOM}
                  stroke="#2D7A59"
                  strokeOpacity="0.35"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <circle
                  cx={activePt.x}
                  cy={activePt.y}
                  r="4.5"
                  fill="#2D7A59"
                  stroke="#FAF8F5"
                  strokeWidth="2"
                />
              </>
            )}

            {/* X-axis start/end labels */}
            <text
              x={PAD_X}
              y={height - 4}
              fontSize="10"
              fill="currentColor"
              opacity="0.55"
              className="tabular-nums"
            >
              {formatPeriodLabel(series[0].period)}
            </text>
            {series.length > 1 && (
              <text
                x={CHART_WIDTH - PAD_X}
                y={height - 4}
                textAnchor="end"
                fontSize="10"
                fill="currentColor"
                opacity="0.55"
                className="tabular-nums"
              >
                {formatPeriodLabel(series[series.length - 1].period)}
              </text>
            )}
          </svg>

          {mode === 'return' ? (
            <p className="mt-1.5 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              Return excludes buys and sells, so a purchase never shows as a jump.
            </p>
          ) : (
            <div className="mt-1.5 flex items-center gap-4 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#2D7A59]" />
                Market value
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3 border-t border-dashed border-current opacity-60" />
                Net invested
              </span>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};
