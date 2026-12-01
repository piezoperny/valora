/**
 * Pure TypeScript Portfolio Breakdown (`src/domain/portfolio.ts`).
 *
 * Upgraded to Valora v2 `Holding` / `HoldingSnapshot` (zero derived `total_value`,
 * `current_shares`, or `last_unit_price` columns), delegating multi-asset, liability,
 * and `quoteCache` math to `src/domain/wealth.ts`.
 */

import type { QuoteCacheMap } from '../market/quoteCache';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
} from '../types/models';
import {
  computeCreditUtilization,
  computeWealthSnapshot,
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
  quoteCache?: QuoteCacheMap;
  useQuoteCacheFallback?: boolean;
}

export interface EtfPositionSummary {
  holding: Holding;
  value: number;
  shares: number;
  unitPrice: number;
  yearMonth: string | null;
  usedQuoteCache: boolean;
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
  quoteCache,
  useQuoteCacheFallback = false,
}: ComputePortfolioInput): PortfolioBreakdown {
  const resolvedHoldingSnapshots = holdingSnapshots ?? etfSnapshots ?? [];

  const wealth = computeWealthSnapshot({
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots: resolvedHoldingSnapshots,
    quoteCache,
    useQuoteCacheFallback,
  });

  const creditUtilization = computeCreditUtilization(accounts, accountSnapshots);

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
    usedQuoteCache: item.usedQuoteCache,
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
