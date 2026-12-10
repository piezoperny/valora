/**
 * Pure TypeScript Portfolio Breakdown (`src/domain/portfolio.ts`).
 *
 * Upgraded to Valora v3 `Holding` / `HoldingSnapshot` / `HoldingTrade` (zero derived
 * `total_value`, `current_shares`, or `last_unit_price` columns), delegating
 * multi-asset, liability, and metadata price fallback math to `src/domain/wealth.ts`.
 */

import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
} from '../types/models';
import {
  computeCreditUtilization,
  computeWealthSnapshot,
  isEntityActiveInMonth,
  parseHoldingMetadata,
  type AssetClassTotal,
  type CreditUtilizationSummary,
  type PortfolioGroupTotal,
} from './wealth';

export interface ComputePortfolioInput {
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  /** Backward-compatible alias for `holdingSnapshots`. */
  etfSnapshots?: readonly HoldingSnapshot[];
  activeAtYearMonth?: string;
  includeRetired?: boolean;
}

export interface EtfPositionSummary {
  holding: Holding;
  value: number;
  shares: number;
  unitPrice: number;
  yearMonth: string | null;
  usedMetadataPriceFallback: boolean;
  pctOfEtfs: number;
  pctOfPortfolio: number;
}

export interface CashAccountSummary {
  account: Account;
  balance: number;
  yearMonth: string | null;
  pctOfCash: number;
  pctOfPortfolio: number;
}

export interface PortfolioBreakdown {
  totalEtfs: number;
  totalCash: number;
  totalPortfolio: number; // totalEtfs + totalCash
  etfsPct: number;
  cashPct: number;
  etfPositions: EtfPositionSummary[];
  cashAccounts: CashAccountSummary[];
  // v2 multi-asset & liability extensions
  totalOtherAssets: number;
  totalAssets: number;
  totalLiabilities: number;
  totalNetWorth: number;
  byPortfolioGroup: PortfolioGroupTotal[];
  byAssetClass: AssetClassTotal[];
  creditUtilization: CreditUtilizationSummary;
}

export function computePortfolioBreakdown({
  accounts,
  holdings,
  accountSnapshots,
  holdingSnapshots,
  etfSnapshots,
  activeAtYearMonth,
  includeRetired = false,
}: ComputePortfolioInput): PortfolioBreakdown {
  const resolvedHoldingSnapshots = holdingSnapshots ?? etfSnapshots ?? [];

  const wealth = computeWealthSnapshot({
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots: resolvedHoldingSnapshots,
    activeAtYearMonth,
    includeRetired,
  });

  const creditUtilization = computeCreditUtilization(
    accounts,
    accountSnapshots,
    activeAtYearMonth,
  );

  const totalEtfs = wealth.totalHoldings;
  const totalCash = wealth.totalLiquidity;
  const totalPortfolio = totalEtfs + totalCash;

  const etfsPct = totalPortfolio > 0 ? (totalEtfs / totalPortfolio) * 100 : 0;
  const cashPct = totalPortfolio > 0 ? (totalCash / totalPortfolio) * 100 : 0;

  const sortedHoldings = wealth.holdingItems
    .slice()
    .sort(
      (a, b) =>
        b.value - a.value ||
        a.holding.sort_order - b.holding.sort_order ||
        a.holding.symbol.localeCompare(b.holding.symbol),
    );

  const etfPositions: EtfPositionSummary[] = sortedHoldings.map((item) => ({
    holding: item.holding,
    value: item.value,
    shares: item.shares,
    unitPrice: item.unitPrice,
    yearMonth: item.yearMonth,
    usedMetadataPriceFallback: item.usedMetadataPriceFallback,
    pctOfEtfs: totalEtfs > 0 ? (item.value / totalEtfs) * 100 : 0,
    pctOfPortfolio: totalPortfolio > 0 ? (item.value / totalPortfolio) * 100 : 0,
  }));

  const liquidityAccounts = wealth.accountItems
    .filter(
      (item) =>
        !item.isLiability &&
        (item.bucket === 'Cash & Bank' || item.bucket === 'Savings'),
    )
    .sort(
      (a, b) =>
        b.balance - a.balance ||
        a.account.sort_order - b.account.sort_order ||
        a.account.name.localeCompare(b.account.name),
    );

  const cashAccounts: CashAccountSummary[] = liquidityAccounts.map((item) => ({
    account: item.account,
    balance: item.balance,
    yearMonth: item.yearMonth,
    pctOfCash: totalCash > 0 ? (item.balance / totalCash) * 100 : 0,
    pctOfPortfolio: totalPortfolio > 0 ? (item.balance / totalPortfolio) * 100 : 0,
  }));

  return {
    totalEtfs,
    totalCash,
    totalPortfolio,
    etfsPct,
    cashPct,
    etfPositions,
    cashAccounts,
    totalOtherAssets: wealth.totalOtherAssets,
    totalAssets: wealth.totalAssets,
    totalLiabilities: wealth.totalLiabilities,
    totalNetWorth: wealth.totalNetWorth,
    byPortfolioGroup: wealth.byPortfolioGroup,
    byAssetClass: wealth.byAssetClass,
    creditUtilization,
  };
}

