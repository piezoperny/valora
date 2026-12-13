import { describe, expect, it } from 'vitest';
import { computeNetWorthDrivers } from '../../src/domain/drivers';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  MonthlySnapshot,
} from '../../src/types/models';

function makeMonthly(ym: string): MonthlySnapshot {
  return {
    id: ym,
    year_month: ym,
    override_income: null,
    override_expenses: null,
    notes: '',
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeAccount(id: string, name: string, group_type: Account['group_type']): Account {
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
  };
}

function makeHolding(id: string, symbol: string, portfolio_group: string): Holding {
  return {
    id,
    symbol,
    quote_ticker: symbol,
    exchange_label: 'XETRA',
    name: symbol,
    asset_class: 'etf',
    portfolio_group,
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('drivers.ts — Net Worth Drivers (Saved vs. Grown)', () => {
  it('cancels out internal cash-to-ETF transfer cleanly (Saved = 0, Grown = 0) and tracks Contributions', () => {
    const months = [makeMonthly('2026-01'), makeMonthly('2026-02')];
    const cash = makeAccount('a1', 'Checking', 'cash_liquidity');
    const etf = makeHolding('h1', 'VWCE', 'Core Portfolio');

    // Month 1: 5000 cash + 10 shares @ 100 (1000) = 6000 NW
    // Month 2: transfer 1000 cash -> buy 10 shares @ 100 => 4000 cash + 20 shares @ 100 (2000) = 6000 NW
    const accountSnapshots: AccountSnapshot[] = [
      { id: '2026-01:a1', year_month: '2026-01', account_id: 'a1', balance: 5000, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-02:a1', year_month: '2026-02', account_id: 'a1', balance: 4000, updated_at_ms: 1, deleted_at_ms: null },
    ];
    const holdingSnapshots: HoldingSnapshot[] = [
      { id: '2026-01:h1', year_month: '2026-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-02:h1', year_month: '2026-02', holding_id: 'h1', shares: 20, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const res = computeNetWorthDrivers({
      monthlySnapshots: months,
      accounts: [cash],
      holdings: [etf],
      accountSnapshots,
      holdingSnapshots,
    });

    expect(res.periods).toHaveLength(1);
    expect(res.periods[0].saved).toBe(0);
    expect(res.periods[0].grown).toBe(0);
    expect(res.periods[0].deltaNetWorth).toBe(0);
    expect(res.periods[0].totalContributions).toBe(1000);
    expect(res.investmentShareShift.startInvestedPct).toBeCloseTo((1000 / 6000) * 100, 5);
    expect(res.investmentShareShift.currentInvestedPct).toBeCloseTo((2000 / 6000) * 100, 5);
  });

  it('satisfies Saved_t + Grown_t === DeltaNetWorth_t across randomized multi-asset/holding timelines (property test)', () => {
    // Deterministic PRNG (LCG) for reproducible property test
    let seed = 42;
    const rand = (min: number, max: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return min + (seed / 0xffffffff) * (max - min);
    };

    const accounts: Account[] = [
      makeAccount('cash', 'Checking', 'cash_liquidity'),
      makeAccount('re', 'House', 'real_estate'),
      makeAccount('loan', 'Mortgage', 'loan'),
    ];
    const holdings: Holding[] = [
      makeHolding('h1', 'VWCE', 'Core Portfolio'),
      makeHolding('h2', 'BTC', 'Crypto Portfolio'),
    ];

    const monthlySnapshots: MonthlySnapshot[] = [];
    const accountSnapshots: AccountSnapshot[] = [];
    const holdingSnapshots: HoldingSnapshot[] = [];

    for (let m = 1; m <= 12; m++) {
      const ym = `2026-${String(m).padStart(2, '0')}`;
      monthlySnapshots.push(makeMonthly(ym));
      accountSnapshots.push(
        { id: `${ym}:cash`, year_month: ym, account_id: 'cash', balance: Math.round(rand(2000, 15000)), updated_at_ms: 1, deleted_at_ms: null },
        { id: `${ym}:re`, year_month: ym, account_id: 're', balance: Math.round(rand(200000, 230000)), updated_at_ms: 1, deleted_at_ms: null },
        { id: `${ym}:loan`, year_month: ym, account_id: 'loan', balance: Math.round(rand(140000, 160000)), updated_at_ms: 1, deleted_at_ms: null },
      );
      holdingSnapshots.push(
        { id: `${ym}:h1`, year_month: ym, holding_id: 'h1', shares: Math.round(rand(50, 120)), unit_price: Number(rand(90, 140).toFixed(2)), updated_at_ms: 1, deleted_at_ms: null },
        { id: `${ym}:h2`, year_month: ym, holding_id: 'h2', shares: Number(rand(0.1, 0.8).toFixed(3)), unit_price: Math.round(rand(40000, 70000)), updated_at_ms: 1, deleted_at_ms: null },
      );
    }

    for (const granularity of ['monthly', 'quarterly', 'yearly'] as const) {
      const res = computeNetWorthDrivers({
        monthlySnapshots,
        accounts,
        holdings,
        accountSnapshots,
        holdingSnapshots,
        granularity,
      });

      for (const p of res.periods) {
        expect(p.saved + p.grown).toBeCloseTo(p.deltaNetWorth, 6);
        expect(p.cumulativeSaved + p.cumulativeGrown).toBeCloseTo(
          p.cumulativeNetWorthChange,
          6,
        );
      }
      expect(res.totalSaved + res.totalGrown).toBeCloseTo(res.totalNetWorthChange, 6);
    }
  });

  it('supports portfolio_group filter and quarterly aggregation', () => {
    const months = [
      makeMonthly('2026-01'),
      makeMonthly('2026-02'),
      makeMonthly('2026-03'),
      makeMonthly('2026-04'),
    ];
    const h1 = makeHolding('h1', 'VWCE', 'Core Portfolio');
    const h2 = makeHolding('h2', 'BTC', 'Crypto Portfolio');

    const holdingSnapshots: HoldingSnapshot[] = [
      { id: '2026-01:h1', year_month: '2026-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-02:h1', year_month: '2026-02', holding_id: 'h1', shares: 10, unit_price: 110, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-03:h1', year_month: '2026-03', holding_id: 'h1', shares: 15, unit_price: 110, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-04:h1', year_month: '2026-04', holding_id: 'h1', shares: 15, unit_price: 120, updated_at_ms: 1, deleted_at_ms: null },
      { id: '2026-01:h2', year_month: '2026-01', holding_id: 'h2', shares: 1, unit_price: 50000, updated_at_ms: 1, deleted_at_ms: null },
    ];

    const res = computeNetWorthDrivers({
      monthlySnapshots: months,
      accounts: [],
      holdings: [h1, h2],
      accountSnapshots: [],
      holdingSnapshots,
      portfolioGroup: 'Core Portfolio',
      granularity: 'quarterly',
    });

    expect(res.portfolioGroupFilter).toBe('Core Portfolio');
    expect(res.periods.map((p) => p.period)).toEqual(['2026-Q1', '2026-Q2']);
    // Q1: Feb grown = 10*(110-100)=100, Mar contrib = 5*110=550 (saved=550)
    expect(res.periods[0].grown).toBeCloseTo(100, 6);
    expect(res.periods[0].saved).toBeCloseTo(550, 6);
    // Q2: Apr grown = 15*(120-110)=150
    expect(res.periods[1].grown).toBeCloseTo(150, 6);
  });

  it('does not treat a sold or missing-snapshot holding as a -100% price crash or phantom +Saved', () => {
    const months = [makeMonthly('2026-01'), makeMonthly('2026-02')];
    const cashAcc: Account = {
      id: 'a1',
      name: 'Cash',
      group_type: 'cash_liquidity',
      is_liability: 0,
      country_code: 'IT',
      currency: 'EUR',
      metadata_json: '{}',
      sort_order: 0,
      is_archived: 0,
      updated_at_ms: 1,
      deleted_at_ms: null,
    };
    const h1 = makeHolding('h1', 'VWCE', 'Core Portfolio');

    const res = computeNetWorthDrivers({
      monthlySnapshots: months,
      accounts: [cashAcc],
      holdings: [h1],
      accountSnapshots: [
        { id: '2026-01:a1', year_month: '2026-01', account_id: 'a1', balance: 0, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-02:a1', year_month: '2026-02', account_id: 'a1', balance: 1000, updated_at_ms: 1, deleted_at_ms: null },
      ],
      holdingSnapshots: [
        { id: '2026-01:h1', year_month: '2026-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
        // Sold completely in Feb with no snapshot (or shares=0, unit_price=0)
      ],
    });

    expect(res.periods[0].deltaNetWorth).toBeCloseTo(0, 6);
    expect(res.periods[0].grown).toBeCloseTo(0, 6);
    expect(res.periods[0].saved).toBeCloseTo(0, 6);
  });

  it('uses unified effective price across computeMonthState and decomposition when unit_price <= 0', () => {
    const months = [makeMonthly('2026-01'), makeMonthly('2026-02'), makeMonthly('2026-03')];
    const h1 = makeHolding('h1', 'VWCE', 'Core Portfolio');
    const hMeta: Holding = {
      ...makeHolding('h2', 'EIMI', 'Core Portfolio'),
      metadata_json: JSON.stringify({ manualUnitPrice: 50 }),
    };

    const res = computeNetWorthDrivers({
      monthlySnapshots: months,
      accounts: [],
      holdings: [h1, hMeta],
      accountSnapshots: [],
      holdingSnapshots: [
        { id: '2026-01:h1', year_month: '2026-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
        // Missing price (unit_price = 0) in 2026-02 -> must carry forward 100 in BOTH state and decomposition
        { id: '2026-02:h1', year_month: '2026-02', holding_id: 'h1', shares: 10, unit_price: 0, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-03:h1', year_month: '2026-03', holding_id: 'h1', shares: 10, unit_price: 110, updated_at_ms: 1, deleted_at_ms: null },
        // h2 has unit_price = 0 in 2026-01 -> uses manualUnitPrice 50 consistently
        { id: '2026-01:h2', year_month: '2026-01', holding_id: 'h2', shares: 4, unit_price: 0, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-02:h2', year_month: '2026-02', holding_id: 'h2', shares: 4, unit_price: 0, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-03:h2', year_month: '2026-03', holding_id: 'h2', shares: 4, unit_price: 55, updated_at_ms: 1, deleted_at_ms: null },
      ],
    });

    expect(res.periods).toHaveLength(2);
    // Feb: no fake negative saved or crash when unit_price is 0
    expect(res.periods[0].deltaNetWorth).toBeCloseTo(0, 6);
    expect(res.periods[0].grown).toBeCloseTo(0, 6);
    expect(res.periods[0].saved).toBeCloseTo(0, 6);
    // Mar: h1 +100, h2 +20 = +120 grown, 0 saved
    expect(res.periods[1].deltaNetWorth).toBeCloseTo(120, 6);
    expect(res.periods[1].grown).toBeCloseTo(120, 6);
    expect(res.periods[1].saved).toBeCloseTo(0, 6);
  });

  it('adjusts stock splits cleanly so 2-for-1 and reverse splits report 0 fake loss and 0 fake contribution', () => {
    const months = [makeMonthly('2026-01'), makeMonthly('2026-02'), makeMonthly('2026-03')];
    const h1 = makeHolding('h1', 'NVDA', 'Core Portfolio');

    const res = computeNetWorthDrivers({
      monthlySnapshots: months,
      accounts: [],
      holdings: [h1],
      accountSnapshots: [],
      holdingSnapshots: [
        { id: '2026-01:h1', year_month: '2026-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
        // 2-for-1 split (+10 shares) with unchanged value (20 @ 50 = 1000)
        { id: '2026-02:h1', year_month: '2026-02', holding_id: 'h1', shares: 20, unit_price: 50, updated_at_ms: 1, deleted_at_ms: null },
        // 1-for-2 reverse split (-10 shares) + 10% market gain (10 @ 110 = 1100)
        { id: '2026-03:h1', year_month: '2026-03', holding_id: 'h1', shares: 10, unit_price: 110, updated_at_ms: 1, deleted_at_ms: null },
      ],
      holdingTrades: [
        {
          id: 'sp1',
          holding_id: 'h1',
          date: '2026-02-10',
          type: 'split',
          shares: 10,
          unit_price: 0,
          fees: 0,
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: 'sp2',
          holding_id: 'h1',
          date: '2026-03-10',
          type: 'split',
          shares: -10,
          unit_price: 0,
          fees: 0,
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
      ],
    });

    expect(res.periods[0].grown).toBeCloseTo(0, 6);
    expect(res.periods[0].saved).toBeCloseTo(0, 6);
    expect(res.periods[0].totalContributions).toBeCloseTo(0, 6);

    expect(res.periods[1].grown).toBeCloseTo(100, 6);
    expect(res.periods[1].saved).toBeCloseTo(0, 6);
    expect(res.periods[1].totalContributions).toBeCloseTo(0, 6);
  });

  it('treats revalued asset purchase (0 -> >0) and disposal (>0 -> 0) as balance-sheet transfers rather than grown', () => {
    const months = [
      makeMonthly('2026-01'),
      makeMonthly('2026-02'),
      makeMonthly('2026-03'),
      makeMonthly('2026-04'),
    ];
    const cash = makeAccount('cash', 'Checking', 'cash_liquidity');
    const car = makeAccount('car', 'Car', 'vehicle');

    const res = computeNetWorthDrivers({
      monthlySnapshots: months,
      accounts: [cash, car],
      holdings: [],
      accountSnapshots: [
        // Jan: 30k cash, no car
        { id: '2026-01:cash', year_month: '2026-01', account_id: 'cash', balance: 30000, updated_at_ms: 1, deleted_at_ms: null },
        // Feb: buy 20k car with cash (0 -> 20k) -> 0 grown, 0 saved
        { id: '2026-02:cash', year_month: '2026-02', account_id: 'cash', balance: 10000, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-02:car', year_month: '2026-02', account_id: 'car', balance: 20000, updated_at_ms: 1, deleted_at_ms: null },
        // Mar: car depreciates 20k -> 18k -> -2k grown, 0 saved
        { id: '2026-03:cash', year_month: '2026-03', account_id: 'cash', balance: 10000, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-03:car', year_month: '2026-03', account_id: 'car', balance: 18000, updated_at_ms: 1, deleted_at_ms: null },
        // Apr: sell car for 18k cash (18k -> 0) -> 0 grown, 0 saved
        { id: '2026-04:cash', year_month: '2026-04', account_id: 'cash', balance: 28000, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-04:car', year_month: '2026-04', account_id: 'car', balance: 0, updated_at_ms: 1, deleted_at_ms: null },
      ],
      holdingSnapshots: [],
    });

    expect(res.periods[0].grown).toBe(0);
    expect(res.periods[0].saved).toBe(0);
    expect(res.periods[1].grown).toBe(-2000);
    expect(res.periods[1].saved).toBe(0);
    expect(res.periods[2].grown).toBe(0);
    expect(res.periods[2].saved).toBe(0);
  });

  it('preserves full portfolioGroups list when filtered and clamps out-of-range quarter months', () => {
    const months = [makeMonthly('2026-01'), makeMonthly('2026-13')];
    const h1 = makeHolding('h1', 'VWCE', 'Core Portfolio');
    const h2 = makeHolding('h2', 'BTC', 'Crypto Portfolio');

    const res = computeNetWorthDrivers({
      monthlySnapshots: months,
      accounts: [],
      holdings: [h1, h2],
      accountSnapshots: [],
      holdingSnapshots: [
        { id: '2026-01:h1', year_month: '2026-01', holding_id: 'h1', shares: 10, unit_price: 100, updated_at_ms: 1, deleted_at_ms: null },
        { id: '2026-13:h1', year_month: '2026-13', holding_id: 'h1', shares: 10, unit_price: 110, updated_at_ms: 1, deleted_at_ms: null },
      ],
      portfolioGroup: 'Core Portfolio',
      granularity: 'quarterly',
    });

    // Must NOT truncate portfolioGroups to only the selected filter
    expect(res.portfolioGroups).toEqual(['Core Portfolio', 'Crypto Portfolio']);
    // Month 13 clamped to Q4 (never Q5)
    expect(res.periods[0].period).toBe('2026-Q4');
  });
});
