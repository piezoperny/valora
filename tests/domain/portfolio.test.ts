import { describe, expect, it } from 'vitest';
import { computePortfolioBreakdown } from '../../src/domain/portfolio';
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
  overrides: Partial<Account> = {},
): Account {
  return {
    id,
    name,
    group_type: 'cash_liquidity',
    is_liability: 0,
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
    name: `${symbol} ETF`,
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

function makeAccountSnapshot(
  accountId: string,
  yearMonth: string,
  balance: number,
  deletedAt: number | null = null,
): AccountSnapshot {
  return {
    id: `${yearMonth}:${accountId}`,
    year_month: yearMonth,
    account_id: accountId,
    balance,
    updated_at_ms: 1000,
    deleted_at_ms: deletedAt,
  };
}

function makeHoldingSnapshot(
  holdingId: string,
  yearMonth: string,
  shares: number,
  unitPrice: number,
  deletedAt: number | null = null,
): HoldingSnapshot {
  return {
    id: `${yearMonth}:${holdingId}`,
    year_month: yearMonth,
    holding_id: holdingId,
    shares,
    unit_price: unitPrice,
    updated_at_ms: 1000,
    deleted_at_ms: deletedAt,
  };
}

describe('computePortfolioBreakdown (v2)', () => {
  it('returns zeroed totals and empty arrays for empty inputs', () => {
    const result = computePortfolioBreakdown({
      accounts: [],
      holdings: [],
      accountSnapshots: [],
      holdingSnapshots: [],
    });

    expect(result.totalEtfs).toBe(0);
    expect(result.totalCash).toBe(0);
    expect(result.totalPortfolio).toBe(0);
    expect(result.totalNetWorth).toBe(0);
    expect(result.etfsPct).toBe(0);
    expect(result.cashPct).toBe(0);
    expect(result.etfPositions).toEqual([]);
    expect(result.cashAccounts).toEqual([]);
  });

  it('filters out archived and soft-deleted holdings, accounts, and snapshots', () => {
    const hActive = makeHolding('h1', 'VWCE');
    const hArchived = makeHolding('h2', 'SWRD', { is_archived: 1 });
    const hDeleted = makeHolding('h3', 'XEON', { deleted_at_ms: 9999 });

    const aActive = makeAccount('a1', 'Main Checking');
    const aArchived = makeAccount('a2', 'Old Savings', { is_archived: 1 });
    const aDeleted = makeAccount('a3', 'Closed Bank', { deleted_at_ms: 8888 });

    const result = computePortfolioBreakdown({
      accounts: [aActive, aArchived, aDeleted],
      holdings: [hActive, hArchived, hDeleted],
      accountSnapshots: [
        makeAccountSnapshot('a1', '2026-10', 2000),
        makeAccountSnapshot('a1', '2026-11', 5000, 12345),
        makeAccountSnapshot('a2', '2026-11', 9000),
        makeAccountSnapshot('a3', '2026-11', 7000),
      ],
      holdingSnapshots: [
        makeHoldingSnapshot('h1', '2026-10', 10, 100),
        makeHoldingSnapshot('h1', '2026-11', 15, 110, 54321), // soft-deleted
        makeHoldingSnapshot('h2', '2026-11', 50, 50),
        makeHoldingSnapshot('h3', '2026-11', 20, 140),
      ],
    });

    expect(result.etfPositions).toHaveLength(1);
    expect(result.etfPositions[0].holding.id).toBe('h1');
    expect(result.etfPositions[0].value).toBe(1000);
    expect(result.etfPositions[0].yearMonth).toBe('2026-10');

    expect(result.cashAccounts).toHaveLength(1);
    expect(result.cashAccounts[0].account.id).toBe('a1');
    expect(result.cashAccounts[0].balance).toBe(2000);
    expect(result.cashAccounts[0].yearMonth).toBe('2026-10');

    expect(result.totalEtfs).toBe(1000);
    expect(result.totalCash).toBe(2000);
    expect(result.totalPortfolio).toBe(3000);
  });

  it('supports quoteCache live price fallback when enabled and groups by portfolio_group & asset_class', () => {
    const h1 = makeHolding('h1', 'VWCE', {
      asset_class: 'etf',
      portfolio_group: 'Core Portfolio',
    });
    const h2 = makeHolding('h2', 'BTC', {
      asset_class: 'crypto',
      portfolio_group: 'Crypto Portfolio',
    });
    const aCash = makeAccount('a1', 'Checking');
    const aCard = makeAccount('a2', 'Visa', {
      group_type: 'credit_card',
      is_liability: 1,
      metadata_json: JSON.stringify({ creditLimit: 2000 }),
    });

    const quoteCache: QuoteCacheMap = {
      h1: { price: 130, updatedAt: '2026-11-15', symbol: 'VWCE' },
    };

    const result = computePortfolioBreakdown({
      accounts: [aCash, aCard],
      holdings: [h1, h2],
      accountSnapshots: [
        makeAccountSnapshot('a1', '2026-11', 3000),
        makeAccountSnapshot('a2', '2026-11', 500),
      ],
      holdingSnapshots: [
        makeHoldingSnapshot('h1', '2026-11', 10, 0), // unit_price <= 0 -> falls back to quoteCache 130 -> 1300
        makeHoldingSnapshot('h2', '2026-11', 0.1, 50000), // 5000
      ],
      quoteCache,
      useQuoteCacheFallback: true,
    });

    expect(result.totalEtfs).toBe(6300);
    expect(result.totalCash).toBe(3000);
    expect(result.totalLiabilities).toBe(500);
    expect(result.totalNetWorth).toBe(8800);
    expect(result.byPortfolioGroup).toHaveLength(2);
    expect(result.byAssetClass).toHaveLength(2);
    expect(result.creditUtilization.aggregateUtilizationPct).toBeCloseTo(25, 5);
  });
});