// ============================================================================
// Valora v3 — Hybrid Average-Cost, TWR Performance & Snapshot Sync Engine
// ============================================================================

export const SHARE_DUST_EPSILON = 1e-6;

function cleanShareDust(shares: number): number {
  if (!Number.isFinite(shares) || Math.abs(shares) < SHARE_DUST_EPSILON) {
    return 0;
  }
  return Math.max(0, shares);
}

export interface EffectiveSharesPoint {
  yearMonth: string;
  shares: number;
  snapshot: HoldingSnapshot | null;
  trades: HoldingTrade[];
  isTradeActive: boolean;
}

/**
 * Computes the monthly effective share series for a single holding using hybrid continuity:
 * - Before the holding's first logged trade month (`ym < firstTradeYm`), uses `holding_snapshots.shares`.
 * - Starting at `firstTradeYm`, initializes from the last pre-trade snapshot's shares (if any, else 0)
 *   and accumulates signed trade deltas (`buy`/`split` positive, `sell` negative) with dust clamping.
 */
export function computeEffectiveSharesSeries(
  holdingId: string,
  holdingTrades: readonly HoldingTrade[],
  holdingSnapshots: readonly HoldingSnapshot[],
  maxYearMonth?: string,
): EffectiveSharesPoint[] {
  const snaps = holdingSnapshots
    .filter(
      (s) =>
        s.deleted_at_ms === null &&
        s.holding_id === holdingId &&
        (!maxYearMonth || s.year_month <= maxYearMonth),
    )
    .slice()
    .sort((a, b) => a.year_month.localeCompare(b.year_month));

  const trades = holdingTrades
    .filter(
      (t) =>
        t.deleted_at_ms === null &&
        t.holding_id === holdingId &&
        (!maxYearMonth || t.date.slice(0, 7) <= maxYearMonth),
    )
    .slice()
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.created_at_ms - b.created_at_ms,
    );

  const firstTradeYm = trades.length > 0 ? trades[0].date.slice(0, 7) : null;

  const snapByMonth = new Map<string, HoldingSnapshot>();
  for (const s of snaps) {
    snapByMonth.set(s.year_month, s);
  }

  const tradesByMonth = new Map<string, HoldingTrade[]>();
  for (const t of trades) {
    const ym = t.date.slice(0, 7);
    const list = tradesByMonth.get(ym) ?? [];
    list.push(t);
    tradesByMonth.set(ym, list);
  }

  const allMonths = Array.from(
    new Set([...snapByMonth.keys(), ...tradesByMonth.keys()]),
  ).sort((a, b) => a.localeCompare(b));

  const series: EffectiveSharesPoint[] = [];
  let runningShares = 0;

  for (const ym of allMonths) {
    const snap = snapByMonth.get(ym) ?? null;
    const monthTrades = tradesByMonth.get(ym) ?? [];
    const isTradeActive = firstTradeYm !== null && ym >= firstTradeYm;

    if (!isTradeActive) {
      if (snap) {
        runningShares = cleanShareDust(snap.shares);
      }
    } else {
      for (const t of monthTrades) {
        if (t.type === 'buy' || t.type === 'split') {
          runningShares += t.shares;
        } else {
          runningShares = Math.max(0, runningShares - t.shares);
        }
      }
      runningShares = cleanShareDust(runningShares);
    }

    series.push({
      yearMonth: ym,
      shares: runningShares,
      snapshot: snap,
      trades: monthTrades,
      isTradeActive,
    });
  }

  return series;
}

