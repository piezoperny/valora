import { describe, expect, it } from 'vitest';
import {
  computeCreditUtilization,
  computeWealthSnapshot,
  getEffectiveActiveFromYm,
  isEntityActiveInMonth,
  isEntityActiveInYear,
  parseLifecycleMeta,
  withUpdatedLifecycleMeta,
} from '../../src/domain/wealth';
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

  it('preserves non-zero historical unit_price and falls back to manualUnitPrice/legacyLastUnitPrice when unit_price <= 0', () => {
    const holdings = [
      makeHolding('h1', 'VWCE', {
        metadata_json: JSON.stringify({ manualUnitPrice: 115 }),
      }),
      makeHolding('h2', 'IWDA', {
        metadata_json: JSON.stringify({ manualUnitPrice: 80 }),
      }),
      makeHolding('h3', 'EIMI', {
        metadata_json: JSON.stringify({ legacyLastUnitPrice: 30 }),
      }),
    ];
    const holdingSnapshots: HoldingSnapshot[] = [
      // Historical snapshot with non-zero unit_price -> must NOT be overwritten
      { id: '2024-01:h1', year_month: '2024-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
      // Snapshot with unit_price: 0 -> falls back to manualUnitPrice
      { id: '2024-01:h2', year_month: '2024-01', holding_id: 'h2', shares: 5, unit_price: 0, updated_at_ms: 1, deleted_at_ms: null },
      // h3 has no snapshot (0 shares) -> falls back to legacyLastUnitPrice for unitPrice, value remains 0
    ];

    const summary = computeWealthSnapshot({
      accounts: [],
      holdings,
      accountSnapshots: [],
      holdingSnapshots,
      yearMonth: '2024-01',
    });
    expect(summary.holdingItems[0].unitPrice).toBe(100);
    expect(summary.holdingItems[0].usedMetadataPriceFallback).toBe(false);
    expect(summary.holdingItems[1].unitPrice).toBe(80);
    expect(summary.holdingItems[1].usedMetadataPriceFallback).toBe(true);
    expect(summary.holdingItems[2].unitPrice).toBe(30);
    // Zero-share holding with no snapshot must NOT flag usedMetadataPriceFallback
    expect(summary.holdingItems[2].usedMetadataPriceFallback).toBe(false);
    expect(summary.totalHoldings).toBe(10 * 100 + 5 * 80);
  });

  it('parses, updates, and evaluates lifecycle metadata (activeFromYm / retiredAfterYm)', () => {
    expect(parseLifecycleMeta('{}')).toEqual({
      activeFromYm: null,
      retiredAfterYm: null,
    });

    const updated = withUpdatedLifecycleMeta(
      JSON.stringify({ creditLimit: 5000 }),
      { activeFromYm: '2025-03', retiredAfterYm: '2026-12' },
    );
    expect(JSON.parse(updated)).toEqual({
      creditLimit: 5000,
      activeFromYm: '2025-03',
      retiredAfterYm: '2026-12',
    });

    expect(isEntityActiveInMonth(updated, '2025-02')).toBe(false);
    expect(isEntityActiveInMonth(updated, '2025-03')).toBe(true);
    expect(isEntityActiveInMonth(updated, '2026-12')).toBe(true);
    expect(isEntityActiveInMonth(updated, '2027-01')).toBe(false);

    expect(isEntityActiveInYear(updated, 2024)).toBe(false);
    expect(isEntityActiveInYear(updated, 2025)).toBe(true);
    expect(isEntityActiveInYear(updated, 2026)).toBe(true);
    expect(isEntityActiveInYear(updated, 2027)).toBe(false);

    const reopened = withUpdatedLifecycleMeta(updated, {
      retiredAfterYm: null,
    });
    expect(isEntityActiveInYear(reopened, 2027)).toBe(true);
  });

  it('filters retired entities when activeAtYearMonth is provided unless includeRetired is true', () => {
    const accounts = [
      makeAccount('a1', 'Active Bank', 'cash_liquidity'),
      makeAccount('a2', 'Retired Bank', 'cash_liquidity', {
        metadata_json: JSON.stringify({ retiredAfterYm: '2026-12' }),
      }),
    ];
    const accountSnapshots: AccountSnapshot[] = [
      { id: '2026-12:a1', year_month: '2026-12', account_id: 'a1', balance: 1000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-12:a2', year_month: '2026-12', account_id: 'a2', balance: 500, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const live2027 = computeWealthSnapshot({
      accounts,
      holdings: [],
      accountSnapshots,
      holdingSnapshots: [],
      activeAtYearMonth: '2027-01',
    });
    expect(live2027.totalLiquidity).toBe(1000);
    expect(live2027.accountItems).toHaveLength(1);

    const live2027WithRetired = computeWealthSnapshot({
      accounts,
      holdings: [],
      accountSnapshots,
      holdingSnapshots: [],
      activeAtYearMonth: '2027-01',
      includeRetired: true,
    });
    expect(live2027WithRetired.totalLiquidity).toBe(1500);
    expect(live2027WithRetired.accountItems).toHaveLength(2);
  });

  it('infers effective activeFromYm from earliestSnapshotYm when explicit activeFromYm is absent', () => {
    // Explicit activeFromYm wins over earliestSnapshotYm
    const explicitMeta = JSON.stringify({ activeFromYm: '2025-06' });
    expect(getEffectiveActiveFromYm(explicitMeta, '2024-01')).toBe('2025-06');

    // Falls back to earliestSnapshotYm when activeFromYm is not set
    expect(getEffectiveActiveFromYm('{}', '2025-03')).toBe('2025-03');
    expect(getEffectiveActiveFromYm('{}', '  2025-03  ')).toBe('2025-03');

    // Empty/whitespace/null returns null
    expect(getEffectiveActiveFromYm('{}', null)).toBeNull();
    expect(getEffectiveActiveFromYm('{}', '   ')).toBeNull();
    expect(getEffectiveActiveFromYm('{}')).toBeNull();

    // isEntityActiveInYear hides a 2025-opened account in 2024 when earliestSnapshotYm is provided
    expect(isEntityActiveInYear('{}', 2024)).toBe(true); // backward-compatible default
    expect(isEntityActiveInYear('{}', 2024, '2025-02')).toBe(false);
    expect(isEntityActiveInYear('{}', 2025, '2025-02')).toBe(true);
    expect(isEntityActiveInYear('{}', 2026, '2025-02')).toBe(true);

    // Combines earliestSnapshotYm with retiredAfterYm
    const retiredMeta = JSON.stringify({ retiredAfterYm: '2025-11' });
    expect(isEntityActiveInYear(retiredMeta, 2024, '2025-02')).toBe(false);
    expect(isEntityActiveInYear(retiredMeta, 2025, '2025-02')).toBe(true);
    expect(isEntityActiveInYear(retiredMeta, 2026, '2025-02')).toBe(false);
  });

  it('ignores snapshots newer than activeAtYearMonth when yearMonth is omitted in computeWealthSnapshot', () => {
    const accounts = [makeAccount('a1', 'Checking', 'cash_liquidity')];
    const holdings = [makeHolding('h1', 'VWCE')];
    const accountSnapshots: AccountSnapshot[] = [
      { id: '2026-01:a1', year_month: '2026-01', account_id: 'a1', balance: 2000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-04:a1', year_month: '2026-04', account_id: 'a1', balance: 9000, updated_at_ms: 1, deleted_at_ms: null },
    ];
    const holdingSnapshots: HoldingSnapshot[] = [
      { id: '2026-01:h1', year_month: '2026-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-04:h1', year_month: '2026-04', holding_id: 'h1', shares: 50, unit_price: 150, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const snapAtFeb = computeWealthSnapshot({
      accounts,
      holdings,
      accountSnapshots,
      holdingSnapshots,
      activeAtYearMonth: '2026-02',
    });
    expect(snapAtFeb.totalLiquidity).toBe(2000);
    expect(snapAtFeb.totalHoldings).toBe(1000);
    expect(snapAtFeb.accountItems[0].yearMonth).toBe('2026-01');
    expect(snapAtFeb.holdingItems[0].yearMonth).toBe('2026-01');
  });

  it('filters retired credit cards and enforces activeAtYearMonth upper bound in computeCreditUtilization', () => {
    const cards: Account[] = [
      makeAccount('cc_active', 'Active Visa', 'credit_card', {
        metadata_json: JSON.stringify({ creditLimit: 4000 }),
      }),
      makeAccount('cc_retired', 'Retired Amex', 'credit_card', {
        metadata_json: JSON.stringify({ creditLimit: 6000, retiredAfterYm: '2026-01' }),
      }),
    ];
    const snaps: AccountSnapshot[] = [
      { id: '2026-01:cc_active', year_month: '2026-01', account_id: 'cc_active', balance: 800, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-04:cc_active', year_month: '2026-04', account_id: 'cc_active', balance: 3200, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-01:cc_retired', year_month: '2026-01', account_id: 'cc_retired', balance: 1200, updated_at_ms: 1, deleted_at_ms: null },
    ];

    // Exact yearMonth '2026-02' filters out retired card
    const exactFeb = computeCreditUtilization(cards, snaps, '2026-02');
    expect(exactFeb.cards.map((c) => c.account.id)).toEqual(['cc_active']);
    expect(exactFeb.totalBalance).toBe(0);

    // activeAtYearMonth '2026-02' picks latest <= '2026-02' (ignoring '2026-04') and filters retired card
    const asOfFeb = computeCreditUtilization(cards, snaps, undefined, {
      activeAtYearMonth: '2026-02',
    });
    expect(asOfFeb.cards.map((c) => c.account.id)).toEqual(['cc_active']);
    expect(asOfFeb.totalBalance).toBe(800);
    expect(asOfFeb.totalCreditLimit).toBe(4000);
    expect(asOfFeb.aggregateUtilizationPct).toBeCloseTo(20, 6);

    // includeRetired: true keeps the retired card
    const asOfFebWithRetired = computeCreditUtilization(cards, snaps, undefined, {
      activeAtYearMonth: '2026-02',
      includeRetired: true,
    });
    expect(asOfFebWithRetired.cards).toHaveLength(2);
    expect(asOfFebWithRetired.totalBalance).toBe(2000);
  });

  it('handles inverted lifecycle ranges and pads years < 1000 in isEntityActiveInYear', () => {
    const invertedMeta = JSON.stringify({
      activeFromYm: '2026-09',
      retiredAfterYm: '2026-03',
    });
    expect(isEntityActiveInYear(invertedMeta, 2026)).toBe(false);
    expect(isEntityActiveInYear(invertedMeta, 2025)).toBe(false);
    expect(isEntityActiveInYear(invertedMeta, 2027)).toBe(false);

    // Year 999 zero-padded to '0999' compares accurately against '2025-01'
    const modernMeta = JSON.stringify({ activeFromYm: '2025-01' });
    expect(isEntityActiveInYear(modernMeta, 999)).toBe(false);
    expect(isEntityActiveInYear('{}', 999)).toBe(true);
  });
});
