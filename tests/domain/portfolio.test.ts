import { describe, expect, it } from 'vitest';
import { computePortfolioBreakdown } from '../../src/domain/portfolio';
import type {
  Account,
  AccountSnapshot,
  EtfHolding,
  EtfSnapshot,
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
    country_code: 'IT',
    currency: 'EUR',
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
  overrides: Partial<EtfHolding> = {},
): EtfHolding {
  return {
    id,
    symbol,
    quote_ticker: symbol,
    exchange_label: 'XETRA',
    name: `${symbol} ETF`,
    current_shares: 0,
    last_unit_price: 0,
    last_price_updated_at: '',
    ytd_start_price: 0,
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

function makeEtfSnapshot(
  holdingId: string,
  yearMonth: string,
  shares: number,
  unitPrice: number,
  totalValue = shares * unitPrice,
  deletedAt: number | null = null,
): EtfSnapshot {
  return {
    id: `${yearMonth}:${holdingId}`,
    year_month: yearMonth,
    holding_id: holdingId,
    shares,
    unit_price: unitPrice,
    total_value: totalValue,
    updated_at_ms: 1000,
    deleted_at_ms: deletedAt,
  };
}

describe('computePortfolioBreakdown', () => {
  it('returns zeroed totals and empty arrays for empty inputs', () => {
    const result = computePortfolioBreakdown({
      accounts: [],
      holdings: [],
      accountSnapshots: [],
      etfSnapshots: [],
    });

    expect(result.totalEtfs).toBe(0);
    expect(result.totalCash).toBe(0);
    expect(result.totalPortfolio).toBe(0);
    expect(result.etfsPct).toBe(0);
    expect(result.cashPct).toBe(0);
    expect(result.etfPositions).toEqual([]);
    expect(result.cashAccounts).toEqual([]);
  });

  it('filters out archived and soft-deleted holdings, accounts, and snapshots', () => {
    const hActive = makeHolding('h1', 'VWCE', {
      current_shares: 10,
      last_unit_price: 100,
    });
    const hArchived = makeHolding('h2', 'SWRD', {
      is_archived: 1,
      current_shares: 50,
      last_unit_price: 50,
    });
    const hDeleted = makeHolding('h3', 'XEON', {
      deleted_at_ms: 9999,
      current_shares: 20,
      last_unit_price: 140,
    });

    const aActive = makeAccount('a1', 'Main Checking');
    const aArchived = makeAccount('a2', 'Old Savings', { is_archived: 1 });
    const aDeleted = makeAccount('a3', 'Closed Bank', { deleted_at_ms: 8888 });

    const result = computePortfolioBreakdown({
      accounts: [aActive, aArchived, aDeleted],
      holdings: [hActive, hArchived, hDeleted],
      accountSnapshots: [
        makeAccountSnapshot('a1', '2026-10', 2000),
        makeAccountSnapshot('a1', '2026-11', 5000, 12345), // soft-deleted latest snapshot
        makeAccountSnapshot('a2', '2026-11', 9000),
        makeAccountSnapshot('a3', '2026-11', 7000),
      ],
      etfSnapshots: [
        makeEtfSnapshot('h1', '2026-11', 15, 110, 1650, 54321), // soft-deleted -> falls back to holding shares*price
        makeEtfSnapshot('h2', '2026-11', 50, 50),
        makeEtfSnapshot('h3', '2026-11', 20, 140),
      ],
    });

    expect(result.etfPositions).toHaveLength(1);
    expect(result.etfPositions[0].holding.id).toBe('h1');
    expect(result.etfPositions[0].value).toBe(1000);
    expect(result.etfPositions[0].yearMonth).toBeNull();

    expect(result.cashAccounts).toHaveLength(1);
    expect(result.cashAccounts[0].account.id).toBe('a1');
    expect(result.cashAccounts[0].balance).toBe(2000);
    expect(result.cashAccounts[0].yearMonth).toBe('2026-10');

    expect(result.totalEtfs).toBe(1000);
    expect(result.totalCash).toBe(2000);
    expect(result.totalPortfolio).toBe(3000);
  });

  it('resolves latest snapshots by year_month descending and falls back to holding shares * last_unit_price', () => {
    const hWithSnap = makeHolding('h1', 'VWCE', {
      current_shares: 1,
      last_unit_price: 1,
    });
    const hNoSnap = makeHolding('h2', 'SWRD', {
      current_shares: 20,
      last_unit_price: 50,
    });

    const aWithSnap = makeAccount('a1', 'Revolut');
    const aNoSnap = makeAccount('a2', 'Cash Wallet');

    const result = computePortfolioBreakdown({
      accounts: [aWithSnap, aNoSnap],
      holdings: [hWithSnap, hNoSnap],
      accountSnapshots: [
        makeAccountSnapshot('a1', '2026-09', 1500),
        makeAccountSnapshot('a1', '2026-11', 3500),
        makeAccountSnapshot('a1', '2026-10', 2500),
      ],
      etfSnapshots: [
        makeEtfSnapshot('h1', '2026-08', 10, 100),
        makeEtfSnapshot('h1', '2026-11', 30, 120, 3600),
        makeEtfSnapshot('h1', '2026-10', 25, 110),
      ],
    });

    const vwce = result.etfPositions.find((p) => p.holding.id === 'h1')!;
    expect(vwce.yearMonth).toBe('2026-11');
    expect(vwce.shares).toBe(30);
    expect(vwce.unitPrice).toBe(120);
    expect(vwce.value).toBe(3600);

    const swrd = result.etfPositions.find((p) => p.holding.id === 'h2')!;
    expect(swrd.yearMonth).toBeNull();
    expect(swrd.shares).toBe(20);
    expect(swrd.unitPrice).toBe(50);
    expect(swrd.value).toBe(1000);

    const revolut = result.cashAccounts.find((a) => a.account.id === 'a1')!;
    expect(revolut.yearMonth).toBe('2026-11');
    expect(revolut.balance).toBe(3500);

    const wallet = result.cashAccounts.find((a) => a.account.id === 'a2')!;
    expect(wallet.yearMonth).toBeNull();
    expect(wallet.balance).toBe(0);
  });

  it('sorts positions and accounts descending by value and computes accurate weights', () => {
    const hSmall = makeHolding('h1', 'XEON', { sort_order: 0 });
    const hLarge = makeHolding('h2', 'VWCE', { sort_order: 1 });
    const hMid = makeHolding('h3', 'SWRD', { sort_order: 2 });

    const aSmall = makeAccount('a1', 'Checking', { sort_order: 0 });
    const aLarge = makeAccount('a2', 'High Yield', { sort_order: 1 });

    const result = computePortfolioBreakdown({
      accounts: [aSmall, aLarge],
      holdings: [hSmall, hLarge, hMid],
      accountSnapshots: [
        makeAccountSnapshot('a1', '2026-11', 500),
        makeAccountSnapshot('a2', '2026-11', 1500),
      ],
      etfSnapshots: [
        makeEtfSnapshot('h1', '2026-11', 10, 100, 1000),
        makeEtfSnapshot('h2', '2026-11', 50, 100, 5000),
        makeEtfSnapshot('h3', '2026-11', 40, 50, 2000),
      ],
    });

    // Total ETFs = 8000, Total Cash = 2000, Total Portfolio = 10000
    expect(result.totalEtfs).toBe(8000);
    expect(result.totalCash).toBe(2000);
    expect(result.totalPortfolio).toBe(10000);
    expect(result.etfsPct).toBeCloseTo(80);
    expect(result.cashPct).toBeCloseTo(20);

    // Sorted descending: VWCE (5000), SWRD (2000), XEON (1000)
    expect(result.etfPositions.map((p) => p.holding.symbol)).toEqual([
      'VWCE',
      'SWRD',
      'XEON',
    ]);
    expect(result.etfPositions[0].pctOfEtfs).toBeCloseTo(62.5);
    expect(result.etfPositions[0].pctOfPortfolio).toBeCloseTo(50);
    expect(result.etfPositions[1].pctOfEtfs).toBeCloseTo(25);
    expect(result.etfPositions[1].pctOfPortfolio).toBeCloseTo(20);
    expect(result.etfPositions[2].pctOfEtfs).toBeCloseTo(12.5);
    expect(result.etfPositions[2].pctOfPortfolio).toBeCloseTo(10);

    // Sorted descending: High Yield (1500), Checking (500)
    expect(result.cashAccounts.map((a) => a.account.name)).toEqual([
      'High Yield',
      'Checking',
    ]);
    expect(result.cashAccounts[0].pctOfCash).toBeCloseTo(75);
    expect(result.cashAccounts[0].pctOfPortfolio).toBeCloseTo(15);
    expect(result.cashAccounts[1].pctOfCash).toBeCloseTo(25);
    expect(result.cashAccounts[1].pctOfPortfolio).toBeCloseTo(5);
  });
});