/**
 * Single-source-of-truth share balance for a holding at `yearMonth` (`YYYY-MM`).
 * Uses hybrid continuity via `computeEffectiveSharesSeries`.
 */
export function getHoldingSharesAtMonth(
  holdingId: string,
  yearMonth: string,
  holdingTrades: readonly HoldingTrade[],
  holdingSnapshots: readonly HoldingSnapshot[],
): number {
  const series = computeEffectiveSharesSeries(
    holdingId,
    holdingTrades,
    holdingSnapshots,
    yearMonth,
  );
  if (series.length === 0) return 0;
  return series[series.length - 1].shares;
}

export interface ComputeHoldingPositionsInput {
  holdings: readonly Holding[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades: readonly HoldingTrade[];
  activeAtYearMonth?: string;
  includeRetired?: boolean;
  includeArchived?: boolean;
}

export interface HoldingPositionSummary {
  holding: Holding;
  shares: number;
  unitPrice: number;
  marketValue: number;
  netInvested: number;
  avgBuyPrice: number;
  unrealizedGain: number;
  unrealizedGainPct: number;
  weightPct: number;
  yearMonth: string | null;
  isRetired: boolean;
}

export function computeHoldingPositions(
  input: ComputeHoldingPositionsInput,
): HoldingPositionSummary[] {
  const {
    holdings,
    holdingSnapshots,
    holdingTrades,
    activeAtYearMonth,
    includeRetired = false,
    includeArchived = false,
  } = input;

  const activeHoldings = holdings.filter(
    (h) => h.deleted_at_ms === null && (includeArchived || h.is_archived === 0),
  );

  const rawPositions: Omit<HoldingPositionSummary, 'weightPct'>[] = [];

  for (const holding of activeHoldings) {
    const isRetired = activeAtYearMonth
      ? !isEntityActiveInMonth(holding.metadata_json, activeAtYearMonth)
      : false;

    if (activeAtYearMonth && !includeRetired && isRetired) {
      continue;
    }

    const meta = parseHoldingMetadata(holding.metadata_json);

    const snaps = holdingSnapshots
      .filter(
        (s) =>
          s.deleted_at_ms === null &&
          s.holding_id === holding.id &&
          (!activeAtYearMonth || s.year_month <= activeAtYearMonth),
      )
      .slice()
      .sort((a, b) => a.year_month.localeCompare(b.year_month));

    const trades = holdingTrades
      .filter(
        (t) =>
          t.deleted_at_ms === null &&
          t.holding_id === holding.id &&
          (!activeAtYearMonth || t.date.slice(0, 7) <= activeAtYearMonth),
      )
      .slice()
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.created_at_ms - b.created_at_ms,
      );

    const series = computeEffectiveSharesSeries(
      holding.id,
      trades,
      snaps,
      activeAtYearMonth,
    );

    const latestSnap = snaps.length > 0 ? snaps[snaps.length - 1] : null;
    const shares = series.length > 0 ? series[series.length - 1].shares : 0;
    const fallbackPrice =
      meta.manualUnitPrice ?? meta.legacyLastUnitPrice ?? 0;
    const unitPrice =
      latestSnap && latestSnap.unit_price > 0
        ? latestSnap.unit_price
        : Number.isFinite(fallbackPrice) && fallbackPrice > 0
          ? fallbackPrice
          : 0;

    let netInvested = 0;

    if (
      trades.length === 0 &&
      meta.initialAvgCost !== undefined &&
      Number.isFinite(meta.initialAvgCost) &&
      meta.initialAvgCost >= 0
    ) {
      netInvested = shares * meta.initialAvgCost;
    } else {
      let prevShares = 0;
      let costBasis = 0;

      for (const pt of series) {
        if (!pt.isTradeActive) {
          if (pt.snapshot) {
            const deltaShares = pt.shares - prevShares;
            if (deltaShares > 0) {
              const price =
                pt.snapshot.unit_price > 0 ? pt.snapshot.unit_price : unitPrice;
              costBasis += deltaShares * price;
            } else if (deltaShares < 0) {
              const avgCost = prevShares > 0 ? costBasis / prevShares : 0;
              const soldShares = Math.min(Math.abs(deltaShares), prevShares);
              costBasis = Math.max(0, costBasis - soldShares * avgCost);
            }
          }
        } else {
          let running = prevShares;
          for (const t of pt.trades) {
            if (t.type === 'buy') {
              costBasis += t.shares * t.unit_price + t.fees;
              running += t.shares;
            } else if (t.type === 'split') {
              running += t.shares;
            } else {
              const avgCost = running > 0 ? costBasis / running : 0;
              const soldShares = Math.min(t.shares, running);
              costBasis = Math.max(0, costBasis - soldShares * avgCost);
              running = cleanShareDust(Math.max(0, running - t.shares));
            }
          }
        }
        prevShares = pt.shares;
      }

      netInvested = costBasis;
    }

    const marketValue = shares * unitPrice;
    const avgBuyPrice = shares > 0 ? netInvested / shares : 0;
    const unrealizedGain = marketValue - netInvested;
    const unrealizedGainPct =
      netInvested > 0 ? (unrealizedGain / netInvested) * 100 : 0;

    rawPositions.push({
      holding,
      shares,
      unitPrice,
      marketValue,
      netInvested,
      avgBuyPrice,
      unrealizedGain,
      unrealizedGainPct,
      yearMonth: latestSnap ? latestSnap.year_month : null,
      isRetired,
    });
  }

