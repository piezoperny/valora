import { describe, expect, it } from 'vitest';
import {
  buildPortfolioPerformanceSeries,
  computeHoldingPositions,
  computePortfolioBreakdown,
  computeSnapshotAfterTrade,
  getHoldingSharesAtMonth,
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

  it('cleans floating-point share dust (< 1e-6) in computeSnapshotAfterTrade', () => {
    const existingSnapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 0.3, 100),
    ];
    const tradesInMonth: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-02-10', 'sell', 0.2999995, 105),
    ];
    const payload = computeSnapshotAfterTrade({
      holdingId: 'h1',
      yearMonth: '2026-02',
      existingSnapshots,
      tradesInMonth,
    });
    expect(payload.shares).toBe(0);
  });
});

describe('Valora v3.1 M1 Portfolio Engine (getHoldingSharesAtMonth & Modified Dietz TWR)', () => {
  it('getHoldingSharesAtMonth uses hybrid snapshot+trade continuity and cleans dust', () => {
    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-02-05', 'buy', 0.1, 100),
      makeTrade('t2', 'h1', '2026-03-10', 'buy', 0.2, 110),
      makeTrade('t3', 'h1', '2026-04-01', 'sell', 0.3, 120),
      makeTrade('t4', 'h1', '2026-05-01', 'buy', 5, 125),
      { ...makeTrade('t5', 'h1', '2026-02-15', 'buy', 99, 100), deleted_at_ms: 5000 },
    ];
    // Pre-trade snapshot (2026-01) is honored; post-trade snapshot (2026-03) is ignored
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      makeHoldingSnapshot('h1', '2026-03', 50, 110),
    ];

    expect(getHoldingSharesAtMonth('h1', '2026-01', trades, snapshots)).toBe(10);
    expect(getHoldingSharesAtMonth('h1', '2026-02', trades, snapshots)).toBeCloseTo(10.1, 8);
    expect(getHoldingSharesAtMonth('h1', '2026-03', trades, snapshots)).toBeCloseTo(10.3, 8);
    expect(getHoldingSharesAtMonth('h1', '2026-04', trades, snapshots)).toBeCloseTo(10, 8);
    expect(getHoldingSharesAtMonth('h1', '2026-05', trades, snapshots)).toBeCloseTo(15, 8);

    // Without pre-trade snapshots, 0.1 + 0.2 - 0.3 IEEE-754 dust cleans to 0
    expect(getHoldingSharesAtMonth('h1', '2026-04', trades, [])).toBe(0);
    expect(getHoldingSharesAtMonth('h1', '2026-05', trades, [])).toBe(5);
  });

  it('computeHoldingPositions and computePortfolioBreakdown enforce activeAtYearMonth upper bounds and split trades', () => {
    const h = makeHolding('h1', 'SWRD');
    const card = makeAccount('c1', 'Visa', {
      group_type: 'credit_card',
      is_liability: 1,
      metadata_json: JSON.stringify({ creditLimit: 2000 }),
    });
    const accSnaps: AccountSnapshot[] = [
      makeAccountSnapshot('c1', '2026-01', 400),
      makeAccountSnapshot('c1', '2026-03', 1200),
    ];
    const holdSnaps: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      makeHoldingSnapshot('h1', '2026-02', 10, 110),
      makeHoldingSnapshot('h1', '2026-03', 20, 120),
    ];
    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-02-10', 'split', 10, 0), // 2:1 split (+10 shares, 0 cost)
      makeTrade('t2', 'h1', '2026-03-10', 'buy', 5, 120),
    ];

    const posAtFeb = computeHoldingPositions({
      holdings: [h],
      holdingSnapshots: holdSnaps,
      holdingTrades: trades,
      activeAtYearMonth: '2026-02',
    });
    expect(posAtFeb).toHaveLength(1);
    expect(posAtFeb[0].shares).toBe(20); // 10 pre-trade + 10 split; Mar buy ignored
    expect(posAtFeb[0].unitPrice).toBe(110); // Mar price 120 ignored
    expect(posAtFeb[0].netInvested).toBe(1000); // split adds 0 cost basis

    const breakdownJan = computePortfolioBreakdown({
      accounts: [card],
      holdings: [h],
      accountSnapshots: accSnaps,
      holdingSnapshots: holdSnaps,
      activeAtYearMonth: '2026-01',
    });
    expect(breakdownJan.creditUtilization.aggregateUtilizationPct).toBeCloseTo(20, 5); // 400 / 2000, not 1200 / 2000
  });

  it('getHoldingSharesAtMonth falls back to latest snapshot <= yearMonth when no non-deleted trades exist', () => {
    const trades: HoldingTrade[] = [
      { ...makeTrade('t1', 'h1', '2026-02-01', 'buy', 10, 100), deleted_at_ms: 1234 },
    ];
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-02', 12, 100),
      makeHoldingSnapshot('h1', '2026-04', 1e-7, 110),
      makeHoldingSnapshot('h1', '2026-05', 20, 120, 9999), // soft-deleted
    ];

    expect(getHoldingSharesAtMonth('h1', '2026-01', trades, snapshots)).toBe(0);
    expect(getHoldingSharesAtMonth('h1', '2026-02', trades, snapshots)).toBe(12);
    expect(getHoldingSharesAtMonth('h1', '2026-03', trades, snapshots)).toBe(12);
    expect(getHoldingSharesAtMonth('h1', '2026-04', trades, snapshots)).toBe(0); // dust cleaned
    expect(getHoldingSharesAtMonth('h1', '2026-05', trades, snapshots)).toBe(0); // deleted snap ignored
  });

  it('prevents TWR explosion when floating-point dust remains after a sell followed by a new buy', () => {
    const h1 = makeHolding('h1', 'VWCE');
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      makeHoldingSnapshot('h1', '2026-02', 0, 100),
      makeHoldingSnapshot('h1', '2026-03', 10, 110),
    ];
    // Sell 9.9999995 shares leaving 5e-7 dust (< 1e-6)
    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-01-10', 'buy', 10, 100),
      makeTrade('t2', 'h1', '2026-02-10', 'sell', 9.9999995, 100),
      makeTrade('t3', 'h1', '2026-03-10', 'buy', 10, 100),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [h1],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'ALL',
    });

    expect(series).toHaveLength(3);
    expect(series[0].twrPct).toBe(0);
    expect(series[1].marketValue).toBe(0);
    // Month 3: V0 = 0 (<= 1), F = 1000, V1 = 1100 -> r = (1100 - 1000) / 1000 = +10%
    expect(series[2].twrPct).toBeCloseTo(10, 4);
    expect(Number.isFinite(series[2].twrPct)).toBe(true);
    expect(Math.abs(series[2].twrPct)).toBeLessThan(100);
  });

  it('uses Modified Dietz for large inflows from >1 balance and ignores stale snap.shares when trades exist', () => {
    const h1 = makeHolding('h1', 'VWCE');
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      // Stale snap.shares says 999, but trades only have 10 + 10 = 20 shares
      makeHoldingSnapshot('h1', '2026-02', 999, 110),
    ];
    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-01-10', 'buy', 10, 100),
      makeTrade('t2', 'h1', '2026-02-15', 'buy', 10, 100),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [h1],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'ALL',
    });

    expect(series).toHaveLength(2);
    // 20 shares * 110 = 2200 (not 999 * 110)
    expect(series[1].marketValue).toBe(2200);
    // Modified Dietz: V0 = 1000, V1 = 2200, F = 1000 -> denom = 1000 + 500 = 1500
    // r = (2200 - 1000 - 1000) / 1500 = 200 / 1500 = 13.3333%
    expect(series[1].twrPct).toBeCloseTo((200 / 1500) * 100, 4);
  });

  it('guards against missing price snapshot (V1 === 0 && totalShares > 0) without -100% crash', () => {
    const h1 = makeHolding('h1', 'VWCE');
    // 2026-01 has shares with 0 price (no trade price either), 2026-02 gets price 100
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 0),
      makeHoldingSnapshot('h1', '2026-02', 10, 100),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [h1],
      holdingSnapshots: snapshots,
      holdingTrades: [],
      range: 'ALL',
    });

    expect(series).toHaveLength(2);
    expect(series[0].marketValue).toBe(0);
    expect(series[0].twrPct).toBe(0);
    // Month 2: V0 = 0, F = 0 -> r = 0 (not NaN/Infinity)
    expect(series[1].twrPct).toBe(0);
  });

  it('rebases cumTwr to 0% at sliced[0] for all ranges (3M, 6M, YTD, 1Y, ALL)', () => {
    const h1 = makeHolding('h1', 'VWCE');
    const months = [
      '2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06',
      '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12',
      '2026-01', '2026-02', '2026-03',
    ];
    const snapshots = months.map((ym, i) =>
      makeHoldingSnapshot('h1', ym, 10, 100 + i * 5),
    );
    const trades = [makeTrade('t1', 'h1', '2025-01-10', 'buy', 10, 100)];

    for (const range of ['3M', '6M', 'YTD', '1Y', 'ALL'] as const) {
      const series = buildPortfolioPerformanceSeries({
        holdings: [h1],
        holdingSnapshots: snapshots,
        holdingTrades: trades,
        range,
      });
      expect(series.length).toBeGreaterThan(0);
      expect(series[0].twrPct).toBe(0);
    }
  });

  it('uses end-of-period outflow convention for large outflows / full exits without Modified Dietz singularity', () => {
    const h1 = makeHolding('h1', 'VWCE');
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2025-01', 10, 100),
      makeHoldingSnapshot('h1', '2025-02', 0, 199.7),
    ];
    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2025-01-10', 'buy', 10, 100),
      // Full exit at 199.7 -> V0 = 1000, F = -1997, V1 = 0 -> denom = 1.5 <= 0.1*V0
      makeTrade('t2', 'h1', '2025-02-15', 'sell', 10, 199.7),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [h1],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'ALL',
    });

    expect(series).toHaveLength(2);
    expect(series[1].marketValue).toBe(0);
    expect(series[1].twrPct).toBeCloseTo(99.7, 4);

    // Full exit at exact 200 (2x) -> +100% (no discontinuity to 0%)
    const series2x = buildPortfolioPerformanceSeries({
      holdings: [h1],
      holdingSnapshots: [
        makeHoldingSnapshot('h1', '2025-01', 10, 100),
        makeHoldingSnapshot('h1', '2025-02', 0, 200),
      ],
      holdingTrades: [
        makeTrade('t1', 'h1', '2025-01-10', 'buy', 10, 100),
        makeTrade('t2', 'h1', '2025-02-15', 'sell', 10, 200),
      ],
      range: 'ALL',
    });
    expect(series2x[1].twrPct).toBeCloseTo(100, 4);
  });

  it('clamps sub-period return r >= -1 so twrPct never drops below -100% or flips cumTwr sign', () => {
    const h1 = makeHolding('h1', 'CRASH');
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2025-01', 1, 100),
      makeHoldingSnapshot('h1', '2025-02', 11, 0.01),
      makeHoldingSnapshot('h1', '2025-03', 11.1, 0.001),
    ];
    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2025-01-10', 'buy', 1, 100),
      makeTrade('t2', 'h1', '2025-02-10', 'buy', 10, 100),
      makeTrade('t3', 'h1', '2025-03-10', 'buy', 0.1, 1000),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [h1],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'ALL',
    });

    expect(series).toHaveLength(3);
    for (const pt of series) {
      expect(pt.twrPct).toBeGreaterThanOrEqual(-100);
    }
    expect(series[1].twrPct).toBe(-100);
    expect(series[2].twrPct).toBe(-100);
  });

  it('falls back to monthTrades unit_price in multi-holding buy month without snapshot', () => {
    const ha = makeHolding('a', 'VWCE');
    const hb = makeHolding('b', 'SWRD');
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('a', '2025-01', 10, 100),
      makeHoldingSnapshot('a', '2025-02', 10, 100),
      makeHoldingSnapshot('a', '2025-03', 10, 100),
      // No snapshot for b in 2025-02 (its buy month), snapshot appears in 2025-03
      makeHoldingSnapshot('b', '2025-03', 10, 100),
    ];
    const trades: HoldingTrade[] = [
      makeTrade('ta1', 'a', '2025-01-10', 'buy', 10, 100),
      makeTrade('tb1', 'b', '2025-02-15', 'buy', 10, 100),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [ha, hb],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'ALL',
    });

    expect(series).toHaveLength(3);
    expect(series[0].marketValue).toBe(1000);
    expect(series[1].marketValue).toBe(2000);
    expect(series[1].twrPct).toBeCloseTo(0, 6);
    expect(series[2].marketValue).toBe(2000);
    expect(series[2].twrPct).toBeCloseTo(0, 6);
  });

  it('computeHoldingPositions uses trade-derived shares and ignores stale snap.shares after trades exist', () => {
    // 1) Trade in 2026-04 after latest snapshot in 2026-03
    const hPostSnap = makeHolding('h1', 'VWCE');
    const posPostSnap = computeHoldingPositions({
      holdings: [hPostSnap],
      holdingSnapshots: [makeHoldingSnapshot('h1', '2026-03', 10, 100)],
      holdingTrades: [
        makeTrade('t1', 'h1', '2026-03-10', 'buy', 10, 100),
        makeTrade('t2', 'h1', '2026-04-05', 'buy', 5, 120),
      ],
    });
    expect(posPostSnap[0].shares).toBe(15);
    expect(posPostSnap[0].marketValue).toBe(1500);
    expect(posPostSnap[0].netInvested).toBe(1600);
    expect(posPostSnap[0].avgBuyPrice).toBeCloseTo(1600 / 15, 6);

    // 2) Stale snap.shares in a month without trades must not overwrite runningShares/costBasis
    const hStale = makeHolding('h2', 'SWRD');
    const posStale = computeHoldingPositions({
      holdings: [hStale],
      holdingSnapshots: [
        makeHoldingSnapshot('h2', '2026-01', 10, 100),
        makeHoldingSnapshot('h2', '2026-02', 5, 110),
      ],
      holdingTrades: [makeTrade('t3', 'h2', '2026-01-10', 'buy', 10, 100)],
    });
    expect(posStale[0].shares).toBe(10);
    expect(posStale[0].netInvested).toBe(1000);
    expect(posStale[0].marketValue).toBe(1100);

    // 3) Zero snapshots: latest priced trade beats manualUnitPrice; manualUnitPrice used when no priced snap/trade exists
    const hNoSnapWithTrade = makeHolding('h3', 'EIMI', {
      metadata_json: JSON.stringify({ manualUnitPrice: 110 }),
    });
    const posNoSnap = computeHoldingPositions({
      holdings: [hNoSnapWithTrade],
      holdingSnapshots: [],
      holdingTrades: [makeTrade('t4', 'h3', '2026-01-10', 'buy', 10, 100)],
    });
    expect(posNoSnap[0].shares).toBe(10);
    expect(posNoSnap[0].unitPrice).toBe(100);
    expect(posNoSnap[0].marketValue).toBe(1000);
    expect(posNoSnap[0].netInvested).toBe(1000);
    expect(posNoSnap[0].unrealizedGain).toBe(0);

    // 4) Unpriced snapshot (unit_price = 0) and no priced trades -> falls back to manualUnitPrice
    const hUnpricedSnap = makeHolding('h4', 'AGGH', {
      metadata_json: JSON.stringify({ manualUnitPrice: 110 }),
    });
    const posManualFallback = computeHoldingPositions({
      holdings: [hUnpricedSnap],
      holdingSnapshots: [makeHoldingSnapshot('h4', '2026-01', 10, 0)],
      holdingTrades: [],
    });
    expect(posManualFallback[0].unitPrice).toBe(110);
    expect(posManualFallback[0].marketValue).toBe(1100);

    // 5) Latest snapshot has unit_price = 0 -> scans backward to previous priced snapshot
    const hBackScan = makeHolding('h5', 'IWDA', {
      metadata_json: JSON.stringify({ manualUnitPrice: 999 }),
    });
    const posBackScan = computeHoldingPositions({
      holdings: [hBackScan],
      holdingSnapshots: [
        makeHoldingSnapshot('h5', '2026-01', 10, 95),
        makeHoldingSnapshot('h5', '2026-02', 10, 0),
      ],
      holdingTrades: [],
    });
    expect(posBackScan[0].unitPrice).toBe(95);
  });

  it('handles forward and reverse split trades additively and falls back to prevSnap.unit_price in computeSnapshotAfterTrade', () => {
    const existingSnapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
    ];

    // Forward 2:1 split (+10 shares, unit_price = 0) -> 20 shares, falls back to prevSnap.unit_price = 100
    const afterForwardSplit = computeSnapshotAfterTrade({
      holdingId: 'h1',
      yearMonth: '2026-02',
      existingSnapshots,
      tradesInMonth: [makeTrade('sp1', 'h1', '2026-02-10', 'split', 10, 0)],
    });
    expect(afterForwardSplit.shares).toBe(20);
    expect(afterForwardSplit.unit_price).toBe(100);

    // Negative reverse split (-6 shares) -> 10 - 6 = 4 shares
    const afterReverseSplit = computeSnapshotAfterTrade({
      holdingId: 'h1',
      yearMonth: '2026-02',
      existingSnapshots,
      tradesInMonth: [makeTrade('sp2', 'h1', '2026-02-10', 'split', -6, 0)],
    });
    expect(afterReverseSplit.shares).toBe(4);
    expect(afterReverseSplit.unit_price).toBe(100);
  });

  it('applies initialAvgCost consistently before and after first trade in computeHoldingPositions and buildPortfolioPerformanceSeries', () => {
    const h = makeHolding('h1', 'VWCE', {
      metadata_json: JSON.stringify({ initialAvgCost: 80 }),
    });
    const snapshots: HoldingSnapshot[] = [
      // Pre-trade snapshot: 10 shares @ market price 120, known initialAvgCost = 80 -> basis = 800
      makeHoldingSnapshot('h1', '2026-01', 10, 120),
      makeHoldingSnapshot('h1', '2026-02', 15, 130),
    ];
    const trades: HoldingTrade[] = [
      // First trade in 2026-02: buy 5 shares @ 130 (no fees) -> basis = 800 + 650 = 1450
      makeTrade('t1', 'h1', '2026-02-10', 'buy', 5, 130, 0),
    ];

    const positions = computeHoldingPositions({
      holdings: [h],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
    });
    expect(positions[0].shares).toBe(15);
    expect(positions[0].netInvested).toBeCloseTo(1450, 6);
    expect(positions[0].marketValue).toBe(1950);
    expect(positions[0].unrealizedGain).toBeCloseTo(500, 6);

    const series = buildPortfolioPerformanceSeries({
      holdings: [h],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'ALL',
    });
    expect(series).toHaveLength(2);
    expect(series[0].netInvested).toBeCloseTo(800, 6);
    expect(series[0].unrealizedGain).toBeCloseTo(400, 6);
    expect(series[1].netInvested).toBeCloseTo(1450, 6);
    expect(series[1].unrealizedGain).toBeCloseTo(500, 6);
  });

  it('prevents manualUnitPrice from leaking into historical months and honors later trade prices in buildPortfolioPerformanceSeries', () => {
    const h = makeHolding('h1', 'VWCE', {
      metadata_json: JSON.stringify({ manualUnitPrice: 200 }),
    });
    const snapshots: HoldingSnapshot[] = [
      // No snapshot in 2026-01 (trade-only month), snapshot in 2026-02, no snapshot in 2026-03 (trade-only month)
      makeHoldingSnapshot('h1', '2026-02', 10, 110),
    ];
    const trades: HoldingTrade[] = [
      makeTrade('t1', 'h1', '2026-01-10', 'buy', 10, 100),
      makeTrade('t2', 'h1', '2026-03-10', 'buy', 5, 130),
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [h],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'ALL',
    });
    expect(series).toHaveLength(3);
    // 2026-01 uses trade price 100 (NOT manualUnitPrice 200)
    expect(series[0].marketValue).toBe(1000);
    // 2026-02 uses snapshot price 110
    expect(series[1].marketValue).toBe(1100);
    // 2026-03 uses later trade price 130 (NOT stuck at 110)
    expect(series[2].marketValue).toBe(15 * 130);
  });

  it('enforces activeAtYearMonth upper bound and zeroes retired holdings after retiredAfterYm in buildPortfolioPerformanceSeries', () => {
    const hActive = makeHolding('h1', 'VWCE');
    const hRetired = makeHolding('h2', 'OLD', {
      metadata_json: JSON.stringify({ retiredAfterYm: '2026-02' }),
    });
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2026-01', 10, 100),
      makeHoldingSnapshot('h1', '2026-02', 10, 100),
      makeHoldingSnapshot('h1', '2026-03', 10, 100),
      makeHoldingSnapshot('h1', '2026-04', 10, 500), // future beyond activeAtYearMonth
      makeHoldingSnapshot('h2', '2026-01', 5, 100),
      makeHoldingSnapshot('h2', '2026-02', 5, 100),
      // No exit trade/snapshot for h2 in 2026-03
    ];

    const series = buildPortfolioPerformanceSeries({
      holdings: [hActive, hRetired],
      holdingSnapshots: snapshots,
      holdingTrades: [],
      activeAtYearMonth: '2026-03',
      includeRetired: true,
      range: 'ALL',
    });

    // 2026-04 must be excluded by activeAtYearMonth upper bound
    expect(series.map((p) => p.period)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(series[0].marketValue).toBe(1500);
    expect(series[1].marketValue).toBe(1500);
    // 2026-03: h2 retired after 2026-02 -> zeroed cleanly without ghosting or -100% crash
    expect(series[2].marketValue).toBe(1000);
    expect(series[2].twrPct).toBeCloseTo(0, 6);
  });

  it('accounts for sell fees and clamps oversold shares in periodNetFlow', () => {
    const h = makeHolding('h1', 'VWCE');
    // Sell 10 shares @ 100 with €5 fee -> net outflow is 995 (not 1000), yielding -0.5% return
    const seriesWithFee = buildPortfolioPerformanceSeries({
      holdings: [h],
      holdingSnapshots: [
        makeHoldingSnapshot('h1', '2026-01', 10, 100),
        makeHoldingSnapshot('h1', '2026-02', 0, 100),
      ],
      holdingTrades: [
        makeTrade('t1', 'h1', '2026-01-10', 'buy', 10, 100, 0),
        makeTrade('t2', 'h1', '2026-02-10', 'sell', 10, 100, 5),
      ],
      range: 'ALL',
    });
    expect(seriesWithFee[1].periodNetFlow).toBe(-995);
    expect(seriesWithFee[1].twrPct).toBeCloseTo(-0.5, 4);

    // Oversell 20 shares when only 10 are held -> clamped to soldShares = 10 (outflow -1000, not -2000)
    const seriesOversell = buildPortfolioPerformanceSeries({
      holdings: [h],
      holdingSnapshots: [
        makeHoldingSnapshot('h1', '2026-01', 10, 100),
        makeHoldingSnapshot('h1', '2026-02', 0, 100),
      ],
      holdingTrades: [
        makeTrade('t1', 'h1', '2026-01-10', 'buy', 10, 100, 0),
        makeTrade('t2', 'h1', '2026-02-10', 'sell', 20, 100, 0),
      ],
      range: 'ALL',
    });
    expect(seriesOversell[1].periodNetFlow).toBe(-1000);
    expect(seriesOversell[1].twrPct).toBeCloseTo(0, 6);
  });

  it('anchors YTD, 3M, 6M, and 1Y at prior month-end (0% baseline) so January and full calendar returns are captured', () => {
    const h = makeHolding('h1', 'VWCE');
    const snapshots: HoldingSnapshot[] = [
      makeHoldingSnapshot('h1', '2025-12', 10, 100),
      makeHoldingSnapshot('h1', '2026-01', 10, 110),
      makeHoldingSnapshot('h1', '2026-02', 10, 110),
    ];
    const trades = [makeTrade('t1', 'h1', '2025-12-01', 'buy', 10, 100)];

    const ytd = buildPortfolioPerformanceSeries({
      holdings: [h],
      holdingSnapshots: snapshots,
      holdingTrades: trades,
      range: 'YTD',
    });
    // Includes 2025-12 anchor at 0% so January's +10% return is reflected in YTD
    expect(ytd.map((p) => p.period)).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(ytd[0].twrPct).toBe(0);
    expect(ytd[1].twrPct).toBeCloseTo(10, 6);
    expect(ytd[2].twrPct).toBeCloseTo(10, 6);

    // 3M over 6 monthly points: latest 2026-06 -> cutoff 2026-03 anchor -> 4 points (3 intervals)
    const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'];
    const sixSnaps = months.map((ym, i) =>
      makeHoldingSnapshot('h1', ym, 10, 100 + i * 10),
    );
    const threeM = buildPortfolioPerformanceSeries({
      holdings: [h],
      holdingSnapshots: sixSnaps,
      holdingTrades: [makeTrade('tb', 'h1', '2026-01-01', 'buy', 10, 100)],
      range: '3M',
    });
    expect(threeM.map((p) => p.period)).toEqual(['2026-03', '2026-04', '2026-05', '2026-06']);
    expect(threeM[0].twrPct).toBe(0);
    // 2026-03 (120) -> 2026-06 (150) = +25%
    expect(threeM[threeM.length - 1].twrPct).toBeCloseTo(25, 6);
  });

  it('keeps computePortfolioBreakdown consistent with <= activeAtYearMonth for both wealth and credit utilization', () => {
    const activeCard = makeAccount('c1', 'Visa', {
      group_type: 'credit_card',
      is_liability: 1,
      metadata_json: JSON.stringify({ creditLimit: 2000 }),
    });
    const retiredCard = makeAccount('c2', 'Old Card', {
      group_type: 'credit_card',
      is_liability: 1,
      metadata_json: JSON.stringify({ creditLimit: 2000, retiredAfterYm: '2026-01' }),
    });
    const accSnaps: AccountSnapshot[] = [
      makeAccountSnapshot('c1', '2026-01', 500),
      makeAccountSnapshot('c1', '2026-04', 1500), // future beyond activeAtYearMonth
      makeAccountSnapshot('c2', '2026-01', 600),
    ];

    // At 2026-02 (no exact 2026-02 snap): both wealth and creditUtilization pick 2026-01 for c1 and exclude retired c2
    const breakdownFeb = computePortfolioBreakdown({
      accounts: [activeCard, retiredCard],
      holdings: [],
      accountSnapshots: accSnaps,
      holdingSnapshots: [],
      activeAtYearMonth: '2026-02',
    });
    expect(breakdownFeb.totalLiabilities).toBe(500);
    expect(breakdownFeb.creditUtilization.totalBalance).toBe(500);
    expect(breakdownFeb.creditUtilization.cards.map((c) => c.account.id)).toEqual(['c1']);
    expect(breakdownFeb.creditUtilization.aggregateUtilizationPct).toBeCloseTo(25, 5);
  });
});
