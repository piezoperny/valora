import React, { useId, useMemo, useState } from 'react';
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
  categoryRecords?: readonly Category[];
  currency?: string;
  privacyMask?: boolean;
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

export const MoneyFlowSankeyChart: React.FC<MoneyFlowSankeyChartProps> = ({
  income,
  expenses,
  categories,
  categoryRecords = [],
  currency = '€',
  privacyMask = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const [expandOther, setExpandOther] = useState(false);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [activeLinkId, setActiveLinkId] = useState<string | null>(null);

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
        expandOther,
        getCategoryColor: (primary) =>
          getCategoryColor(primary, colorMap.get(primary)),
      }),
    [income, expenses, categories, expandOther, colorMap],
  );

  const layout = useMemo(
    () =>
      computeSankeyLayout(data, {
        width: 760,
        minHeight: 320,
        nodeWidth: 12,
        minLabelGap: 22,
      }),
    [data],
  );

  const nodeById = useMemo(() => {
    const map = new Map<string, PositionedSankeyNode>();
    for (const n of layout.nodes) {
      map.set(n.id, n);
    }
    return map;
  }, [layout.nodes]);

  const activeSelection = useMemo(() => {
    if (activeNodeId) {
      const node = nodeById.get(activeNodeId);
      if (node) {
        return {
          label: node.label,
          amount: node.amount,
          color: node.color,
          shareOfTotalPct: node.shareOfTotalPct,
          shareOfExpensesPct: node.shareOfExpensesPct,
          isDeficit: node.kind === 'from_savings',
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
            amount: link.amount,
            color: link.color,
            shareOfTotalPct:
              data.totalFlow > 0 ? (link.amount / data.totalFlow) * 100 : 0,
            shareOfExpensesPct:
              tgt.column === 2 && data.expenses > 0
                ? (link.amount / data.expenses) * 100
                : null,
            isDeficit: src.kind === 'from_savings',
          };
        }
      }
    }
    return null;
  }, [activeNodeId, activeLinkId, nodeById, layout.links, data.totalFlow, data.expenses]);

  const isHighlightedLink = (linkId: string, sourceId: string, targetId: string) => {
    if (!activeNodeId && !activeLinkId) return true;
    if (activeLinkId) return linkId === activeLinkId;
    return sourceId === activeNodeId || targetId === activeNodeId;
  };

  const isHighlightedNode = (nodeId: string) => {
    if (!activeNodeId && !activeLinkId) return true;
    if (activeNodeId) {
      if (nodeId === activeNodeId) return true;
      return layout.links.some(
        (l) =>
          (l.sourceId === activeNodeId && l.targetId === nodeId) ||
          (l.targetId === activeNodeId && l.sourceId === nodeId),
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
      {/* Top interactive readout & tail-group toggle */}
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
                    : `(${activeSelection.shareOfTotalPct.toFixed(1)}% of flow)`}
              </span>
            </>
          ) : (
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              {data.mode === 'deficit'
                ? 'Expenses exceeded income in this period — hover or tap any flow to inspect'
                : 'Hover or tap any flow to inspect share of income and expenses'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {data.mode === 'deficit' && (
            <PillBadge variant="amber" size="sm">
              Deficit period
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

      {/* Responsive SVG Canvas */}
      <div className="w-full overflow-hidden">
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
                    ? 0.52
                    : 0.08
                  : 0.30;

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
            {layout.nodes.map((node) => {
              const highlighted = isHighlightedNode(node.id);
              const opacity = activeNodeId || activeLinkId ? (highlighted ? 1 : 0.35) : 1;
              const formattedAmt = formatCompactMoney(
                node.amount,
                currency,
                privacyMask,
              );
              const isLeft = node.column === 0;
              const isMid = node.column === 1;
              const isRight = node.column === 2;

              const labelX = isLeft
                ? node.x - 10
                : isMid
                  ? node.x - 10
                  : node.x + node.width + 10;
              const anchor = isRight ? 'start' : 'end';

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
                      setActiveLinkId(null);
                      return;
                    }
                    setActiveNodeId((curr) => (curr === node.id ? null : node.id));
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

                  {/* Soft legibility backing for middle-column labels sitting over ribbons */}
                  {isMid && (
                    <rect
                      x={labelX - 134}
                      y={node.labelY - 11}
                      width={140}
                      height={22}
                      rx={8}
                      className="fill-surface-light/85 dark:fill-surface-dark/85"
                    />
                  )}

                  <text
                    x={labelX}
                    y={node.labelY}
                    textAnchor={anchor}
                    dominantBaseline="central"
                    className="fill-ink-light dark:fill-ink-dark text-[12px] font-medium"
                  >
                    <tspan className="capitalize">{node.label}</tspan>
                    <tspan className="fill-ink-muted-light dark:fill-ink-muted-dark font-normal">
                      {': '}
                    </tspan>
                    <tspan className="font-semibold tabular-nums">
                      {formattedAmt}
                    </tspan>
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
};
