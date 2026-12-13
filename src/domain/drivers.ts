/**
 * Pure TypeScript Net Worth Drivers: Saved vs. Grown (`src/domain/drivers.ts`).
 *
 * Implements Hydrogen Plan §4.3 Snapshot Decomposition:
 *   Grown_{h,t} = shares_{h,t-1} * (price_{h,t} - price_{h,t-1})
 *   Grown_t     = sum_h Grown_{h,t} + sum_{a in revaluedAssets} DeltaBalance_{a,t}
 *   Saved_t     = DeltaNetWorth_t - Grown_t
 *
 * Invariant: Saved_t + Grown_t === DeltaNetWorth_t for every period t.
 */

import {
  type Account,
  type AccountGroupType,
  type AccountSnapshot,
  type Holding,
  type HoldingSnapshot,
  type HoldingTrade,
  type MonthlySnapshot,
} from '../types/models';
import { isAccountLiability, parseHoldingMetadata } from './wealth';

export type DriversGranularity = 'monthly' | 'quarterly' | 'yearly';

export const DEFAULT_REVALUED_ASSET_GROUPS: ReadonlySet<AccountGroupType> = new Set([
  'real_estate',
  'vehicle',
  'venture',
]);

export interface DriversComputeInput {
  monthlySnapshots: readonly MonthlySnapshot[];
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades?: readonly HoldingTrade[];
  portfolioGroup?: string; // optional filter to a single portfolio_group
  granularity?: DriversGranularity; // default 'monthly'
  fromYearMonth?: string;
  toYearMonth?: string;
  revaluedAssetGroups?: ReadonlySet<AccountGroupType>;
}

export interface DriversPeriodPoint {
  period: string; // 'YYYY-MM' | 'YYYY-Q#' | 'YYYY'
  saved: number;
  grown: number;
  deltaNetWorth: number;
  cumulativeSaved: number;
  cumulativeGrown: number;
  cumulativeNetWorthChange: number;
  grownByPortfolioGroup: Record<string, number>;
  contributionsByPortfolioGroup: Record<string, number>;
  totalContributions: number;
}

export interface HoldingContributionSummary {
  holdingId: string;
  symbol: string;
  name: string;
  portfolioGroup: string;
  totalContributions: number;
}

export interface PortfolioContributionSummary {
  portfolioGroup: string;
  totalContributions: number;
}

export interface InvestmentShareShift {
  startPeriod: string | null;
  endPeriod: string | null;
  startInvestedPct: number;
  currentInvestedPct: number;
  shiftPct: number;
}

export interface NetWorthDriversResult {
  granularity: DriversGranularity;
  portfolioGroupFilter: string | null;
  portfolioGroups: string[];
  periods: DriversPeriodPoint[];
  totalSaved: number;
  totalGrown: number;
  totalNetWorthChange: number;
  totalContributions: number;
  investmentShareShift: InvestmentShareShift;
  contributionsByHolding: HoldingContributionSummary[];
  contributionsByPortfolioGroup: PortfolioContributionSummary[];
}

function toPeriodKey(yearMonth: string, granularity: DriversGranularity): string {
  if (granularity === 'yearly') {
    return yearMonth.slice(0, 4);
  }
  if (granularity === 'quarterly') {
    const year = yearMonth.slice(0, 4);
    const rawMonth = Number(yearMonth.slice(5, 7));
    const clampedMonth = Number.isFinite(rawMonth)
      ? Math.min(12, Math.max(1, Math.trunc(rawMonth)))
      : 1;
    const q = Math.ceil(clampedMonth / 3);
    return `${year}-Q${q}`;
  }
  return yearMonth;
}

/**
 * Computes Snapshot Decomposition ("Saved vs. Grown") and Net Contributions
 * across sorted monthly snapshots.
 */
