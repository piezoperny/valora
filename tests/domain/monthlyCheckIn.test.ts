import { describe, expect, it } from 'vitest';
import {
  computeCheckInLiveTotals,
  parseCheckInAmountDraft,
  prepareMonthlyCheckIn,
} from '../../src/domain/monthlyCheckIn';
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
    quote_ticker: '',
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

describe('monthlyCheckIn domain engine', () => {
  it('classifies active accounts and holdings as recorded, carried, or missing while excluding retired/archived entities', () => {
    const accRecorded = makeAccount('a-rec', 'Main Checking');
    const accCarried = makeAccount('a-car', 'Savings');
    const accMissing = makeAccount('a-mis', 'New Card', {
      group_type: 'credit_card',
      is_liability: 1,
    });
    const accRetired = makeAccount('a-ret', 'Closed Bank', {
      metadata_json: JSON.stringify({ retiredAfterYm: '2026-09' }),
    });

    const holdTrade = makeHolding('h-etf', 'VWCE');
    const holdArchived = makeHolding('h-arch', 'OLD', { is_archived: 1 });

    const accountSnapshots: AccountSnapshot[] = [
      { id: '2026-10:a-rec', year_month: '2026-10', account_id: 'a-rec', balance: 4000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-11:a-rec', year_month: '2026-11', account_id: 'a-rec', balance: 4500, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-10:a-car', year_month: '2026-10', account_id: 'a-car', balance: 10000, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const holdingSnapshots: HoldingSnapshot[] = [
      { id: '2026-10:h-etf', year_month: '2026-10', holding_id: 'h-etf', shares: 10, unit_price: 120, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const holdingTrades: HoldingTrade[] = [
      {
        id: 'tr-1',
        holding_id: 'h-etf',
        date: '2026-10-05',
        type: 'buy',
        shares: 10,
        unit_price: 118,
        fees: 0,
        notes: '',
        created_at_ms: 1,
        updated_at_ms: 1,
        deleted_at_ms: null,
      },
      {
        id: 'tr-2',
        holding_id: 'h-etf',
        date: '2026-11-12',
        type: 'buy',
        shares: 5,
        unit_price: 124,
        fees: 0,
        notes: '',
        created_at_ms: 2,
        updated_at_ms: 2,
        deleted_at_ms: null,
      },
    ];

    const checklist = prepareMonthlyCheckIn({
      targetYearMonth: '2026-11',
      accounts: [accRecorded, accCarried, accMissing, accRetired],
      holdings: [holdTrade, holdArchived],
      accountSnapshots,
      holdingSnapshots,
      holdingTrades,
    });

    // Retired & archived excluded -> 3 active accounts + 1 active holding = 4
    expect(checklist.totalCount).toBe(4);
    expect(checklist.recordedCount).toBe(1);
    expect(checklist.carriedCount).toBe(2);
    expect(checklist.missingCount).toBe(1);
    expect(checklist.isComplete).toBe(false);

    const recItem = checklist.accounts.find((a) => a.account.id === 'a-rec')!;
    expect(recItem.status).toBe('recorded');
    expect(recItem.draftBalance).toBe(4500);

    const carItem = checklist.accounts.find((a) => a.account.id === 'a-car')!;
    expect(carItem.status).toBe('carried');
    expect(carItem.sourceYearMonth).toBe('2026-10');
    expect(carItem.draftBalance).toBe(10000);

    const misItem = checklist.accounts.find((a) => a.account.id === 'a-mis')!;
    expect(misItem.status).toBe('missing');
    expect(misItem.draftBalance).toBeNull();

    const etfItem = checklist.holdings[0];
    expect(etfItem.isTradeTracked).toBe(true);
    expect(etfItem.effectiveShares).toBe(15); // 10 + 5 from trades
    expect(etfItem.status).toBe('carried');
    expect(etfItem.sourceYearMonth).toBe('2026-10');
    expect(etfItem.draftUnitPrice).toBe(120);

    // Prior month baseline (2026-10): 4000 + 10000 + (10 * 120) = 15200
    expect(checklist.priorYearMonth).toBe('2026-10');
    expect(checklist.priorNetWorth).toBe(15200);
  });

  it('evaluates arithmetic expressions and computes live Net Worth, Cash, Investments, Liabilities, and MoM delta', () => {
    expect(parseCheckInAmountDraft('1200+450')).toBe(1650);
    expect(parseCheckInAmountDraft('  ')).toBeNull();

    const accCash = makeAccount('a-cash', 'Checking');
    const accCard = makeAccount('a-card', 'Credit Card', {
      group_type: 'credit_card',
      is_liability: 1,
    });
    const hold = makeHolding('h-1', 'VWCE');

    const checklist = prepareMonthlyCheckIn({
      targetYearMonth: '2026-11',
      accounts: [accCash, accCard],
      holdings: [hold],
      accountSnapshots: [
        { id: '2026-10:a-cash', year_month: '2026-10', account_id: 'a-cash', balance: 5000, updated_at_ms: 1, deleted_at_ms: null },
      ],
      holdingSnapshots: [
        { id: '2026-10:h-1', year_month: '2026-10', holding_id: 'h-1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
      ],
    });

    const totals = computeCheckInLiveTotals({
      checklist,
      accountDrafts: {
        'a-cash': '4000+1500',
        'a-card': '500',
      },
      holdingDrafts: {
        'h-1': { shares: '10', unitPrice: '110' },
      },
    });

    expect(totals.liquidCash).toBe(5500);
    expect(totals.investments).toBe(1100);
    expect(totals.liabilities).toBe(500);
    expect(totals.netWorth).toBe(6100); // 5500 + 1100 - 500
    expect(totals.priorNetWorth).toBe(6000); // 5000 + 1000
    expect(totals.momDelta).toBe(100);
  });
});