  const totalMarketValue = rawPositions.reduce(
    (sum, p) => sum + p.marketValue,
    0,
  );

  return rawPositions
    .map((p) => ({
      ...p,
      weightPct:
        totalMarketValue > 0 ? (p.marketValue / totalMarketValue) * 100 : 0,
    }))
    .sort(
      (a, b) =>
        b.marketValue - a.marketValue ||
        a.holding.sort_order - b.holding.sort_order ||
        a.holding.symbol.localeCompare(b.holding.symbol),
    );
}

export type PortfolioPerformanceRange = '3M' | '6M' | 'YTD' | '1Y' | 'ALL';

export interface BuildPortfolioPerformanceInput {
  holdings: readonly Holding[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades: readonly HoldingTrade[];
  portfolioGroup?: string;
  range?: PortfolioPerformanceRange;
  activeAtYearMonth?: string;
  includeRetired?: boolean;
  includeArchived?: boolean;
}

export interface PortfolioPerformancePoint {
  period: string; // 'YYYY-MM'
  marketValue: number;
  netInvested: number;
  periodNetFlow: number;
  unrealizedGain: number;
  simpleReturnPct: number;
  twrPct: number;
}

export function buildPortfolioPerformanceSeries(
  input: BuildPortfolioPerformanceInput,
): PortfolioPerformancePoint[] {
  const {
    holdings,
    holdingSnapshots,
    holdingTrades,
    portfolioGroup,
    range = 'ALL',
    activeAtYearMonth,
    includeRetired = false,
    includeArchived = false,
  } = input;

  const filteredHoldings = holdings.filter((h) => {
    if (h.deleted_at_ms !== null) return false;
    if (!includeArchived && h.is_archived !== 0) return false;
    if (!includeRetired && activeAtYearMonth && !isEntityActiveInMonth(h.metadata_json, activeAtYearMonth)) {
      return false;
    }
    if (portfolioGroup && portfolioGroup !== 'ALL') {
      const group = h.portfolio_group?.trim() || 'Core Portfolio';
      if (group !== portfolioGroup) return false;
    }
    return true;
  });

  if (filteredHoldings.length === 0) return [];

  const holdingIds = new Set(filteredHoldings.map((h) => h.id));

  const activeSnaps = holdingSnapshots.filter(
    (s) => s.deleted_at_ms === null && holdingIds.has(s.holding_id),
  );
  const activeTrades = holdingTrades
    .filter((t) => t.deleted_at_ms === null && holdingIds.has(t.holding_id))
    .slice()
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.created_at_ms - b.created_at_ms,
    );

  const allPeriods = Array.from(
    new Set([
      ...activeSnaps.map((s) => s.year_month),
      ...activeTrades.map((t) => t.date.slice(0, 7)),
    ]),
  ).sort((a, b) => a.localeCompare(b));

  if (allPeriods.length === 0) return [];

