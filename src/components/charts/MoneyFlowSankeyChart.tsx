import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { PrimaryCategoryBreakdown } from '../../domain/analytics';
import {
  buildMoneyFlowSankey,
  computeSankeyLayout,
  type PositionedSankeyNode,
} from '../../domain/sankey';
import type { Category } from '../../types/models';
import { PillBadge, TabularAmount } from '../ui';
import { getCategoryColor } from '../ui/CategoryIcon';

export interface MoneyFlowSankeyChartProps {
  income: number;
  expenses: number;
  categories: readonly PrimaryCategoryBreakdown[];
  /** Gross ETF/holding purchases during the selected period */
  investedAmount?: number;
  /** Gross ETF/holding sale proceeds during the selected period */
  soldAmount?: number;
  categoryRecords?: readonly Category[];
  currency?: string;
  privacyMask?: boolean;
  onDrillDownCategory?: (category: string) => void;
}

function formatCompactMoney(
  amount: number,
  currency: string,
  privacyMask: boolean,
): string {
  if (privacyMask) return `${currency}••••`;
  const abs = Math.abs(amount);
  const rounded =
    abs >= 1000
      ? abs.toLocaleString('en-US', { maximumFractionDigits: 0 })
      : abs.toLocaleString('en-US', {
          minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
          maximumFractionDigits: 2,
        });
  return `${currency}${rounded}`;
}

function truncateLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) return label;
  return `${label.slice(0, maxChars - 1)}…`;
}

