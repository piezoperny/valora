import { describe, expect, it } from 'vitest';
import {
  computeCreditUtilization,
  computeWealthSnapshot,
} from '../../src/domain/wealth';
import type { QuoteCacheMap } from '../../src/market/quoteCache';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
} from '../../src/types/models';

function makeAccount(
  id: string,
  name: string,
  group_type: Account['group_type'],
  overrides: Partial<Account> = {},
): Account {
  return {
    id,
    name,
    group_type,
    is_liability: group_type === 'loan' || group_type === 'credit_card' ? 1 : 0,
    country_code: 'IT',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeHolding(
  id: string,
  symbol: string,
  overrides: Partial<Holding> = {},
): Holding {
  return {
    id,
    symbol,
    quote_ticker: symbol,
    exchange_label: 'XETRA',
    name: symbol,
    asset_class: 'etf',
    portfolio_group: 'Core Portfolio',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

describe('wealth.ts — Multi-Asset, Liabilities & Credit Utilization', () => {
  it('aggregates all 9 account group types, holdings, and computes TotalNetWorth = TotalAssets - TotalLiabilities', () => {
    const accounts: Account[] = [
      makeAccount('a1', 'Checking', 'cash_liquidity'),
      makeAccount('a2', 'Wallet', 'cash_on_hand'),
      makeAccount('a3', 'HYSA', 'savings'),
      makeAccount('a4', 'Home', 'real_estate'),
      makeAccount('a5', 'Car', 'vehicle'),
      makeAccount('a6', 'Startup', 'venture'),
      makeAccount('a7', 'Pension', 'pension'),
      makeAccount('a8', 'Mortgage', 'loan'),
      makeAccount('a9', 'Amex', 'credit_card', {
        metadata_json: JSON.stringify({ creditLimit: 5000 }),
      }),
    ];

    const holdings: Holding[] = [
      makeHolding('h1', 'VWCE', { asset_class: 'etf', portfolio_group: 'Core Portfolio' }),
      makeHolding('h2', 'BTC', { asset_class: 'crypto', portfolio_group: 'Crypto Portfolio' }),
    ];

    const accountSnapshots: AccountSnapshot[] = [
      { id: '2026-11:a1', year_month: '2026-11', account_id: 'a1', balance: 4000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a2', year_month: '2026-11', account_id: 'a2', balance: 500, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a3', year_month: '2026-11', account_id: 'a3', balance: 10000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a4', year_month: '2026-11', account_id: 'a4', balance: 250000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a5', year_month: '2026-11', account_id: 'a5', balance: 15000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a6', year_month: '2026-11', account_id: 'a6', balance: 20000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a7', year_month: '2026-11', account_id: 'a7', balance: 30000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a8', year_month: '2026-11', account_id: 'a8', balance: 180000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a9', year_month: '2026-11', account_id: 'a9', balance: 1500, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const holdingSnapshots: HoldingSnapshot[] = [
      { id: '2026-11:h1', year_month: '2026-11', holding_id: 'h1', shares: 100, unit_price: 120, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:h2', year_month: '2026-11', holding_id: 'h2', shares: 0.5, unit_price: 60000, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const summary = computeWealthSnapshot({
      accounts,
      holdings,
      accountSnapshots,
      holdingSnapshots,
      yearMonth: '2026-11',
    });

    expect(summary.cashAndBank).toBe(4500);
    expect(summary.savings).toBe(10000);
    expect(summary.totalLiquidity).toBe(14500);
    expect(summary.realEstate).toBe(250000);
    expect(summary.vehicles).toBe(15000);
    expect(summary.ventures).toBe(20000);
    expect(summary.pension).toBe(30000);
    expect(summary.totalOtherAssets).toBe(315000);
    expect(summary.totalHoldings).toBe(42000); // 12000 + 30000
    expect(summary.totalAssets).toBe(371500);
    expect(summary.totalLiabilities).toBe(181500);
    expect(summary.totalNetWorth).toBe(190000);
    expect(summary.byPortfolioGroup.map((g) => g.portfolioGroup)).toEqual([
      'Crypto Portfolio',
      'Core Portfolio',
    ]);
    expect(summary.byAssetClass.map((c) => c.assetClass)).toEqual(['crypto', 'etf']);
  });

  it('computes per-card and aggregate credit utilization', () => {
    const accounts: Account[] = [
      makeAccount('cc1', 'Visa', 'credit_card', {
        metadata_json: JSON.stringify({ creditLimit: 4000 }),
      }),
      makeAccount('cc2', 'Mastercard', 'credit_card', {
        metadata_json: JSON.stringify({ creditLimit: 6000 }),
      }),
      makeAccount('cc3', 'NoLimitCard', 'credit_card', {
        metadata_json: '{}',
      }),
    ];
    const snaps: AccountSnapshot[] = [
      { id: '2026-11:cc1', year_month: '2026-11', account_id: 'cc1', balance: 1000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:cc2', year_month: '2026-11', account_id: 'cc2', balance: 1500, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:cc3', year_month: '2026-11', account_id: 'cc3', balance: 500, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const util = computeCreditUtilization(accounts, snaps, '2026-11');
    expect(util.cards).toHaveLength(2);
    expect(util.totalBalance).toBe(2500);
    expect(util.totalCreditLimit).toBe(10000);
    expect(util.aggregateUtilization).toBeCloseTo(0.25, 6);
    expect(util.aggregateUtilizationPct).toBeCloseTo(25, 6);
  });

  it('preserves non-zero historical unit_price and only applies quoteCache fallback when snapshot is missing or unit_price <= 0', () => {
    const holdings = [
      makeHolding('h1', 'VWCE'),
      makeHolding('h2', 'IWDA'),
      makeHolding('h3', 'EIMI'),
    ];
    const holdingSnapshots: HoldingSnapshot[] = [
      // Historical snapshot with non-zero unit_price -> must NOT be overwritten
      { id: '2024-01:h1', year_month: '2024-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
      // Snapshot with unit_price: 0 -> falls back to quoteCache
      { id: '2024-01:h2', year_month: '2024-01', holding_id: 'h2', shares: 5, unit_price: 0, updated_at_ms: 1, deleted_at_ms: null },
      // h3 has no snapshot (0 shares) -> falls back to quoteCache for unitPrice, value remains 0
    ];
    const quoteCache: QuoteCacheMap = {
      h1: { price: 115, updatedAt: '2026-11-20', symbol: 'VWCE' },
      h2: { price: 80, updatedAt: '2026-11-20', symbol: 'IWDA' },
      h3: { price: 30, updatedAt: '2026-11-20', symbol: 'EIMI' },
    };

    const withCache = computeWealthSnapshot({
      accounts: [],
      holdings,
      accountSnapshots: [],
      holdingSnapshots,
      yearMonth: '2024-01',
      quoteCache,
      useQuoteCacheFallback: true,
    });
    expect(withCache.holdingItems[0].unitPrice).toBe(100);
    expect(withCache.holdingItems[0].usedQuoteCache).toBe(false);
    expect(withCache.holdingItems[1].unitPrice).toBe(80);
    expect(withCache.holdingItems[1].usedQuoteCache).toBe(true);
    expect(withCache.holdingItems[2].unitPrice).toBe(30);
    expect(withCache.holdingItems[2].usedQuoteCache).toBe(true);
    expect(withCache.totalHoldings).toBe(10 * 100 + 5 * 80);
  });
});