  const effectiveSharesByHolding = new Map<string, Map<string, EffectiveSharesPoint>>();
  for (const h of filteredHoldings) {
    const series = computeEffectiveSharesSeries(h.id, activeTrades, activeSnaps);
    effectiveSharesByHolding.set(
      h.id,
      new Map(series.map((pt) => [pt.yearMonth, pt])),
    );
  }

  // Track per-holding running state across all periods
  const runningShares = new Map<string, number>();
  const costBasis = new Map<string, number>();
  const lastPrice = new Map<string, number>();

  for (const h of filteredHoldings) {
    runningShares.set(h.id, 0);
    costBasis.set(h.id, 0);
    const meta = parseHoldingMetadata(h.metadata_json);
    const fallback = meta.manualUnitPrice ?? meta.legacyLastUnitPrice ?? 0;
    lastPrice.set(h.id, Number.isFinite(fallback) && fallback > 0 ? fallback : 0);
  }

  interface InternalPerfPoint
    extends Omit<PortfolioPerformancePoint, 'twrPct' | 'simpleReturnPct'> {
    totalShares: number;
  }

  const fullSeries: InternalPerfPoint[] = [];

  for (const ym of allPeriods) {
    let marketValue = 0;
    let totalCostBasis = 0;
    let periodNetFlow = 0;
    let periodTotalShares = 0;

    for (const h of filteredHoldings) {
      const pt = effectiveSharesByHolding.get(h.id)?.get(ym);
      const snap = pt?.snapshot ?? null;
      const monthTrades = pt?.trades ?? [];

      let shares = runningShares.get(h.id) ?? 0;
      let basis = costBasis.get(h.id) ?? 0;
      let price = lastPrice.get(h.id) ?? 0;

      if (snap && snap.unit_price > 0) {
        price = snap.unit_price;
        lastPrice.set(h.id, price);
      } else if (price <= 0 && monthTrades.length > 0) {
        const lastTradeWithPrice = [...monthTrades]
          .reverse()
          .find((t) => Number.isFinite(t.unit_price) && t.unit_price > 0);
        if (lastTradeWithPrice) {
          price = lastTradeWithPrice.unit_price;
          lastPrice.set(h.id, price);
        }
      }

      if (pt) {
        if (pt.isTradeActive) {
          let running = shares;
          for (const t of monthTrades) {
            if (t.type === 'buy') {
              const inflow = t.shares * t.unit_price + t.fees;
              basis += inflow;
              running += t.shares;
              periodNetFlow += inflow;
            } else if (t.type === 'split') {
              running += t.shares;
            } else {
              const avgCost = running > 0 ? basis / running : 0;
              const soldShares = Math.min(t.shares, running);
              basis = Math.max(0, basis - soldShares * avgCost);
              running = cleanShareDust(Math.max(0, running - t.shares));
              periodNetFlow -= t.shares * t.unit_price;
            }
          }
          shares = pt.shares;
        } else if (snap) {
          const snapShares = pt.shares;
          const deltaShares = snapShares - shares;
          if (deltaShares > 0) {
            const flow = deltaShares * price;
            basis += flow;
            periodNetFlow += flow;
          } else if (deltaShares < 0) {
            const avgCost = shares > 0 ? basis / shares : 0;
            const soldShares = Math.min(Math.abs(deltaShares), shares);
            basis = Math.max(0, basis - soldShares * avgCost);
            periodNetFlow -= Math.abs(deltaShares) * price;
          }
          shares = snapShares;
        }
      }

      shares = cleanShareDust(shares);
      runningShares.set(h.id, shares);
      costBasis.set(h.id, basis);

      marketValue += shares * price;
      totalCostBasis += basis;
      periodTotalShares += shares;
    }

    fullSeries.push({
      period: ym,
      marketValue,
      netInvested: totalCostBasis,
      periodNetFlow,
      unrealizedGain: marketValue - totalCostBasis,
      totalShares: periodTotalShares,
    });
  }

  let sliced = fullSeries;
  if (range === '3M') {
    sliced = fullSeries.slice(-3);
  } else if (range === '6M') {
    sliced = fullSeries.slice(-6);
  } else if (range === '1Y') {
    sliced = fullSeries.slice(-12);
  } else if (range === 'YTD' && fullSeries.length > 0) {
    const latestYear = fullSeries[fullSeries.length - 1].period.slice(0, 4);
    sliced = fullSeries.filter((p) => p.period.startsWith(latestYear));
  }