export const MoneyFlowSankeyChart: React.FC<MoneyFlowSankeyChartProps> = ({
  income,
  expenses,
  categories,
  investedAmount = 0,
  soldAmount = 0,
  categoryRecords = [],
  currency = '€',
  privacyMask = false,
  onDrillDownCategory,
}) => {
  const uid = useId().replace(/:/g, '');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [expandOther, setExpandOther] = useState(false);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [pinnedNodeId, setPinnedNodeId] = useState<string | null>(null);
  const [activeLinkId, setActiveLinkId] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setContainerWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isCompact = containerWidth > 0 && containerWidth < 520;
  const svgWidth = isCompact ? Math.max(320, containerWidth) : 760;

  const colorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categoryRecords) {
      if (c.deleted_at_ms !== null) continue;
      if (!map.has(c.primary_name)) {
        map.set(c.primary_name, c.color_hex);
      }
    }
    return map;
  }, [categoryRecords]);

  const data = useMemo(
    () =>
      buildMoneyFlowSankey({
        income,
        expenses,
        categories,
        investedAmount,
        soldAmount,
        expandOther,
        getCategoryColor: (primary) =>
          getCategoryColor(primary, colorMap.get(primary)),
      }),
    [income, expenses, categories, investedAmount, soldAmount, expandOther, colorMap],
  );

  const layout = useMemo(
    () =>
      computeSankeyLayout(data, {
        width: svgWidth,
        compact: isCompact,
        minHeight: isCompact ? 300 : 320,
        nodeWidth: isCompact ? 10 : 12,
        minLabelGap: 22,
      }),
    [data, svgWidth, isCompact],
  );

  const nodeById = useMemo(() => {
    const map = new Map<string, PositionedSankeyNode>();
    for (const n of layout.nodes) {
      map.set(n.id, n);
    }
    return map;
  }, [layout.nodes]);

  const effectiveNodeId = activeNodeId ?? pinnedNodeId;

  const activeSelection = useMemo(() => {
    if (effectiveNodeId) {
      const node = nodeById.get(effectiveNodeId);
      if (node) {
        return {
          label: node.label,
          kind: node.kind,
          categoryName: node.kind === 'category' ? node.label : null,
          amount: node.amount,
          color: node.color,
          shareOfTotalPct: node.shareOfTotalPct,
          shareOfExpensesPct: node.shareOfExpensesPct,
        };
      }
    }
    if (activeLinkId) {
      const link = layout.links.find((l) => l.id === activeLinkId);
      if (link) {
        const src = nodeById.get(link.sourceId);
        const tgt = nodeById.get(link.targetId);
        if (src && tgt) {
          return {
            label: `${src.label} → ${tgt.label}`,
            kind: tgt.kind,
            categoryName: tgt.kind === 'category' ? tgt.label : null,
            amount: link.amount,
            color: link.color,
            shareOfTotalPct:
              data.totalFlow > 0 ? (link.amount / data.totalFlow) * 100 : 0,
            shareOfExpensesPct:
              (tgt.kind === 'category' || tgt.kind === 'other_category') &&
              data.expenses > 0
                ? (link.amount / data.expenses) * 100
                : null,
          };
        }
      }
    }
    return null;
  }, [effectiveNodeId, activeLinkId, nodeById, layout.links, data.totalFlow, data.expenses]);

  const isHighlightedLink = (linkId: string, sourceId: string, targetId: string) => {
    if (!effectiveNodeId && !activeLinkId) return true;
    if (activeLinkId) return linkId === activeLinkId;
    return sourceId === effectiveNodeId || targetId === effectiveNodeId;
  };

  const isHighlightedNode = (nodeId: string) => {
    if (!effectiveNodeId && !activeLinkId) return true;
    if (effectiveNodeId) {
      if (nodeId === effectiveNodeId) return true;
      return layout.links.some(
        (l) =>
          (l.sourceId === effectiveNodeId && l.targetId === nodeId) ||
          (l.targetId === effectiveNodeId && l.sourceId === nodeId),
      );
    }
    if (activeLinkId) {
      const link = layout.links.find((l) => l.id === activeLinkId);
      return Boolean(link && (link.sourceId === nodeId || link.targetId === nodeId));
    }
    return true;
  };

  if (data.mode === 'empty') {
    return (
      <div
        data-testid="money-flow-sankey-empty"
        className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark"
      >
        No income or expense activity recorded for this period yet.
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="money-flow-sankey">
      {/* Top interactive readout & badges */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
        <div
          data-testid="sankey-readout"
          className="flex flex-wrap items-center gap-2 text-xs"
        >
          {activeSelection ? (
            <>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: activeSelection.color }}
              />
              <span className="font-semibold capitalize text-ink-light dark:text-ink-dark">
                {activeSelection.label}
              </span>
              <TabularAmount
                amount={activeSelection.amount}
                currency={currency}
                privacyMask={privacyMask}
                className="font-semibold text-ink-light dark:text-ink-dark"
              />
              <span className="text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                {privacyMask
                  ? '(••%)'
                  : activeSelection.shareOfExpensesPct !== null
                    ? `(${activeSelection.shareOfExpensesPct.toFixed(1)}% of expenses${
                        data.income > 0
                          ? ` · ${((activeSelection.amount / data.income) * 100).toFixed(1)}% of income`
                          : ''
                      })`
                    : (activeSelection.kind === 'invested' ||
                        activeSelection.kind === 'kept_cash') &&
                        data.netSavings > 0 &&
                        data.soldAmount <= 0.01
                      ? `(${((activeSelection.amount / data.netSavings) * 100).toFixed(1)}% of savings${
                          data.income > 0
                            ? ` · ${((activeSelection.amount / data.income) * 100).toFixed(1)}% of income`
                            : ''
                        })`
                      : `(${activeSelection.shareOfTotalPct.toFixed(1)}% of flow)`}
              </span>
              {onDrillDownCategory && activeSelection.categoryName && (
                <button
                  type="button"
                  data-testid="sankey-drilldown-btn"
                  onClick={() =>
                    onDrillDownCategory(activeSelection.categoryName!)
                  }
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-sage-mint/15 text-sage-mint hover:bg-sage-mint/25 transition-colors cursor-pointer"
                >
                  <span>View transactions</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </>
          ) : (
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              {data.mode === 'deficit'
                ? 'Expenses exceeded income in this period — tap any flow to inspect'
                : 'Hover or tap any flow to inspect share of income and savings'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data.mode === 'deficit' && (
            <PillBadge variant="amber" size="sm">
              Deficit period
            </PillBadge>
          )}
          {data.investedFromCashBuffer > 0.01 && (
            <PillBadge
              variant="lavender"
              size="sm"
              data-testid="sankey-cash-buffer-pill"
            >
              <span className="tabular-nums">
                {privacyMask
                  ? 'ETF buys used cash buffer'
                  : `${formatCompactMoney(data.investedAmount, currency, false)} invested (${formatCompactMoney(data.investedFromCashBuffer, currency, false)} from cash buffer)`}
              </span>
            </PillBadge>
          )}
          {data.hasCollapsibleTail && (
            <button
              type="button"
              data-testid="sankey-toggle-other-btn"
              onClick={() => {
                setExpandOther((v) => !v);
                setActiveNodeId(null);
                setActiveLinkId(null);
              }}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-ink-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              {expandOther
                ? 'Group small categories'
                : `Show all (+${data.collapsedCount})`}
            </button>
          )}
        </div>
      </div>

      {/* Responsive SVG Canvas (1:1 CSS pixels on Mobile, 760px wide on Desktop) */}
      <div ref={containerRef} className="w-full overflow-hidden">
        <svg
          role="img"
          aria-label="Money flow Sankey diagram"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="w-full h-auto select-none"
          onMouseLeave={() => {
            setActiveNodeId(null);
            setActiveLinkId(null);
          }}
        >
          <defs>
            {layout.links.map((link) => {
              const src = nodeById.get(link.sourceId);
              const tgt = nodeById.get(link.targetId);
              return (
                <linearGradient
                  key={`grad-${link.id}`}
                  id={`${uid}-grad-${link.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`}
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="0%"
                >
                  <stop offset="0%" stopColor={src?.color ?? link.color} />
                  <stop offset="100%" stopColor={tgt?.color ?? link.color} />
                </linearGradient>
              );
            })}
          </defs>

          {/* Ribbons */}
          <g>
            {layout.links.map((link) => {
              const highlighted = isHighlightedLink(
                link.id,
                link.sourceId,
                link.targetId,
              );
              const gradId = `${uid}-grad-${link.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
              const fillOpacity =
                activeNodeId || activeLinkId
                  ? highlighted
                    ? 0.54
                    : 0.08
                  : 0.32;

              return (
                <path
                  key={link.id}
                  data-testid={`sankey-link-${link.id}`}
                  d={link.path}
                  fill={`url(#${gradId})`}
                  fillOpacity={fillOpacity}
                  className="transition-opacity duration-150 cursor-pointer"
                  onMouseEnter={() => {
                    setActiveLinkId(link.id);
                    setActiveNodeId(null);
                  }}
                  onClick={() => {
                    if (link.targetId === 'cat:__other__') {
                      setExpandOther(true);
                      setActiveLinkId(null);
                      setActiveNodeId(null);
                      return;
                    }
                    setActiveLinkId((curr) => (curr === link.id ? null : link.id));
                    setActiveNodeId(null);
                  }}
                />
              );
            })}
          </g>

          {/* Nodes & Labels */}
          <g>
            {(() => {
              const col0Nodes = layout.nodes.filter((n) => n.column === 0);
              return layout.nodes.map((node) => {
                const highlighted = isHighlightedNode(node.id);
                const opacity =
                  activeNodeId || activeLinkId ? (highlighted ? 1 : 0.35) : 1;
                const formattedAmt = formatCompactMoney(
                  node.amount,
                  currency,
                  privacyMask,
                );
                const isLeft = node.column === 0;
                const isMid = node.column === 1;
                const isRight = node.column === 2;

                const displayLabel = isCompact
                  ? truncateLabel(node.label, isRight ? 15 : 12)
                  : node.label;

                // Position labels cleanly for both Compact Mobile (1:1 px) and Wide Desktop
                let labelX = node.x + node.width + 8;
                let labelY = node.labelY;
                let anchor: 'start' | 'end' | 'middle' = 'start';

                if (isLeft) {
                  if (isCompact) {
                    const col0Idx = col0Nodes.findIndex((n) => n.id === node.id);
                    labelX = node.x;
                    if (col0Idx === 0) {
                      labelY = 14;
                    } else if (col0Idx === col0Nodes.length - 1) {
                      labelY = node.y + node.height + 14;
                    } else {
                      labelY = node.labelY;
                    }
                    anchor = 'start';
                  } else {
                    labelX = node.x - 10;
                    labelY = node.labelY;
                    anchor = 'end';
                  }
                } else if (isMid) {
                  labelX = node.x - (isCompact ? 6 : 10);
                  labelY = node.labelY;
                  anchor = 'end';
                } else {
                  labelX = node.x + node.width + (isCompact ? 7 : 10);
                  labelY = node.labelY;
                  anchor = 'start';
                }

                const midPillW = isCompact ? 92 : 140;
                const midPillH = isCompact ? 30 : 22;

                return (
                  <g
                    key={node.id}
                    data-testid={`sankey-node-${node.id}`}
                    style={{ opacity }}
                    className="transition-opacity duration-150 cursor-pointer"
                    onMouseEnter={() => {
                      setActiveNodeId(node.id);
                      setActiveLinkId(null);
                    }}
                    onClick={() => {
                      if (node.isOtherGroup) {
                        setExpandOther(true);
                        setActiveNodeId(null);
                        setPinnedNodeId(null);
                        setActiveLinkId(null);
                        return;
                      }
                      setPinnedNodeId((curr) => (curr === node.id ? null : node.id));
                      setActiveNodeId(null);
                      setActiveLinkId(null);
                    }}
                  >
                    <rect
                      x={node.x}
                      y={node.y}
                      width={node.width}
                      height={node.height}
                      rx={3}
                      fill={node.color}
                    />

                    {/* Subtle leader line if a right-column label ever shifts from its bar center */}
                    {isRight && Math.abs(labelY - (node.y + node.height / 2)) > 4 && (
                      <line
                        x1={node.x + node.width + 1}
                        y1={node.y + node.height / 2}
                        x2={labelX - 2}
                        y2={labelY}
                        stroke={node.color}
                        strokeWidth={1}
                        strokeOpacity={0.55}
                      />
                    )}

                    {/* Soft legibility backing for middle-column labels sitting over ribbons */}
                    {isMid && (
                      <rect
                        x={labelX - midPillW + 4}
                        y={labelY - midPillH / 2}
                        width={midPillW}
                        height={midPillH}
                        rx={8}
                        className="fill-surface-light/88 dark:fill-surface-dark/88"
                      />
                    )}

                    {isMid && isCompact ? (
                      <text
                        x={labelX}
                        y={labelY - 6}
                        textAnchor="end"
                        dominantBaseline="central"
                        className="fill-ink-light dark:fill-ink-dark text-[11px] font-medium"
                      >
                        <tspan>{displayLabel}</tspan>
                        <tspan
                          x={labelX}
                          dy="13"
                          className="font-semibold tabular-nums fill-ink-light dark:fill-ink-dark"
                        >
                          {formattedAmt}
                        </tspan>
                      </text>
                    ) : (
                      <text
                        x={labelX}
                        y={labelY}
                        textAnchor={anchor}
                        dominantBaseline="central"
                        className={
                          isCompact
                            ? 'fill-ink-light dark:fill-ink-dark text-[11px] font-medium'
                            : 'fill-ink-light dark:fill-ink-dark text-[12px] font-medium'
                        }
                      >
                        <tspan className={node.kind === 'category' ? 'capitalize' : undefined}>
                          {displayLabel}
                        </tspan>
                        <tspan className="fill-ink-muted-light dark:fill-ink-muted-dark font-normal">
                          {': '}
                        </tspan>
                        <tspan className="font-semibold tabular-nums">
                          {formattedAmt}
                        </tspan>
                      </text>
                    )}
                  </g>
                );
              });
            })()}
          </g>
        </svg>
      </div>
    </div>
  );
};
