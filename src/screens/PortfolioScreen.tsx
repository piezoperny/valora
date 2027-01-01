import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  EyeOff,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  Holding,
  HoldingSnapshot,
  HoldingTrade,
} from '../types/models';
import {
  buildPortfolioPerformanceSeries,
  computeHoldingPositions,
  type HoldingPositionSummary,
  type PortfolioPerformanceRange,
} from '../domain/portfolio';
import { BottomSheetOrModal } from '../components/ui/BottomSheetOrModal';
import { Card } from '../components/ui/Card';
import { FilterChip } from '../components/ui/FilterChip';
import { PillBadge } from '../components/ui/PillBadge';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { TabularAmount } from '../components/ui/TabularAmount';
import { PortfolioPerformanceChart } from '../components/charts/PortfolioPerformanceChart';
import {
  LogTradeModal,
  type LogTradePayload,
} from '../components/forms/LogTradeModal';

export type PortfolioSubTab = 'holdings' | 'activity';
export type ActivityFilter = 'all' | 'buy' | 'sell' | 'split';

export interface PortfolioScreenProps {
  holdings: readonly Holding[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades: readonly HoldingTrade[];
  currency?: string;
  privacyMask?: boolean;
  onDisablePrivacyMask?: () => void;
  onLogTrade: (payload: LogTradePayload) => Promise<void>;
  onDeleteTrade: (tradeId: string) => Promise<void>;
  onUpdateHoldingPrice: (
    holdingId: string,
    yearMonth: string,
    unitPrice: number,
  ) => Promise<void>;
  onOpenAddHolding?: () => void;
  onEditHolding?: (holding: Holding) => void;
  onRetireHolding?: (holding: Holding) => void;
}

function getCurrentYearMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatShares(n: number): string {
  return Number(n.toFixed(4)).toString();
}

function formatTradeDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export const PortfolioScreen: React.FC<PortfolioScreenProps> = ({
  holdings,
  holdingSnapshots,
  holdingTrades,
  currency = '€',
  privacyMask = false,
  onDisablePrivacyMask,
  onLogTrade,
  onDeleteTrade,
  onUpdateHoldingPrice,
  onOpenAddHolding,
  onEditHolding,
  onRetireHolding,
}) => {
  const currentYm = useMemo(() => getCurrentYearMonth(), []);
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [showRetired, setShowRetired] = useState(false);
  const [range, setRange] = useState<PortfolioPerformanceRange>('1Y');
  const [subTab, setSubTab] = useState<PortfolioSubTab>('holdings');
  const [searchQuery, setSearchQuery] = useState('');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');

  // Trade modal state
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [tradeModalHoldingId, setTradeModalHoldingId] = useState<
    string | undefined
  >(undefined);
  const [editingTrade, setEditingTrade] = useState<HoldingTrade | null>(null);

  // Inline 1-click price editing state
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState('');
  const priceEditCommittedRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Trade delete confirmation state
  const [pendingDeleteTrade, setPendingDeleteTrade] = useState<HoldingTrade | null>(null);
  const [deletingTrade, setDeletingTrade] = useState(false);

  // Close inline price editor immediately if privacy mask is enabled
  useEffect(() => {
    if (privacyMask) {
      setEditingPriceId(null);
    }
  }, [privacyMask]);

  const portfolioGroups = useMemo(() => {
    const groups = new Set<string>();
    for (const h of holdings) {
      if (h.deleted_at_ms === null && h.is_archived === 0 && h.portfolio_group) {
        groups.add(h.portfolio_group);
      }
    }
    return Array.from(groups).sort((a, b) => a.localeCompare(b));
  }, [holdings]);

  useEffect(() => {
    if (selectedGroup !== 'ALL' && !portfolioGroups.includes(selectedGroup)) {
      setSelectedGroup('ALL');
    }
  }, [selectedGroup, portfolioGroups]);

  const groupFilteredHoldings = useMemo(() => {
    if (selectedGroup === 'ALL') return holdings;
    return holdings.filter((h) => h.portfolio_group === selectedGroup);
  }, [holdings, selectedGroup]);

  const allPositionsUnfiltered = useMemo(
    () =>
      computeHoldingPositions({
        holdings,
        holdingSnapshots,
        holdingTrades,
        activeAtYearMonth: currentYm,
        includeRetired: true,
      }),
    [holdings, holdingSnapshots, holdingTrades, currentYm],
  );

  const groupPositionsWithRetired = useMemo(() => {
    if (selectedGroup === 'ALL') return allPositionsUnfiltered;
    return allPositionsUnfiltered.filter(
      (p) => p.holding.portfolio_group === selectedGroup,
    );
  }, [allPositionsUnfiltered, selectedGroup]);

  const retiredCount = useMemo(
    () => groupPositionsWithRetired.filter((p) => p.isRetired).length,
    [groupPositionsWithRetired],
  );

  const positions = useMemo(() => {
    const visible = showRetired
      ? groupPositionsWithRetired
      : groupPositionsWithRetired.filter((p) => !p.isRetired);
    const totalVisibleValue = visible.reduce(
      (sum, p) => sum + Math.max(0, p.marketValue),
      0,
    );
    return visible.map((p) => ({
      ...p,
      weightPct:
        totalVisibleValue > 0
          ? (Math.max(0, p.marketValue) / totalVisibleValue) * 100
          : 0,
    }));
  }, [groupPositionsWithRetired, showRetired]);

  const filteredPositions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? positions.filter(
          (p) =>
            p.holding.symbol.toLowerCase().includes(q) ||
            p.holding.name.toLowerCase().includes(q),
        )
      : positions;
    return list.slice().sort((a, b) => b.marketValue - a.marketValue);
  }, [positions, searchQuery]);

  const performanceSeries = useMemo(
    () =>
      buildPortfolioPerformanceSeries({
        holdings,
        holdingSnapshots,
        holdingTrades,
        portfolioGroup: selectedGroup === 'ALL' ? undefined : selectedGroup,
        range,
        activeAtYearMonth: currentYm,
        includeRetired: showRetired,
      }),
    [
      holdings,
      holdingSnapshots,
      holdingTrades,
      selectedGroup,
      range,
      currentYm,
      showRetired,
    ],
  );

  const holdingById = useMemo(() => {
    const map = new Map<string, Holding>();
    for (const h of holdings) map.set(h.id, h);
    return map;
  }, [holdings]);

  const filteredTrades = useMemo(() => {
    const groupHoldingIds = new Set(groupFilteredHoldings.map((h) => h.id));
    return holdingTrades
      .filter((t) => {
        if (t.deleted_at_ms !== null) return false;
        if (!groupHoldingIds.has(t.holding_id)) return false;
        if (activityFilter !== 'all' && t.type !== activityFilter) return false;
        return true;
      })
      .slice()
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || b.created_at_ms - a.created_at_ms,
      );
  }, [holdingTrades, groupFilteredHoldings, activityFilter]);

  const openNewTrade = (holdingId?: string) => {
    setEditingTrade(null);
    setTradeModalHoldingId(holdingId);
    setTradeModalOpen(true);
  };

  const openEditTrade = (trade: HoldingTrade) => {
    setEditingTrade(trade);
    setTradeModalHoldingId(trade.holding_id);
    setTradeModalOpen(true);
  };

  const startInlinePriceEdit = (pos: HoldingPositionSummary) => {
    if (privacyMask) return;
    priceEditCommittedRef.current = false;
    setActionError(null);
    setEditingPriceId(pos.holding.id);
    setEditingPriceValue(pos.unitPrice > 0 ? String(pos.unitPrice) : '');
  };

  const commitInlinePriceEdit = async (pos: HoldingPositionSummary) => {
    if (priceEditCommittedRef.current) return;
    priceEditCommittedRef.current = true;
    const trimmed = editingPriceValue.trim();
    setEditingPriceId(null);
    if (trimmed === '') return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    if (parsed === pos.unitPrice) return;
    try {
      setActionError(null);
      await onUpdateHoldingPrice(pos.holding.id, currentYm, parsed);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to update holding price.',
      );
    }
  };

  return (
    <div className="space-y-5">
      {privacyMask && (
        <div
          data-testid="portfolio-privacy-lock-banner"
          className="rounded-2xl px-4 py-2.5 bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="inline-flex items-center gap-2 text-ink-muted-light dark:text-ink-muted-dark">
            <EyeOff className="w-3.5 h-3.5 text-coral shrink-0" />
            Privacy mode is on — inline price editing is locked to keep values hidden.
          </span>
          {onDisablePrivacyMask && (
            <button
              type="button"
              onClick={onDisablePrivacyMask}
              className="rounded-full px-3 py-1 text-[11px] font-semibold bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer"
            >
              Reveal to edit
            </button>
          )}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-2xl px-4 py-2.5 bg-coral/12 border border-coral/30 text-xs text-coral flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="font-semibold hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111312] dark:text-[#FAF8F5]">
            Portfolio
          </h1>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-0.5">
            Track holdings, cost basis, and time-weighted performance.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openNewTrade()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2D7A59] hover:bg-[#25664A] px-3.5 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Log trade
          </button>
          {onOpenAddHolding && (
            <button
              type="button"
              onClick={onOpenAddHolding}
              className="inline-flex items-center gap-1.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/[0.04] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] px-3.5 py-2 text-xs font-semibold text-[#111312] dark:text-[#FAF8F5] transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add holding
            </button>
          )}
        </div>
      </div>

      {/* Portfolio Group Filter Chips (only when 2+ groups exist) */}
      {portfolioGroups.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <FilterChip
            label="All Portfolios"
            selected={selectedGroup === 'ALL'}
            onClick={() => setSelectedGroup('ALL')}
          />
          {portfolioGroups.map((group) => (
            <FilterChip
              key={group}
              label={group}
              selected={selectedGroup === group}
              onClick={() => setSelectedGroup(group)}
            />
          ))}
        </div>
      )}

      {/* Hero Performance Chart */}
      <PortfolioPerformanceChart
        series={performanceSeries}
        range={range}
        onRangeChange={setRange}
        currency={currency}
        privacyMask={privacyMask}
      />

      {/* Sub-Tabs + Retired Toggle + Search/Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={subTab}
            onChange={setSubTab}
            options={[
              { value: 'holdings', label: `Holdings (${positions.length})` },
              { value: 'activity', label: `Activity (${filteredTrades.length})` },
            ]}
          />
          {retiredCount > 0 && (
            <FilterChip
              label={
                showRetired
                  ? `Showing retired (${retiredCount})`
                  : `Show retired (${retiredCount})`
              }
              selected={showRetired}
              onClick={() => setShowRetired((v) => !v)}
            />
          )}
        </div>

        {subTab === 'holdings' ? (
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-muted-light dark:text-ink-muted-dark" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by symbol or name…"
              className="w-full rounded-full bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] pl-8 pr-3 py-1.5 text-xs text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            {(['all', 'buy', 'sell', 'split'] as const).map((f) => (
              <FilterChip
                key={f}
                label={
                  f === 'all'
                    ? 'All'
                    : f === 'buy'
                      ? 'Buys'
                      : f === 'sell'
                        ? 'Sells'
                        : 'Splits'
                }
                selected={activityFilter === f}
                onClick={() => setActivityFilter(f)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Holdings Sub-Tab */}
      {subTab === 'holdings' && (
        <Card padding="none">
          {filteredPositions.length === 0 ? (
            <div className="p-8 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
              {positions.length === 0
                ? 'No holdings yet. Click "+ Add holding" to get started.'
                : 'No holdings match your filter.'}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-black/[0.06] dark:border-white/[0.08] text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark">
                      <th className="py-3 px-4">Symbol</th>
                      <th className="py-3 px-3 text-right">Shares</th>
                      <th className="py-3 px-3 text-right">Price</th>
                      <th className="py-3 px-3 text-right">Market value</th>
                      <th className="py-3 px-3 text-right">Weight</th>
                      <th className="py-3 px-3 text-right">Unrealized gain</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06] text-xs">
                    {filteredPositions.map((pos) => {
                      const isEditingPrice = !privacyMask && editingPriceId === pos.holding.id;
                      return (
                        <tr
                          key={pos.holding.id}
                          className="group hover:bg-surface-muted-light/55 dark:hover:bg-surface-muted-dark/55 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <span className="inline-flex items-center justify-center rounded-lg bg-sage-mint/14 text-pine-text px-2 py-1 text-[11px] font-bold tabular-nums normal-case">
                                {pos.holding.symbol}
                              </span>
                              <div>
                                <div className="font-semibold text-[#111312] dark:text-[#FAF8F5] flex items-center gap-1.5">
                                  <span>{pos.holding.name}</span>
                                  {pos.isRetired && (
                                    <PillBadge variant="neutral" size="sm">
                                      Retired
                                    </PillBadge>
                                  )}
                                </div>
                                <div className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                                  {pos.holding.asset_class} ·{' '}
                                  {pos.holding.portfolio_group}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3 text-right tabular-nums font-medium text-ink-light dark:text-ink-dark">
                            {privacyMask ? '••••' : formatShares(pos.shares)}
                          </td>

                          <td className="py-3 px-3 text-right">
                            {isEditingPrice ? (
                              <input
                                type="number"
                                step="any"
                                min="0"
                                autoFocus
                                value={editingPriceValue}
                                onChange={(e) =>
                                  setEditingPriceValue(e.target.value)
                                }
                                onBlur={() => void commitInlinePriceEdit(pos)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void commitInlinePriceEdit(pos);
                                  } else if (e.key === 'Escape') {
                                    priceEditCommittedRef.current = true;
                                    setEditingPriceId(null);
                                  }
                                }}
                                className="w-24 rounded-lg border border-[#2D7A59] bg-white dark:bg-black/30 px-2 py-1 text-right text-xs tabular-nums focus:outline-none"
                              />
                            ) : (
                              <button
                                type="button"
                                disabled={privacyMask}
                                data-testid={`portfolio-inline-price-${pos.holding.id}`}
                                onClick={() => startInlinePriceEdit(pos)}
                                title={
                                  privacyMask
                                    ? 'Disable privacy mode to edit price'
                                    : 'Click to update manual unit price'
                                }
                                className="group inline-flex flex-col items-end rounded-lg px-2 py-1 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-75"
                              >
                                <span className="inline-flex items-center gap-1 border-b border-dashed border-black/20 dark:border-white/25 group-hover:border-sage-mint">
                                  <TabularAmount
                                    amount={pos.unitPrice}
                                    currency={currency}
                                    privacyMask={privacyMask}
                                    className="text-xs font-medium"
                                  />
                                  {!privacyMask && (
                                    <Pencil className="w-2.5 h-2.5 text-ink-muted-light dark:text-ink-muted-dark group-hover:text-sage-mint transition-colors" />
                                  )}
                                </span>
                                {pos.yearMonth && (
                                  <span className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                                    {pos.yearMonth}
                                  </span>
                                )}
                              </button>
                            )}
                          </td>

                          <td className="py-3 px-3 text-right">
                            <TabularAmount
                              amount={pos.marketValue}
                              currency={currency}
                              privacyMask={privacyMask}
                              className="font-semibold text-[#111312] dark:text-[#FAF8F5]"
                            />
                          </td>

                          <td className="py-3 px-3 text-right">
                            <div className="inline-flex flex-col items-end gap-1">
                              <span className="tabular-nums font-medium text-ink-light dark:text-ink-dark">
                                {pos.weightPct.toFixed(1)}%
                              </span>
                              <div className="h-1.5 w-16 rounded-full bg-black/[0.07] dark:bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#2D7A59]"
                                  style={{
                                    width: `${Math.min(100, Math.max(0, pos.weightPct))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3 text-right">
                            <div className="flex flex-col items-end">
                              <TabularAmount
                                amount={pos.unrealizedGain}
                                currency={currency}
                                showSign
                                colorize
                                privacyMask={privacyMask}
                                className="font-semibold"
                              />
                              {!privacyMask && (
                                <span
                                  className={[
                                    'text-[11px] tabular-nums',
                                    pos.unrealizedGainPct >= 0
                                      ? 'text-[#2D7A59] dark:text-[#48A87E]'
                                      : 'text-[#C84B31] dark:text-[#E56B52]',
                                  ].join(' ')}
                                >
                                  {pos.unrealizedGainPct >= 0 ? '+' : ''}
                                  {pos.unrealizedGainPct.toFixed(2)}%
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1 md:opacity-35 md:group-hover:opacity-100 md:group-focus-within:opacity-100 transition-opacity duration-150">
                              <button
                                type="button"
                                onClick={() => openNewTrade(pos.holding.id)}
                                title="Log trade"
                                aria-label={`Log trade for ${pos.holding.symbol}`}
                                className="rounded-full p-1.5 text-pine-text hover:bg-sage-mint/12 transition-colors cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                              {onRetireHolding && (
                                <button
                                  type="button"
                                  onClick={() => onRetireHolding(pos.holding)}
                                  title="Retire / Lifecycle"
                                  aria-label={`Lifecycle for ${pos.holding.symbol}`}
                                  className="rounded-full p-1.5 text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                                >
                                  <Archive className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {onEditHolding && (
                                <button
                                  type="button"
                                  onClick={() => onEditHolding(pos.holding)}
                                  title="Edit holding"
                                  aria-label={`Edit ${pos.holding.symbol}`}
                                  className="rounded-full p-1.5 text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {filteredPositions.map((pos) => {
                  const isEditingPrice = editingPriceId === pos.holding.id;
                  return (
                    <div key={pos.holding.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-lg bg-[#2D7A59]/12 text-[#2D7A59] dark:text-[#48A87E] px-2 py-0.5 text-[11px] font-bold">
                            {pos.holding.symbol}
                          </span>
                          <div>
                            <div className="text-sm font-semibold text-[#111312] dark:text-[#FAF8F5]">
                              {pos.holding.name}
                            </div>
                            <div className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                              {pos.holding.asset_class} · {pos.weightPct.toFixed(1)}%
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <TabularAmount
                            amount={pos.marketValue}
                            currency={currency}
                            privacyMask={privacyMask}
                            className="text-sm font-semibold text-[#111312] dark:text-[#FAF8F5]"
                          />
                          <div className="text-[11px]">
                            <TabularAmount
                              amount={pos.unrealizedGain}
                              currency={currency}
                              showSign
                              colorize
                              privacyMask={privacyMask}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-ink-muted-light dark:text-ink-muted-dark">
                        <span className="tabular-nums">
                          {privacyMask
                            ? '•••• shares'
                            : `${formatShares(pos.shares)} shares`}
                        </span>
                        <div className="flex items-center gap-2">
                          {!privacyMask && editingPriceId === pos.holding.id ? (
                            <input
                              type="number"
                              step="any"
                              min="0"
                              autoFocus
                              value={editingPriceValue}
                              onChange={(e) =>
                                setEditingPriceValue(e.target.value)
                              }
                              onBlur={() => void commitInlinePriceEdit(pos)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void commitInlinePriceEdit(pos);
                                } else if (e.key === 'Escape') {
                                  priceEditCommittedRef.current = true;
                                  setEditingPriceId(null);
                                }
                              }}
                              className="w-20 rounded-lg border border-[#2D7A59] bg-white dark:bg-black/30 px-2 py-0.5 text-right text-xs tabular-nums"
                            />
                          ) : (
                            <button
                              type="button"
                              disabled={privacyMask}
                              onClick={() => startInlinePriceEdit(pos)}
                              title={
                                privacyMask
                                  ? 'Disable privacy mode to edit price'
                                  : 'Click to update price'
                              }
                              className="rounded-lg bg-black/[0.04] dark:bg-white/[0.06] px-2 py-0.5 text-xs disabled:opacity-75 disabled:cursor-not-allowed"
                            >
                              @{' '}
                              <TabularAmount
                                amount={pos.unitPrice}
                                currency={currency}
                                privacyMask={privacyMask}
                              />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openNewTrade(pos.holding.id)}
                            aria-label={`Log trade for ${pos.holding.symbol}`}
                            className="rounded-lg p-1 text-[#2D7A59]"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                          {onRetireHolding && (
                            <button
                              type="button"
                              onClick={() => onRetireHolding(pos.holding)}
                              aria-label={`Lifecycle for ${pos.holding.symbol}`}
                              className="rounded-lg p-1"
                            >
                              <Archive className="h-4 w-4" />
                            </button>
                          )}
                          {onEditHolding && (
                            <button
                              type="button"
                              onClick={() => onEditHolding(pos.holding)}
                              aria-label={`Edit ${pos.holding.symbol}`}
                              className="rounded-lg p-1"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </Card>
      )}

      {/* Activity Sub-Tab */}
      {subTab === 'activity' && (
        <Card padding="none">
          {filteredTrades.length === 0 ? (
            <div className="p-8 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
              No trades logged yet. Click "+ Log trade" to record a buy, sell, or split.
            </div>
          ) : (
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {filteredTrades.map((trade) => {
                const h = holdingById.get(trade.holding_id);
                const gross = trade.shares * trade.unit_price;
                const total =
                  trade.type === 'buy'
                    ? gross + trade.fees
                    : trade.type === 'sell'
                      ? Math.max(0, gross - trade.fees)
                      : trade.fees;
                const badgeVariant =
                  trade.type === 'buy'
                    ? 'mint'
                    : trade.type === 'sell'
                      ? 'coral'
                      : 'lavender';
                const badgeLabel =
                  trade.type === 'buy'
                    ? 'Buy'
                    : trade.type === 'sell'
                      ? 'Sell'
                      : 'Split';
                return (
                  <div
                    key={trade.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <PillBadge variant={badgeVariant} size="sm">
                          {badgeLabel}
                        </PillBadge>
                        <span className="font-semibold text-[#111312] dark:text-[#FAF8F5]">
                          {h ? h.symbol : 'Holding'}
                        </span>
                        {trade.notes && (
                          <span className="truncate text-ink-muted-light dark:text-ink-muted-dark">
                            · {trade.notes}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                        {formatTradeDate(trade.date)} ·{' '}
                        {privacyMask
                          ? '••••'
                          : trade.type === 'split'
                            ? `+${formatShares(trade.shares)} bonus shares`
                            : `${formatShares(trade.shares)} shares`}
                        {trade.fees > 0 && !privacyMask
                          ? ` · Fee ${currency}${trade.fees.toFixed(2)}`
                          : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <TabularAmount
                          amount={total}
                          currency={currency}
                          privacyMask={privacyMask}
                          className="font-semibold text-[#111312] dark:text-[#FAF8F5]"
                        />
                        {trade.type !== 'split' && (
                          <div className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                            @{' '}
                            <TabularAmount
                              amount={trade.unit_price}
                              currency={currency}
                              privacyMask={privacyMask}
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditTrade(trade)}
                          title="Edit trade"
                          aria-label="Edit trade"
                          className="rounded-lg p-1.5 text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteTrade(trade)}
                          title="Delete trade"
                          aria-label="Delete trade"
                          className="rounded-lg p-1.5 text-[#C84B31] dark:text-[#E56B52] hover:bg-[#C84B31]/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* Delete Trade Confirmation Modal */}
      <BottomSheetOrModal
        open={pendingDeleteTrade !== null}
        onClose={() => {
          if (!deletingTrade) setPendingDeleteTrade(null);
        }}
        title="Delete trade?"
        subtitle="This will recalculate your holding shares and monthly snapshots."
        maxWidthClass="sm:max-w-sm"
      >
        <div className="space-y-4">
          {pendingDeleteTrade && (
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark leading-relaxed">
              Delete{' '}
              <span className="font-semibold text-ink-light dark:text-ink-dark">
                {pendingDeleteTrade.type === 'buy'
                  ? 'Buy'
                  : pendingDeleteTrade.type === 'sell'
                    ? 'Sell'
                    : 'Split'}
              </span>{' '}
              of{' '}
              <span className="font-semibold text-ink-light dark:text-ink-dark tabular-nums">
                {privacyMask ? '••••' : formatShares(pendingDeleteTrade.shares)}
              </span>{' '}
              shares on{' '}
              <span className="font-semibold text-ink-light dark:text-ink-dark tabular-nums">
                {pendingDeleteTrade.date}
              </span>
              ?
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={deletingTrade}
              onClick={() => setPendingDeleteTrade(null)}
              className="rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deletingTrade}
              onClick={async () => {
                if (!pendingDeleteTrade) return;
                setDeletingTrade(true);
                setActionError(null);
                try {
                  await onDeleteTrade(pendingDeleteTrade.id);
                  setPendingDeleteTrade(null);
                } catch (err) {
                  setActionError(
                    err instanceof Error
                      ? err.message
                      : 'Failed to delete trade.',
                  );
                } finally {
                  setDeletingTrade(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold bg-[#C84B31] text-white hover:opacity-95 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deletingTrade ? 'Deleting…' : 'Delete Trade'}</span>
            </button>
          </div>
        </div>
      </BottomSheetOrModal>

      {/* Log / Edit Trade Modal */}
      <LogTradeModal
        open={tradeModalOpen}
        onClose={() => setTradeModalOpen(false)}
        holdings={holdings}
        positions={allPositionsUnfiltered}
        initialHoldingId={tradeModalHoldingId}
        editingTrade={editingTrade}
        currency={currency}
        onSave={onLogTrade}
      />
    </div>
  );
};