  // Compute chained Modified Dietz Time-Weighted Return (TWR) & Simple Return % over the selected range
  let cumTwr = 1;
  return sliced.map((pt, idx) => {
    const { totalShares, ...publicPt } = pt;
    const simpleReturnPct =
      publicPt.netInvested > 0
        ? (publicPt.unrealizedGain / publicPt.netInvested) * 100
        : 0;

    if (idx === 0) {
      cumTwr = 1;
      return { ...publicPt, simpleReturnPct, twrPct: 0 };
    }

    const V0 = sliced[idx - 1].marketValue;
    const V1 = publicPt.marketValue;
    const F = publicPt.periodNetFlow;

    let r = 0;
    if (V1 === 0 && totalShares > 0) {
      r = 0;
    } else if (V0 <= 1) {
      r = F > 1 && V1 > 0 ? (V1 - F) / F : 0;
    } else {
      const denom = V0 + 0.5 * F;
      if (F < 0 && (V1 === 0 || denom <= 0.1 * V0)) {
        r = (V1 - V0 - F) / V0;
      } else if (denom > 1) {
        r = (V1 - V0 - F) / denom;
      } else {
        r = 0;
      }
    }

    r = Math.max(-1, r);
    cumTwr = Math.max(0, cumTwr * (1 + r));
    return {
      ...publicPt,
      simpleReturnPct,
      twrPct: (cumTwr - 1) * 100,
    };
  });
}

export interface ComputeSnapshotAfterTradeInput {
  holdingId: string;
  yearMonth: string;
  existingSnapshots: readonly HoldingSnapshot[];
  tradesInMonth: readonly HoldingTrade[];
  overrideUnitPrice?: number;
  fallbackUnitPrice?: number;
}

export interface HoldingSnapshotUpsertPayload {
  holding_id: string;
  year_month: string;
  shares: number;
  unit_price: number;
}

export function computeSnapshotAfterTrade(
  input: ComputeSnapshotAfterTradeInput,
): HoldingSnapshotUpsertPayload {
  const {
    holdingId,
    yearMonth,
    existingSnapshots,
    tradesInMonth,
    overrideUnitPrice,
    fallbackUnitPrice,
  } = input;

  const activeSnaps = existingSnapshots
    .filter((s) => s.deleted_at_ms === null && s.holding_id === holdingId)
    .slice()
    .sort((a, b) => a.year_month.localeCompare(b.year_month));

  const existingSnap = activeSnaps.find((s) => s.year_month === yearMonth);
  const prevSnaps = activeSnaps.filter((s) => s.year_month < yearMonth);
  const prevSnap =
    prevSnaps.length > 0 ? prevSnaps[prevSnaps.length - 1] : null;

  let shares = cleanShareDust(prevSnap ? prevSnap.shares : 0);

  const sortedTrades = tradesInMonth
    .filter(
      (t) =>
        t.deleted_at_ms === null &&
        t.holding_id === holdingId &&
        t.date.slice(0, 7) === yearMonth,
    )
    .slice()
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.created_at_ms - b.created_at_ms,
    );

  for (const t of sortedTrades) {
    if (t.type === 'buy') {
      shares += t.shares;
    } else {
      shares = Math.max(0, shares - t.shares);
    }
  }
  shares = cleanShareDust(shares);

  let unitPrice = 0;
  if (
    overrideUnitPrice !== undefined &&
    Number.isFinite(overrideUnitPrice) &&
    overrideUnitPrice > 0
  ) {
    unitPrice = overrideUnitPrice;
  } else {
    if (existingSnap && existingSnap.unit_price > 0) {
      unitPrice = existingSnap.unit_price;
    } else {
      const lastTradeWithPrice = [...sortedTrades]
        .reverse()
        .find((t) => Number.isFinite(t.unit_price) && t.unit_price > 0);
      if (lastTradeWithPrice) {
        unitPrice = lastTradeWithPrice.unit_price;
      } else if (
        fallbackUnitPrice !== undefined &&
        Number.isFinite(fallbackUnitPrice) &&
        fallbackUnitPrice > 0
      ) {
        unitPrice = fallbackUnitPrice;
      }
    }
  }

  return {
    holding_id: holdingId,
    year_month: yearMonth,
    shares,
    unit_price: unitPrice,
  };
}
