import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { NetWorthTimelinePoint } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';

export type PortfolioRange = '12M' | '24M' | 'All';
export type PortfolioColumnMode = 'stacked' | 'grouped';

export interface PortfolioColumnsChartProps {
  timeline: readonly NetWorthTimelinePoint[];
  currency: string;
  privacyMask?: boolean;
  height?: number;
  className?: string;
}

const DEFAULT_CHART_WIDTH = 640;
const PAD_X = 16;
const PAD_TOP = 18;
const PAD_BOTTOM = 24;

const ETF_COLOR = '#2D7A59';
const CASH_COLOR = '#6089A8';

export const PortfolioColumnsChart: React.FC<PortfolioColumnsChartProps> = ({
  timeline,
  currency = '€',
  privacyMask = false,
  height = 240,
  className = '',
}) => {
  const [range, setRange] = useState<PortfolioRange>('12M');
  const [mode, setMode] = useState<PortfolioColumnMode>('stacked');
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(DEFAULT_CHART_WIDTH);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const visible = useMemo(() => {
    if (timeline.length === 0) return [];
    if (range === '12M') return timeline.slice(-12);
    if (range === '24M') return timeline.slice(-24);
    return timeline;
  }, [timeline, range]);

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

  const { maxVal, columns } = useMemo(() => {
    if (visible.length === 0) {
      return { maxVal: 1, columns: [] };
    }

    let max = 0;
    for (const p of visible) {
      const stocks = Math.max(0, p.totalStocks);
      const cash = Math.max(0, p.totalLiquidity);
      const candidate = mode === 'stacked' ? stocks + cash : Math.max(stocks, cash);
      if (candidate > max) max = candidate;
    }
    if (max <= 0) max = 100;

    const innerW = chartWidth - PAD_X * 2;
    const innerH = height - PAD_TOP - PAD_BOTTOM;
    const slotW = innerW / visible.length;

    const stackedW = Math.min(28, Math.max(6, slotW * 0.56));
    const groupedBarW = Math.min(16, Math.max(4, slotW * 0.32));
    const groupedGap = Math.max(2, groupedBarW * 0.22);

    const mapped = visible.map((p, i) => {
      const centerX = PAD_X + i * slotW + slotW / 2;
      const stocks = Math.max(0, p.totalStocks);
      const cash = Math.max(0, p.totalLiquidity);

      const etfH = (stocks / max) * innerH;
      const cashH = (cash / max) * innerH;
      const baselineY = PAD_TOP + innerH;

      // Stacked: Cash sits at bottom, ETFs stack on top
      const stackedCashY = baselineY - cashH;
      const stackedEtfY = stackedCashY - etfH;

      // Grouped: ETFs on left, Cash on right
      const groupedEtfX = centerX - groupedBarW - groupedGap / 2;
      const groupedCashX = centerX + groupedGap / 2;
      const groupedEtfY = baselineY - etfH;
      const groupedCashY = baselineY - cashH;

      return {
        point: p,
        centerX,
        slotW,
        stackedW,
        stackedX: centerX - stackedW / 2,
        stackedCashY,
        cashH,
        stackedEtfY,
        etfH,
        groupedBarW,
        groupedEtfX,
        groupedCashX,
        groupedEtfY,
        groupedCashY,
      };
    });

    return { maxVal: max, columns: mapped };
  }, [visible, mode, height, chartWidth]);

  const activePoint =
    activeIdx !== null && columns[activeIdx]
      ? columns[activeIdx].point
      : visible.length > 0
        ? visible[visible.length - 1]
        : null;

  const activeCol =
    activeIdx !== null && columns[activeIdx] ? columns[activeIdx] : null;

  const labelStep =
    visible.length <= 12 ? 1 : visible.length <= 24 ? 2 : Math.ceil(visible.length / 12);

  return (
    <div className={['w-full select-none', className].filter(Boolean).join(' ')}>
      {/* Controls & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: ETF_COLOR }}
            />
            <span>ETFs</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: CASH_COLOR }}
            />
            <span>Cash</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Range selector */}
          <div className="inline-flex items-center rounded-full bg-surface-muted-light dark:bg-surface-muted-dark p-0.5 border border-black/[0.06] dark:border-white/[0.08]">
            {(['12M', '24M', 'All'] as const).map((r) => {
              const isSelected = range === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRange(r);
                    setActiveIdx(null);
                  }}
                  className={[
                    'rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors cursor-pointer',
                    isSelected
                      ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                      : 'text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
                  ].join(' ')}
                >
                  {r}
                </button>
              );
            })}
          </div>

          {/* Stacked vs Grouped toggle */}
          <div className="inline-flex items-center rounded-full bg-surface-muted-light dark:bg-surface-muted-dark p-0.5 border border-black/[0.06] dark:border-white/[0.08]">
            {(['stacked', 'grouped'] as const).map((m) => {
              const isSelected = mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={[
                    'rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors cursor-pointer',
                    isSelected
                      ? 'bg-sage-mint/18 text-[#1F5C42] dark:bg-sage-mint/25 dark:text-[#4EB889]'
                      : 'text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
                  ].join(' ')}
                >
                  {m === 'stacked' ? 'Stacked' : 'Grouped'}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Interactive Tooltip / Active Readout */}
      {activePoint ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.05] dark:border-white/[0.06] px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-ink-light dark:text-ink-dark tabular-nums">
              {activePoint.yearMonth}
            </span>
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Net Worth
            </span>
            {privacyMask ? (
              <span className="font-semibold tabular-nums text-ink-light dark:text-ink-dark">
                ••••
              </span>
            ) : (
              <TabularAmount
                amount={activePoint.totalNetWorth}
                currency={currency}
                decimals={0}
                className="font-semibold text-ink-light dark:text-ink-dark"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: ETF_COLOR }}
              />
              <span className="text-ink-muted-light dark:text-ink-muted-dark">
                ETFs
              </span>
              {privacyMask ? (
                <span className="font-semibold text-[#1F5C42] dark:text-[#4EB889]">
                  ••••
                </span>
              ) : (
                <TabularAmount
                  amount={activePoint.totalStocks}
                  currency={currency}
                  decimals={0}
                  className="font-semibold text-[#1F5C42] dark:text-[#4EB889]"
                />
              )}
              <span className="text-ink-muted-light dark:text-ink-muted-dark">
                ({activePoint.stocksPct.toFixed(0)}%)
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: CASH_COLOR }}
              />
              <span className="text-ink-muted-light dark:text-ink-muted-dark">
                Cash
              </span>
              {privacyMask ? (
                <span className="font-semibold text-[#4959B8] dark:text-[#B5C0FF]">
                  ••••
                </span>
              ) : (
                <TabularAmount
                  amount={activePoint.totalLiquidity}
                  currency={currency}
                  decimals={0}
                  className="font-semibold text-[#4959B8] dark:text-[#B5C0FF]"
                />
              )}
              <span className="text-ink-muted-light dark:text-ink-muted-dark">
                ({activePoint.liquidityPct.toFixed(0)}%)
              </span>
            </span>
          </div>
        </div>
      ) : null}

      {/* SVG Canvas */}
      {columns.length === 0 ? (
        <div className="flex items-center justify-center rounded-xl border border-dashed border-black/[0.08] dark:border-white/[0.1] py-12 text-xs text-ink-muted-light dark:text-ink-muted-dark">
          No snapshot data yet
        </div>
      ) : (
        <div ref={containerRef} className="relative w-full">
          <svg
            viewBox={`0 0 ${chartWidth} ${height}`}
            className="w-full overflow-visible"
            style={{ height }}
            onMouseLeave={() => setActiveIdx(null)}
            onPointerCancel={() => setActiveIdx(null)}
            role="img"
            aria-label="Monthly Cash vs ETFs portfolio chart"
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

            {/* Columns */}
            {columns.map((col, i) => {
              const isActive = activeIdx === i;
              const isDimmed = activeIdx !== null && !isActive;

              return (
                <g
                  key={col.point.yearMonth}
                  onMouseEnter={() => setActiveIdx(i)}
                  onClick={() => setActiveIdx(activeIdx === i ? null : i)}
                  className="cursor-pointer"
                >
                  {/* Hit target & hover highlight */}
                  <rect
                    x={col.centerX - col.slotW / 2}
                    y={PAD_TOP}
                    width={col.slotW}
                    height={height - PAD_TOP - PAD_BOTTOM}
                    rx={6}
                    fill="currentColor"
                    fillOpacity={isActive ? 0.05 : 0}
                  />

                  {mode === 'stacked' ? (
                    <>
                      {/* Cash bottom segment */}
                      {col.cashH > 0 ? (
                        <rect
                          x={col.stackedX}
                          y={col.stackedCashY}
                          width={col.stackedW}
                          height={Math.max(1, col.cashH)}
                          rx={col.etfH <= 0 ? 4 : 0}
                          fill={CASH_COLOR}
                          fillOpacity={isDimmed ? 0.45 : 0.9}
                        />
                      ) : null}
                      {/* ETFs top segment */}
                      {col.etfH > 0 ? (
                        <rect
                          x={col.stackedX}
                          y={col.stackedEtfY}
                          width={col.stackedW}
                          height={Math.max(1, col.etfH)}
                          rx={4}
                          fill={ETF_COLOR}
                          fillOpacity={isDimmed ? 0.45 : 0.92}
                        />
                      ) : null}
                    </>
                  ) : (
                    <>
                      {/* ETFs column */}
                      {col.etfH > 0 ? (
                        <rect
                          x={col.groupedEtfX}
                          y={col.groupedEtfY}
                          width={col.groupedBarW}
                          height={Math.max(1, col.etfH)}
                          rx={4}
                          fill={ETF_COLOR}
                          fillOpacity={isDimmed ? 0.45 : 0.92}
                        />
                      ) : null}
                      {/* Cash column */}
                      {col.cashH > 0 ? (
                        <rect
                          x={col.groupedCashX}
                          y={col.groupedCashY}
                          width={col.groupedBarW}
                          height={Math.max(1, col.cashH)}
                          rx={4}
                          fill={CASH_COLOR}
                          fillOpacity={isDimmed ? 0.45 : 0.9}
                        />
                      ) : null}
                    </>
                  )}

                  {i % labelStep === 0 ? (
                    <text
                      x={col.centerX}
                      y={height - 6}
                      textAnchor="middle"
                      fontSize={9.5}
                      fill="currentColor"
                      fillOpacity={isActive ? 0.9 : 0.45}
                    >
                      {col.point.yearMonth.slice(2)}
                    </text>
                  ) : null}
                </g>
              );
            })}

            {/* Active crosshair line */}
            {activeCol ? (
              <line
                x1={activeCol.centerX}
                y1={PAD_TOP}
                x2={activeCol.centerX}
                y2={height - PAD_BOTTOM}
                stroke="currentColor"
                strokeOpacity={0.18}
                strokeDasharray="3 3"
                strokeWidth={1}
                className="pointer-events-none"
              />
            ) : null}

            {/* Max scale label */}
            <text
              x={PAD_X}
              y={11}
              fontSize={9.5}
              fill="currentColor"
              fillOpacity={0.4}
            >
              {privacyMask
                ? '••••'
                : `${currency}${Math.round(maxVal).toLocaleString('en-US')}`}
            </text>
          </svg>
        </div>
      )}
    </div>
  );
};
