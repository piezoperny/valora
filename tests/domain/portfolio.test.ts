import { describe, expect, it } from 'vitest';
import {
  buildPortfolioPerformanceSeries,
  computeHoldingPositions,
  computePortfolioBreakdown,
  computeSnapshotAfterTrade,
} from '../../src/domain/portfolio';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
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
      metadata_json: JSON.stringify({ manualUnitPrice: 130 }),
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

    const result = computePortfolioBreakdown({
      accounts: [aCash, aCard],
      holdings: [h1, h2],
      accountSnapshots: [
        makeAccountSnapshot('a1', '2026-11', 3000),
        makeAccountSnapshot('a2', '2026-11', 500),
      ],
      holdingSnapshots: [
        makeHoldingSnapshot('h1', '2026-11', 10, 0), // unit_price <= 0 -> falls back to manualUnitPrice 130 -> 1300
        makeHoldingSnapshot('h2', '2026-11', 0.1, 50000), // 5000
      ],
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

function makeTrade(
  id: string,
  holdingId: string,
  date: string,
  type: HoldingTrade['type'],
  shares: number,
  unitPrice: number,
  fees = 0,
): HoldingTrade {
  return {
    id,
    holding_id: holdingId,
    date,
    type,
    shares,
    unit_price: unitPrice,
    fees,
    notes: '',
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('Valora v3 Portfolio Engine (computeHoldingPositions, buildPortfolioPerformanceSeries, computeSnapshotAfterTrade)', () => {
  it('computes hybrid average-cost basis combining historical snapshots and explicit trades', () => {
    const h1 = makeHolding('h1', 'VWCE');
    const h2 = makeHolding('h2', 'AGGH', {
      metadata_json: JSON.stringify({ initialAvgCost: 5 }),
    });
    const hRetired = makeHolding('h3', 'OLD', {
      metadata_json: JSON.stringify({ retiredAfterYm: '2026-06' }),
    });

    const snapshots: HoldingSnapshot[] = [
      // h1: 10 shares @ 100 in 2026-01 (inferred cost: 1000), then +5 shares via trade in 2026-02
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      makeHoldingSnapshot('h1', '2026-02', 15, 110),
      makeHoldingSnapshot('h1', '2026-03', 12, 120),
      // h2: 20 shares @ 6, no trades, uses initialAvgCost = 5 -> netInvested = 100
      makeHoldingSnapshot('h2', '2026-03', 20, 6),
      // h3: retired after 2026-06
      makeHoldingSnapshot('h3', '2026-06', 10, 50),
    ];

    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-02-10', 'buy', 5, 110, 5), // +555 -> basis 1555, 15 shares (avg 103.6667)
      makeTrade('t2', 'h1', '2026-03-05', 'sell', 3, 120, 0), // -3 * (1555/15) = -311 -> basis 1244, 12 shares
    ];

    const positions = computeHoldingPositions({
      holdings: [h1, h2, hRetired],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      activeAtYearMonth: '2026-07',
    });

    expect(positions).toHaveLength(2);
    const vwce = positions.find((p) => p.holding.id === 'h1')!;
    expect(vwce.shares).toBe(12);
    expect(vwce.unitPrice).toBe(120);
    expect(vwce.marketValue).toBe(1440);
    expect(vwce.netInvested).toBeCloseTo(1244, 4);
    expect(vwce.unrealizedGain).toBeCloseTo(196, 4);
    expect(vwce.isRetired).toBe(false);

    const aggh = positions.find((p) => p.holding.id === 'h2')!;
    expect(aggh.netInvested).toBe(100);
    expect(aggh.marketValue).toBe(120);
    expect(aggh.unrealizedGain).toBe(20);

    // Weight sums to 100%
    const totalWeight = positions.reduce((s, p) => s + p.weightPct, 0);
    expect(totalWeight).toBeCloseTo(100, 6);
  });

  it('builds portfolio performance series with TWR excluding buy/sell deposit jumps', () => {
    const h1 = makeHolding('h1', 'VWCE', { portfolio_group: 'Core' });
    const h2 = makeHolding('h2', 'BTC', { portfolio_group: 'Crypto' });

    const snapshots: HoldingSnapshot[] = [
      // Month 1: 10 shares @ 100 = 1000
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      // Month 2: price stays 100, user buys 10 more shares = 2000 (0% market return!)
      makeHoldingSnapshot('h1', '2026-02', 20, 100),
      // Month 3: price rises 10% to 110 -> 2200 (10% market return!)
      makeHoldingSnapshot('h1', '2026-03', 20, 110),
      makeHoldingSnapshot('h2', '2026-03', 1, 50000),
    ];

    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-01-15', 'buy', 10, 100),
      makeTrade('t2', 'h1', '2026-02-15', 'buy', 10, 100),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [h1, h2],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      portfolioGroup: 'Core',
      range: 'ALL',
    });

    expect(series).toHaveLength(3);
    expect(series[0].twrPct).toBeCloseTo(0, 6);
    // Month 2 had +1000 inflow and 0% price change -> TWR must remain 0%
    expect(series[1].marketValue).toBe(2000);
    expect(series[1].periodNetFlow).toBe(1000);
    expect(series[1].twrPct).toBeCloseTo(0, 6);
    // Month 3 had +10% price rise -> TWR = 10%
    expect(series[2].marketValue).toBe(2200);
    expect(series[2].twrPct).toBeCloseTo(10, 6);
  });

  it('computes holding_snapshots upsert payload after trade create/edit/delete', () => {
    const existingSnapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      makeHoldingSnapshot('h1', '2026-02', 15, 110),
    ];
    const tradesInMonth: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-02-05', 'buy', 8, 112),
      makeTrade('t2', 'h1', '2026-02-20', 'sell', 3, 115),
    ];

    const payload = computeSnapshotAfterTrade({
      holdingId: 'h1',
      yearMonth: '2026-02',
      existingSnapshots,
      tradesInMonth,
    });

    // 10 (prev) + 8 (buy) - 3 (sell) = 15 shares, preserving existing month-end price = 110
    expect(payload).toEqual({
      holding_id: 'h1',
      year_month: '2026-02',
      shares: 15,
      unit_price: 110,
    });

    // Override price (e.g., 1-click inline price edit)
    const overridden = computeSnapshotAfterTrade({
      holdingId: 'h1',
      yearMonth: '2026-02',
      existingSnapshots,
      tradesInMonth: [],
      overrideUnitPrice: 125,
    });
    expect(overridden).toEqual({
      holding_id: 'h1',
      year_month: '2026-02',
      shares: 10,
      unit_price: 125,
    });
  });
});