export function computeNetWorthDrivers(
  input: DriversComputeInput,
): NetWorthDriversResult {
  const {
    monthlySnapshots,
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots,
    holdingTrades = [],
    portfolioGroup,
    granularity = 'monthly',
    fromYearMonth,
    toYearMonth,
    revaluedAssetGroups = DEFAULT_REVALUED_ASSET_GROUPS,
  } = input;

  const groupFilter = portfolioGroup?.trim() || null;

  // Collect all non-deleted portfolio groups BEFORE applying groupFilter
  const nonDeletedHoldings = holdings.filter((h) => h.deleted_at_ms === null);
  const portfolioGroupSet = new Set<string>();
  for (let i = 0; i < nonDeletedHoldings.length; i++) {
    portfolioGroupSet.add(
      nonDeletedHoldings[i].portfolio_group?.trim() || 'Core Portfolio',
    );
  }
  const portfolioGroups = Array.from(portfolioGroupSet).sort((a, b) =>
    a.localeCompare(b),
  );

  // Collect sorted unique active months from monthlySnapshots
  const allMonthsSet = new Set<string>();
  for (let i = 0; i < monthlySnapshots.length; i++) {
    const ms = monthlySnapshots[i];
    if (ms.deleted_at_ms === null) {
      allMonthsSet.add(ms.year_month);
    }
  }
  const allMonths = Array.from(allMonthsSet).sort((a, b) => a.localeCompare(b));

  const emptyResult: NetWorthDriversResult = {
    granularity,
    portfolioGroupFilter: groupFilter,
    portfolioGroups,
    periods: [],
    totalSaved: 0,
    totalGrown: 0,
    totalNetWorthChange: 0,
    totalContributions: 0,
    investmentShareShift: {
      startPeriod: null,
      endPeriod: null,
      startInvestedPct: 0,
      currentInvestedPct: 0,
      shiftPct: 0,
    },
    contributionsByHolding: [],
    contributionsByPortfolioGroup: [],
  };

  if (allMonths.length === 0) return emptyResult;

  // Active accounts & holdings (include archived? historical snapshots should still count if not deleted,
  // matching deleted_at_ms === null; we exclude deleted rows).
  const activeAccounts = accounts.filter((a) => a.deleted_at_ms === null);
  const activeHoldings =
    groupFilter === null
      ? nonDeletedHoldings
      : nonDeletedHoldings.filter(
          (h) => (h.portfolio_group?.trim() || 'Core Portfolio') === groupFilter,
        );

  // Index account snapshots: Map<yearMonth, Map<accountId, balance>>
  const accByMonth = new Map<string, Map<string, number>>();
  for (let i = 0; i < accountSnapshots.length; i++) {
    const s = accountSnapshots[i];
    if (s.deleted_at_ms !== null) continue;
    let m = accByMonth.get(s.year_month);
    if (!m) {
      m = new Map();
      accByMonth.set(s.year_month, m);
    }
    m.set(s.account_id, s.balance);
  }

  // Index holding snapshots: Map<yearMonth, Map<holdingId, { shares, unitPrice }>>
  const holdByMonth = new Map<
    string,
    Map<string, { shares: number; unitPrice: number }>
  >();
  for (let i = 0; i < holdingSnapshots.length; i++) {
    const s = holdingSnapshots[i];
    if (s.deleted_at_ms !== null) continue;
    let m = holdByMonth.get(s.year_month);
    if (!m) {
      m = new Map();
      holdByMonth.set(s.year_month, m);
    }
    m.set(s.holding_id, { shares: s.shares, unitPrice: s.unit_price });
  }

  // Index split trades: Map<yearMonth, Map<holdingId, totalSplitShares>>
  const splitDeltaByMonth = new Map<string, Map<string, number>>();
  for (let i = 0; i < holdingTrades.length; i++) {
    const t = holdingTrades[i];
    if (t.deleted_at_ms !== null || t.type !== 'split') continue;
    if (!Number.isFinite(t.shares) || t.shares === 0) continue;
    const ym = t.date.slice(0, 7);
    let m = splitDeltaByMonth.get(ym);
    if (!m) {
      m = new Map();
      splitDeltaByMonth.set(ym, m);
    }
    m.set(t.holding_id, (m.get(t.holding_id) ?? 0) + t.shares);
  }

  // Filter target months while retaining prior month t_0 as baseline if available
  const targetMonths = allMonths.filter((ym) => {
    if (fromYearMonth && ym < fromYearMonth) return false;
    if (toYearMonth && ym > toYearMonth) return false;
    return true;
  });

  if (targetMonths.length === 0) return emptyResult;

  const firstTargetIdx = allMonths.indexOf(targetMonths[0]);
  const startIdx = firstTargetIdx > 0 ? firstTargetIdx - 1 : 0;
  const endIdx = allMonths.indexOf(targetMonths[targetMonths.length - 1]);
  const evalMonths = allMonths.slice(startIdx, endIdx + 1);

  // Resolve each holding's effective { shares, unitPrice } ONCE per month so
  // computeMonthState and the Saved vs Grown decomposition always use identical prices.
  const resolvedHoldByMonth = new Map<
    string,
    Map<string, { shares: number; unitPrice: number }>
  >();
  for (let mIdx = 0; mIdx <= endIdx; mIdx++) {
    resolvedHoldByMonth.set(allMonths[mIdx], new Map());
  }

  for (let i = 0; i < activeHoldings.length; i++) {
    const h = activeHoldings[i];
    const meta = parseHoldingMetadata(h.metadata_json);
    const metaFallback = meta.manualUnitPrice ?? meta.legacyLastUnitPrice ?? 0;
    const validMetaFallback =
      Number.isFinite(metaFallback) && metaFallback > 0 ? metaFallback : 0;

    let carriedPrice = 0;
    for (let mIdx = 0; mIdx <= endIdx; mIdx++) {
      const ym = allMonths[mIdx];
      const rawPos = holdByMonth.get(ym)?.get(h.id);
      const shares = rawPos ? rawPos.shares : 0;

      let unitPrice: number;
      if (rawPos && Number.isFinite(rawPos.unitPrice) && rawPos.unitPrice > 0) {
        unitPrice = rawPos.unitPrice;
        carriedPrice = unitPrice;
      } else if (carriedPrice > 0) {
        unitPrice = carriedPrice;
      } else {
        unitPrice = validMetaFallback;
      }

      resolvedHoldByMonth.get(ym)!.set(h.id, { shares, unitPrice });
    }
  }

  if (evalMonths.length < 2) {
    // Only 1 month available: compute investment share shift at that single month, no transitions
    const ym = evalMonths[0];
    const accMap = accByMonth.get(ym);
    const holdMap = resolvedHoldByMonth.get(ym);
    let totalAssets = 0;
    let totalHoldings = 0;
    for (let i = 0; i < activeHoldings.length; i++) {
      const pos = holdMap?.get(activeHoldings[i].id);
      if (pos) {
        const val = pos.shares * pos.unitPrice;
        totalHoldings += val;
        totalAssets += val;
      }
    }
    if (groupFilter === null) {
      for (let i = 0; i < activeAccounts.length; i++) {
        const a = activeAccounts[i];
        if (isAccountLiability(a)) continue;
        totalAssets += accMap?.get(a.id) ?? 0;
      }
    }
    const investedPct = totalAssets > 0 ? (totalHoldings / totalAssets) * 100 : 0;
    return {
      ...emptyResult,
      portfolioGroups,
      investmentShareShift: {
        startPeriod: toPeriodKey(ym, granularity),
        endPeriod: toPeriodKey(ym, granularity),
        startInvestedPct: investedPct,
        currentInvestedPct: investedPct,
        shiftPct: 0,
      },
    };
  }

  interface MonthlyState {
    yearMonth: string;
    netWorth: number;
    totalAssets: number;
    totalHoldings: number;
    investedPct: number;
  }

  const computeMonthState = (ym: string): MonthlyState => {
    const accMap = accByMonth.get(ym);
    const holdMap = resolvedHoldByMonth.get(ym);
    let totalHoldings = 0;
    for (let i = 0; i < activeHoldings.length; i++) {
      const pos = holdMap?.get(activeHoldings[i].id);
      if (pos) {
        totalHoldings += pos.shares * pos.unitPrice;
      }
    }

    let otherAssets = 0;
    let liabilities = 0;
    if (groupFilter === null) {
      for (let i = 0; i < activeAccounts.length; i++) {
        const a = activeAccounts[i];
        const bal = accMap?.get(a.id) ?? 0;
        if (isAccountLiability(a)) {
          liabilities += Math.abs(bal);
        } else {
          otherAssets += bal;
        }
      }
    }

    const totalAssets = totalHoldings + otherAssets;
    const netWorth = totalAssets - liabilities;
    const investedPct = totalAssets > 0 ? (totalHoldings / totalAssets) * 100 : 0;

    return {
      yearMonth: ym,
      netWorth,
      totalAssets,
      totalHoldings,
      investedPct,
    };
  };

  const states = evalMonths.map(computeMonthState);

  interface MonthlyDecomposition {
    yearMonth: string;
    saved: number;
    grown: number;
    deltaNetWorth: number;
    grownByPortfolioGroup: Record<string, number>;
    contributionsByPortfolioGroup: Record<string, number>;
    totalContributions: number;
  }

  const holdingContribMap = new Map<string, number>();
  const portfolioContribMap = new Map<string, number>();
  const monthlyDecomps: MonthlyDecomposition[] = [];

  for (let idx = 1; idx < states.length; idx++) {
    const prevYm = states[idx - 1].yearMonth;
    const currYm = states[idx].yearMonth;
    const prevHoldMap = resolvedHoldByMonth.get(prevYm);
    const currHoldMap = resolvedHoldByMonth.get(currYm);
    const prevAccMap = accByMonth.get(prevYm);
    const currAccMap = accByMonth.get(currYm);
    const currSplits = splitDeltaByMonth.get(currYm);

    let grownHoldings = 0;
    let totalContributions = 0;
    const grownByPortfolioGroup: Record<string, number> = {};
    const contributionsByPortfolioGroup: Record<string, number> = {};

    for (let i = 0; i < activeHoldings.length; i++) {
      const h = activeHoldings[i];
      const pg = h.portfolio_group?.trim() || 'Core Portfolio';
      const prevPos = prevHoldMap?.get(h.id) ?? { shares: 0, unitPrice: 0 };
      const currPos = currHoldMap?.get(h.id) ?? { shares: 0, unitPrice: prevPos.unitPrice };
      const currShares = currPos.shares;
      const effectiveCurrPrice = currPos.unitPrice;

      let prevShares = prevPos.shares;
      let prevPrice = prevPos.unitPrice;

      // Adjust previous share count & unit price for stock splits in currYm
      // while preserving pre-split total value (prevShares * prevPrice).
      const splitDelta = currSplits?.get(h.id) ?? 0;
      if (splitDelta !== 0 && prevShares > 0) {
        const adjustedPrevShares = prevShares + splitDelta;
        if (adjustedPrevShares > 0) {
          prevPrice = (prevShares * prevPrice) / adjustedPrevShares;
          prevShares = adjustedPrevShares;
        }
      }

      // Grown_{h,t} = shares_{h,t-1} * (price_{h,t} - price_{h,t-1})
      const holdingGrown = prevShares * (effectiveCurrPrice - prevPrice);
      grownHoldings += holdingGrown;
      grownByPortfolioGroup[pg] = (grownByPortfolioGroup[pg] ?? 0) + holdingGrown;

      // Contribution_{h,t} = (shares_{h,t} - shares_{h,t-1}) * price_{h,t}
      const deltaShares = currShares - prevShares;
      const contrib = deltaShares * effectiveCurrPrice;
      totalContributions += contrib;
      contributionsByPortfolioGroup[pg] =
        (contributionsByPortfolioGroup[pg] ?? 0) + contrib;
      holdingContribMap.set(h.id, (holdingContribMap.get(h.id) ?? 0) + contrib);
      portfolioContribMap.set(pg, (portfolioContribMap.get(pg) ?? 0) + contrib);
    }

    let grownRevaluedAssets = 0;
    if (groupFilter === null) {
      for (let i = 0; i < activeAccounts.length; i++) {
        const a = activeAccounts[i];
        if (isAccountLiability(a)) continue;
        if (!revaluedAssetGroups.has(a.group_type)) continue;
        const prevBal = prevAccMap?.get(a.id) ?? 0;
        const currBal = currAccMap?.get(a.id) ?? 0;
        // Only classify continuous ownership balance changes as revaluation;
        // treat 0 -> >0 acquisitions and >0 -> 0 disposals as balance-sheet transfers.
        if (prevBal > 0 && currBal > 0) {
          grownRevaluedAssets += currBal - prevBal;
        }
      }
    }

    const deltaNetWorth = states[idx].netWorth - states[idx - 1].netWorth;
    const grown = grownHoldings + grownRevaluedAssets;
    const saved = deltaNetWorth - grown;

    monthlyDecomps.push({
      yearMonth: currYm,
      saved,
      grown,
      deltaNetWorth,
      grownByPortfolioGroup,
      contributionsByPortfolioGroup,
      totalContributions,
    });
  }

  // Group into requested granularity ('monthly' | 'quarterly' | 'yearly')
  const periodOrder: string[] = [];
  const periodBuckets = new Map<
    string,
    {
      saved: number;
      grown: number;
      deltaNetWorth: number;
      grownByPortfolioGroup: Record<string, number>;
      contributionsByPortfolioGroup: Record<string, number>;
      totalContributions: number;
    }
  >();

  for (let i = 0; i < monthlyDecomps.length; i++) {
    const d = monthlyDecomps[i];
    const pKey = toPeriodKey(d.yearMonth, granularity);
    let bucket = periodBuckets.get(pKey);
    if (!bucket) {
      bucket = {
        saved: 0,
        grown: 0,
        deltaNetWorth: 0,
        grownByPortfolioGroup: {},
        contributionsByPortfolioGroup: {},
        totalContributions: 0,
      };
      periodBuckets.set(pKey, bucket);
      periodOrder.push(pKey);
    }
    bucket.saved += d.saved;
    bucket.grown += d.grown;
    bucket.deltaNetWorth += d.deltaNetWorth;
    bucket.totalContributions += d.totalContributions;

    for (const [pg, val] of Object.entries(d.grownByPortfolioGroup)) {
      bucket.grownByPortfolioGroup[pg] =
        (bucket.grownByPortfolioGroup[pg] ?? 0) + val;
    }
    for (const [pg, val] of Object.entries(d.contributionsByPortfolioGroup)) {
      bucket.contributionsByPortfolioGroup[pg] =
        (bucket.contributionsByPortfolioGroup[pg] ?? 0) + val;
    }
  }

  let cumulativeSaved = 0;
  let cumulativeGrown = 0;
  let totalContributions = 0;

  const periods: DriversPeriodPoint[] = periodOrder.map((period) => {
    const b = periodBuckets.get(period)!;
    cumulativeSaved += b.saved;
    cumulativeGrown += b.grown;
    totalContributions += b.totalContributions;
    return {
      period,
      saved: b.saved,
      grown: b.grown,
      deltaNetWorth: b.deltaNetWorth,
      cumulativeSaved,
      cumulativeGrown,
      cumulativeNetWorthChange: cumulativeSaved + cumulativeGrown,
      grownByPortfolioGroup: b.grownByPortfolioGroup,
      contributionsByPortfolioGroup: b.contributionsByPortfolioGroup,
      totalContributions: b.totalContributions,
    };
  });

  const firstState = states[0];
  const lastState = states[states.length - 1];

  const contributionsByHolding: HoldingContributionSummary[] = activeHoldings
    .map((h) => ({
      holdingId: h.id,
      symbol: h.symbol,
      name: h.name,
      portfolioGroup: h.portfolio_group?.trim() || 'Core Portfolio',
      totalContributions: holdingContribMap.get(h.id) ?? 0,
    }))
    .sort((a, b) => b.totalContributions - a.totalContributions);

  const contributionsByPortfolioGroup: PortfolioContributionSummary[] = portfolioGroups
    .map((pg) => ({
      portfolioGroup: pg,
      totalContributions: portfolioContribMap.get(pg) ?? 0,
    }))
    .sort((a, b) => b.totalContributions - a.totalContributions);

  return {
    granularity,
    portfolioGroupFilter: groupFilter,
    portfolioGroups,
    periods,
    totalSaved: cumulativeSaved,
    totalGrown: cumulativeGrown,
    totalNetWorthChange: cumulativeSaved + cumulativeGrown,
    totalContributions,
    investmentShareShift: {
      startPeriod: toPeriodKey(firstState.yearMonth, granularity),
      endPeriod: toPeriodKey(lastState.yearMonth, granularity),
      startInvestedPct: firstState.investedPct,
      currentInvestedPct: lastState.investedPct,
      shiftPct: lastState.investedPct - firstState.investedPct,
    },
    contributionsByHolding,
    contributionsByPortfolioGroup,
  };
}
