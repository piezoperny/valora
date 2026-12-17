import { describe, expect, it } from 'vitest';
import {
  computeCashAdvisor,
  DEFAULT_CASH_ADVISOR_CONFIG,
  parseCashAdvisorConfig,
  serializeCashAdvisorConfig,
} from '../../src/domain/cashAdvisor';
import type {
  Account,
  AccountSnapshot,
  MonthlySnapshot,
  Transaction,
} from '../../src/types/models';

function makeAccount(
  id: string,
  group_type: Account['group_type'],
  is_liability = 0,
): Account {
  return {
    id,
    name: id,
    group_type,
    is_liability,
    country_code: 'ES',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeAccSnap(
  year_month: string,
  account_id: string,
  balance: number,
): AccountSnapshot {
  return {
    id: `${year_month}:${account_id}`,
    year_month,
    account_id,
    balance,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary_category = 'Food',
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    id,
    date,
    type: amount >= 0 ? 'deposit' : 'withdrawal',
    amount,
    category_id: null,
    primary_category,
    secondary_category: '',
    notes: '',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

describe('cashAdvisor.ts', () => {
  it('parses and clamps config safely from JSON settings', () => {
    expect(parseCashAdvisorConfig(undefined)).toEqual(
      DEFAULT_CASH_ADVISOR_CONFIG,
    );
    expect(parseCashAdvisorConfig('{not-json')).toEqual(
      DEFAULT_CASH_ADVISOR_CONFIG,
    );

    const raw = serializeCashAdvisorConfig({
      targetRunwayMonths: 99,
      expenseWindowMonths: 6,
      manualMonthlyExpense: 1450.555,
      extraCashReserve: -200,
    });
    const parsed = parseCashAdvisorConfig(raw);
    expect(parsed.targetRunwayMonths).toBe(36);
    expect(parsed.expenseWindowMonths).toBe(6);
    expect(parsed.manualMonthlyExpense).toBe(1450.56);
    expect(parsed.extraCashReserve).toBe(0);
  });

  it('subtracts credit card balance from liquid cash, excludes non-liquid accounts/loans, and excludes the incomplete active month from expense avg', () => {
    const accounts: Account[] = [
      makeAccount('checking', 'cash_liquidity', 0),
      makeAccount('savings', 'savings', 0),
      makeAccount('wallet', 'cash_on_hand', 0),
      makeAccount('house', 'real_estate', 0),
      makeAccount('card', 'credit_card', 1),
      makeAccount('mortgage', 'loan', 1),
    ];

    const accountSnapshots: AccountSnapshot[] = [
      makeAccSnap('2026-12', 'checking', 4000),
      makeAccSnap('2026-12', 'savings', 12000),
      makeAccSnap('2026-12', 'wallet', 500),
      makeAccSnap('2026-12', 'house', 200000),
      makeAccSnap('2026-12', 'card', 1500),
      makeAccSnap('2026-12', 'mortgage', 150000),
    ];

    const transactions: Transaction[] = [
      // Completed months: Oct (€1,000), Nov (€1,400) -> avg €1,200
      makeTx('o1', '2026-10-05', -1000),
      makeTx('n1', '2026-11-05', -1400),
      // Active incomplete month Dec (€200 so far) must NOT drag down the completed average
      makeTx('d1', '2026-12-03', -200),
    ];

    const result = computeCashAdvisor({
      transactions,
      accounts,
      accountSnapshots,
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 9, expenseWindowMonths: 12 },
    });

    // Gross liquidity = 4000 + 12000 + 500 = 16500; minus card 1500 = 15000
    expect(result.grossLiquidity).toBe(16500);
    expect(result.creditCardBalance).toBe(1500);
    expect(result.availableCash).toBe(15000);
    expect(result.computedAvgMonthlyExpense).toBeCloseTo(1200, 5);
    expect(result.expenseMonthsUsed).toBe(2);
    expect(result.usedCurrentMonthFallback).toBe(false);
    expect(result.emergencyFundTarget).toBeCloseTo(10800, 5); // 9 * 1200
    expect(result.currentRunwayMonths).toBeCloseTo(12.5, 5); // 15000 / 1200
    expect(result.investableSurplus).toBeCloseTo(4200, 5);
    expect(result.recommendedActionAmount).toBe(4000); // 4200 rounded to nearest €500
    expect(result.cushionShortfall).toBe(0);
    expect(result.status).toBe('ready_to_invest');
  });

  it('keeps deltas under €500 as on_target and rounds larger Invest/Retire amounts to the nearest €500', () => {
    const accounts = [makeAccount('checking', 'cash_liquidity', 0)];
    const transactions = [makeTx('m1', '2026-11-10', -1000)];

    // €400 short -> still on_target (won't tell user to retire investments for <€500)
    const smallShortfall = computeCashAdvisor({
      transactions,
      accounts,
      accountSnapshots: [makeAccSnap('2026-12', 'checking', 8600)],
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 9 },
    });
    expect(smallShortfall.status).toBe('on_target');
    expect(smallShortfall.recommendedActionAmount).toBe(0);

    // €1,300 short -> Retire €1,500
    const largerShortfall = computeCashAdvisor({
      transactions,
      accounts,
      accountSnapshots: [makeAccSnap('2026-12', 'checking', 7700)],
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 9 },
    });
    expect(largerShortfall.status).toBe('build_cushion');
    expect(largerShortfall.recommendedActionAmount).toBe(1500);

    // €13,243 surplus -> Invest €13,000
    const largeSurplus = computeCashAdvisor({
      transactions,
      accounts,
      accountSnapshots: [makeAccSnap('2026-12', 'checking', 22243)],
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 9 },
    });
    expect(largeSurplus.status).toBe('ready_to_invest');
    expect(largeSurplus.recommendedActionAmount).toBe(13000);
  });

  it('distinguishes 6M vs 12M expense window and honors manual override + extra cash reserve', () => {
    const accounts = [makeAccount('checking', 'cash_liquidity', 0)];
    const accountSnapshots = [makeAccSnap('2026-12', 'checking', 10000)];
    const transactions: Transaction[] = [
      // Early months (Jan..May): €2,000/mo
      makeTx('m1', '2026-01-10', -2000),
      makeTx('m2', '2026-02-10', -2000),
      makeTx('m3', '2026-03-10', -2000),
      makeTx('m4', '2026-04-10', -2000),
      makeTx('m5', '2026-05-10', -2000),
      // Recent 6 completed months (Jun..Nov): €1,000/mo
      makeTx('m6', '2026-06-10', -1000),
      makeTx('m7', '2026-07-10', -1000),
      makeTx('m8', '2026-08-10', -1000),
      makeTx('m9', '2026-09-10', -1000),
      makeTx('m10', '2026-10-10', -1000),
      makeTx('m11', '2026-11-10', -1000),
    ];

    const res6 = computeCashAdvisor({
      transactions,
      accounts,
      accountSnapshots,
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 9, expenseWindowMonths: 6 },
    });
    expect(res6.computedAvgMonthlyExpense).toBeCloseTo(1000, 5);
    expect(res6.emergencyFundTarget).toBeCloseTo(9000, 5);
    expect(res6.investableSurplus).toBeCloseTo(1000, 5);
    expect(res6.status).toBe('ready_to_invest');

    const res12 = computeCashAdvisor({
      transactions,
      accounts,
      accountSnapshots,
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 9, expenseWindowMonths: 12 },
    });
    // (5*2000 + 6*1000) / 11 = 16000 / 11 = 1454.545...
    expect(res12.computedAvgMonthlyExpense).toBeCloseTo(16000 / 11, 5);
    expect(res12.status).toBe('build_cushion');

    // Manual override + extra reserve
    const resOverride = computeCashAdvisor({
      transactions,
      accounts,
      accountSnapshots,
      asOfYearMonth: '2026-12',
      config: {
        targetRunwayMonths: 8,
        manualMonthlyExpense: 1000,
        extraCashReserve: 2000,
      },
    });
    expect(resOverride.isManualExpenseOverride).toBe(true);
    expect(resOverride.emergencyFundTarget).toBe(8000);
    expect(resOverride.totalCashTarget).toBe(10000);
    expect(resOverride.deltaAmount).toBe(0);
    expect(resOverride.status).toBe('on_target');
  });

  it('honors monthlySnapshot override_expenses and falls back to active month for new users', () => {
    const accounts = [makeAccount('checking', 'cash_liquidity', 0)];
    const accountSnapshots = [makeAccSnap('2026-12', 'checking', 5000)];
    const monthlySnapshots: MonthlySnapshot[] = [
      {
        id: '2026-11',
        year_month: '2026-11',
        override_income: null,
        override_expenses: 1500,
        notes: '',
        updated_at_ms: 1000,
        deleted_at_ms: null,
      },
    ];

    const withOverride = computeCashAdvisor({
      transactions: [],
      accounts,
      accountSnapshots,
      monthlySnapshots,
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 6 },
    });
    expect(withOverride.computedAvgMonthlyExpense).toBe(1500);
    expect(withOverride.emergencyFundTarget).toBe(9000);
    expect(withOverride.cushionShortfall).toBe(4000);
    expect(withOverride.status).toBe('build_cushion');

    // Brand-new user with only active month transactions
    const newUser = computeCashAdvisor({
      transactions: [makeTx('d1', '2026-12-05', -800)],
      accounts,
      accountSnapshots,
      asOfYearMonth: '2026-12',
      config: { targetRunwayMonths: 6 },
    });
    expect(newUser.usedCurrentMonthFallback).toBe(true);
    expect(newUser.computedAvgMonthlyExpense).toBe(800);
    expect(newUser.emergencyFundTarget).toBe(4800);
    expect(newUser.status).toBe('on_target'); // +200 is within ±200 tolerance (min(250, 800*0.25))

    // Completely empty
    const empty = computeCashAdvisor({
      transactions: [],
      accounts: [],
      accountSnapshots: [],
      asOfYearMonth: '2026-12',
    });
    expect(empty.status).toBe('insufficient_data');
  });
});
