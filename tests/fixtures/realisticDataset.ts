/**
 * Deterministic, realistic 12-month personal finance dataset (`2026-01` .. `2026-12`)
 * for reproducing real-world budget behavior and verifying domain invariants.
 *
 * Key characteristics:
 * - Front-loaded Day-1 fixed expenses (Rent €650, Utilities €65, Subscriptions €35 = €750)
 * - Variable discretionary spending distributed across days 3..28
 * - Completed months `2026-01`..`2026-11` (covering 28-, 30-, and 31-day months)
 * - Active partial month `2026-12` as of Day 17, spending below the 3-month average
 * - Edge cases: split parent + children, partial refund (`refund_of_tx_id`),
 *   `exclude_from_stats: 1` internal transfer, and soft-deleted (`deleted_at_ms`) row
 * - Accounts (checking, savings, credit card liability), monthly snapshots,
 *   category budgets, and ETF holdings/trades/snapshots
 */

import type {
  Account,
  AccountSnapshot,
  Category,
  CategoryBudget,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
  Transaction,
} from '../../src/types/models';

export interface RealisticDataset {
  activeYearMonth: string;
  asOfDay: number;
  categories: Category[];
  categoryBudgets: CategoryBudget[];
  transactions: Transaction[];
  accounts: Account[];
  monthlySnapshots: MonthlySnapshot[];
  accountSnapshots: AccountSnapshot[];
  holdings: Holding[];
  holdingTrades: HoldingTrade[];
  holdingSnapshots: HoldingSnapshot[];
}

const BASE_TS = 1_767_225_600_000; // 2026-01-01T00:00:00Z

const MONTHS_2026 = [
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06',
  '2026-07',
  '2026-08',
  '2026-09',
  '2026-10',
  '2026-11',
  '2026-12',
] as const;

function makeTx(
  id: string,
  date: string,
  amount: number,
  primary_category: string,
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
    created_at_ms: BASE_TS,
    updated_at_ms: BASE_TS,
    deleted_at_ms: null,
    ...overrides,
  };
}

export function buildRealisticDataset(): RealisticDataset {
  const categories: Category[] = [
    {
      id: 'cat-salary',
      primary_name: 'Salary',
      secondary_name: 'Primary',
      type: 'income',
      icon_key: 'briefcase',
      color_hex: '#2D7A59',
      sort_order: 0,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'cat-housing',
      primary_name: 'Housing',
      secondary_name: 'Rent & Bills',
      type: 'expense',
      icon_key: 'home',
      color_hex: '#5C6BC0',
      sort_order: 1,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'cat-food',
      primary_name: 'Food',
      secondary_name: 'Groceries',
      type: 'expense',
      icon_key: 'shopping-cart',
      color_hex: '#26A69A',
      sort_order: 2,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'cat-dining',
      primary_name: 'Dining Out',
      secondary_name: 'Restaurants',
      type: 'expense',
      icon_key: 'utensils',
      color_hex: '#FFA726',
      sort_order: 3,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'cat-transport',
      primary_name: 'Transport',
      secondary_name: 'Transit',
      type: 'expense',
      icon_key: 'train',
      color_hex: '#42A5F5',
      sort_order: 4,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'cat-shopping',
      primary_name: 'Shopping',
      secondary_name: 'General',
      type: 'expense',
      icon_key: 'shopping-bag',
      color_hex: '#AB47BC',
      sort_order: 5,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'cat-household',
      primary_name: 'Household',
      secondary_name: 'Supplies',
      type: 'expense',
      icon_key: 'home',
      color_hex: '#8D6E63',
      sort_order: 6,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
  ];

  const categoryBudgets: CategoryBudget[] = [
    {
      id: 'dining out',
      primary_category: 'Dining Out',
      is_watchlisted: 1,
      monthly_budget: 120,
      sort_order: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'food',
      primary_category: 'Food',
      is_watchlisted: 1,
      monthly_budget: 260,
      sort_order: 1,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'housing',
      primary_category: 'Housing',
      is_watchlisted: 1,
      monthly_budget: 750,
      sort_order: 2,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'transport',
      primary_category: 'Transport',
      is_watchlisted: 0,
      monthly_budget: 80,
      sort_order: 3,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
  ];

  const transactions: Transaction[] = [];

  // Completed months: 2026-01 .. 2026-11
  for (let idx = 0; idx < 11; idx++) {
    const ym = MONTHS_2026[idx];
    // Deterministic slight monthly variation (-10, 0, +10)
    const jitter = ((idx % 3) - 1) * 10;

    // Income
    transactions.push(
      makeTx(`tx-${ym}-salary`, `${ym}-25`, 2850, 'Salary', {
        secondary_category: 'Primary',
        notes: 'Monthly net salary',
      }),
    );

    // Front-loaded Day-1 fixed bills: 650 + 65 + 35 = 750
    transactions.push(
      makeTx(`tx-${ym}-rent`, `${ym}-01`, -650, 'Housing', {
        secondary_category: 'Rent',
        notes: 'Monthly rent',
      }),
      makeTx(`tx-${ym}-utilities`, `${ym}-01`, -65, 'Housing', {
        secondary_category: 'Utilities',
        notes: 'Electricity & Fiber',
      }),
      makeTx(`tx-${ym}-subs`, `${ym}-01`, -35, 'Shopping', {
        secondary_category: 'Subscriptions',
        notes: 'Gym & cloud storage',
      }),
    );

    // First half variable spend (days 3..15): 60 + 45 + 30 + (60 + jitter) + 35 = 230 + jitter
    // Cumulative by Day 17 = 750 + 230 + jitter = 980 + jitter (3-mo avg for Sep/Oct/Nov = 980)
    transactions.push(
      makeTx(`tx-${ym}-food-1`, `${ym}-04`, -60, 'Food', {
        secondary_category: 'Groceries',
      }),
      makeTx(`tx-${ym}-dining-1`, `${ym}-06`, -45, 'Dining Out', {
        secondary_category: 'Restaurants',
      }),
      makeTx(`tx-${ym}-transport-1`, `${ym}-08`, -30, 'Transport', {
        secondary_category: 'Transit',
      }),
      makeTx(`tx-${ym}-food-2`, `${ym}-12`, -(60 + jitter), 'Food', {
        secondary_category: 'Groceries',
      }),
      makeTx(`tx-${ym}-dining-2`, `${ym}-15`, -35, 'Dining Out', {
        secondary_category: 'Cafes',
      }),
    );

    // Second half variable spend (days 18..28): 65 + 40 + 65 + 30 + 50 = 250
    // Full-month total = 1230 + jitter (3-mo avg for Sep/Oct/Nov = 1230)
    transactions.push(
      makeTx(`tx-${ym}-food-3`, `${ym}-19`, -65, 'Food', {
        secondary_category: 'Groceries',
      }),
      makeTx(`tx-${ym}-dining-3`, `${ym}-21`, -40, 'Dining Out', {
        secondary_category: 'Restaurants',
      }),
      makeTx(`tx-${ym}-food-4`, `${ym}-24`, -65, 'Food', {
        secondary_category: 'Groceries',
      }),
      makeTx(`tx-${ym}-transport-2`, `${ym}-26`, -30, 'Transport', {
        secondary_category: 'Transit',
      }),
      makeTx(`tx-${ym}-shopping-2`, `${ym}-28`, -50, 'Shopping', {
        secondary_category: 'General',
      }),
    );

    // Internal savings transfer (must be excluded from stats)
    transactions.push(
      makeTx(`tx-${ym}-transfer`, `${ym}-26`, -500, 'Transfer', {
        exclude_from_stats: 1,
        notes: 'Transfer to savings',
      }),
    );
  }

  // Add a split transaction in 2026-10 (replaces nothing; net -€80 = -€55 Food + -€25 Household)
  // Wait: keep Sep/Oct/Nov clean by placing the split + refund + soft-delete in 2026-08
  // AND a refund + split in 2026-12 so active month exercises them too.
  transactions.push(
    makeTx('tx-2026-08-split-parent', '2026-08-14', -80, 'Split', {
      type: 'split_parent',
      notes: 'Hypermarket receipt',
    }),
    makeTx('tx-2026-08-split-child-1', '2026-08-14', -55, 'Food', {
      parent_tx_id: 'tx-2026-08-split-parent',
    }),
    makeTx('tx-2026-08-split-child-2', '2026-08-14', -25, 'Household', {
      parent_tx_id: 'tx-2026-08-split-parent',
    }),
    // Soft-deleted duplicate (must be ignored everywhere)
    makeTx('tx-2026-11-deleted', '2026-11-10', -999, 'Shopping', {
      deleted_at_ms: BASE_TS + 1000,
    }),
  );

  // Active partial month: 2026-12 as of Day 17
  // Front-loaded Day-1 bills (650 + 65 = 715), then very light variable spend:
  //   - Food split child (-25) + Household split child (-15) = -40 (net)
  //   - Dining Out (-45)
  //   - Shopping (-80) with partial refund (+40) = -40 (net)
  // Total spent by Day 17 = 715 + 40 + 45 + 40 = €840 vs 3-mo avg Day 17 (€980) => -14.3% vs 3-mo
  // Naive linear projection would be 840 / 17 * 31 = €1,531.76 (HIGHER than €1,230 3-mo avg!)
  // Additive projection = 840 + (1230 - 980) = €1,090 (properly below €1,230 3-mo avg!)
  transactions.push(
    makeTx('tx-2026-12-freelance', '2026-12-10', 600, 'Salary', {
      secondary_category: 'Bonus',
      notes: 'Year-end bonus',
    }),
    makeTx('tx-2026-12-rent', '2026-12-01', -650, 'Housing', {
      secondary_category: 'Rent',
    }),
    makeTx('tx-2026-12-utilities', '2026-12-01', -65, 'Housing', {
      secondary_category: 'Utilities',
    }),
    makeTx('tx-2026-12-split-parent', '2026-12-05', -40, 'Split', {
      type: 'split_parent',
      notes: 'Market split',
    }),
    makeTx('tx-2026-12-split-food', '2026-12-05', -25, 'Food', {
      parent_tx_id: 'tx-2026-12-split-parent',
    }),
    makeTx('tx-2026-12-split-household', '2026-12-05', -15, 'Household', {
      parent_tx_id: 'tx-2026-12-split-parent',
    }),
    makeTx('tx-2026-12-dining', '2026-12-08', -45, 'Dining Out', {
      secondary_category: 'Restaurants',
    }),
    makeTx('tx-2026-12-shop', '2026-12-11', -80, 'Shopping', {
      secondary_category: 'Clothing',
    }),
    makeTx('tx-2026-12-shop-refund', '2026-12-14', 40, 'Shopping', {
      refund_of_tx_id: 'tx-2026-12-shop',
      notes: 'Returned one item',
    }),
    makeTx('tx-2026-12-transfer-excl', '2026-12-15', -400, 'Transfer', {
      exclude_from_stats: 1,
      notes: 'Excluded transfer',
    }),
    makeTx('tx-2026-12-deleted', '2026-12-16', -500, 'Dining Out', {
      deleted_at_ms: BASE_TS + 2000,
    }),
  );

  const accounts: Account[] = [
    {
      id: 'acc-checking',
      name: 'Main Checking',
      group_type: 'cash_liquidity',
      is_liability: 0,
      country_code: 'ES',
      currency: 'EUR',
      metadata_json: '{}',
      sort_order: 0,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'acc-savings',
      name: 'High-Yield Savings',
      group_type: 'savings',
      is_liability: 0,
      country_code: 'ES',
      currency: 'EUR',
      metadata_json: '{}',
      sort_order: 1,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
    {
      id: 'acc-credit',
      name: 'Visa Everyday',
      group_type: 'credit_card',
      is_liability: 1,
      country_code: 'ES',
      currency: 'EUR',
      metadata_json: JSON.stringify({ creditLimit: 3000 }),
      sort_order: 2,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
  ];

  const monthlySnapshots: MonthlySnapshot[] = [];
  const accountSnapshots: AccountSnapshot[] = [];
  const holdingSnapshots: HoldingSnapshot[] = [];
  const holdingTrades: HoldingTrade[] = [];

  const holdings: Holding[] = [
    {
      id: 'hold-vwce',
      symbol: 'VWCE',
      quote_ticker: 'VWCE.DE',
      exchange_label: 'XETRA',
      name: 'Vanguard FTSE All-World UCITS ETF',
      asset_class: 'etf',
      portfolio_group: 'Core',
      currency: 'EUR',
      metadata_json: '{}',
      sort_order: 0,
      is_archived: 0,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    },
  ];

  let vwceShares = 100;
  for (let idx = 0; idx < MONTHS_2026.length; idx++) {
    const ym = MONTHS_2026[idx];
    monthlySnapshots.push({
      id: ym,
      year_month: ym,
      override_income: null,
      override_expenses: null,
      notes: '',
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    });

    accountSnapshots.push(
      {
        id: `${ym}:acc-checking`,
        year_month: ym,
        account_id: 'acc-checking',
        balance: 3200 + idx * 150,
        updated_at_ms: BASE_TS,
        deleted_at_ms: null,
      },
      {
        id: `${ym}:acc-savings`,
        year_month: ym,
        account_id: 'acc-savings',
        balance: 12000 + idx * 500,
        updated_at_ms: BASE_TS,
        deleted_at_ms: null,
      },
      {
        id: `${ym}:acc-credit`,
        year_month: ym,
        account_id: 'acc-credit',
        balance: 450 + (idx % 3) * 50,
        updated_at_ms: BASE_TS,
        deleted_at_ms: null,
      },
    );

    const unitPrice = 120 + idx * 1.5;
    if (idx > 0) {
      vwceShares += 4;
      holdingTrades.push({
        id: `trade-${ym}-vwce`,
        holding_id: 'hold-vwce',
        date: `${ym}-05`,
        type: 'buy',
        shares: 4,
        unit_price: unitPrice,
        fees: 1,
        notes: 'Monthly DCA',
        created_at_ms: BASE_TS,
        updated_at_ms: BASE_TS,
        deleted_at_ms: null,
      });
    }

    holdingSnapshots.push({
      id: `${ym}:hold-vwce`,
      year_month: ym,
      holding_id: 'hold-vwce',
      shares: vwceShares,
      unit_price: unitPrice,
      updated_at_ms: BASE_TS,
      deleted_at_ms: null,
    });
  }

  return {
    activeYearMonth: '2026-12',
    asOfDay: 17,
    categories,
    categoryBudgets,
    transactions,
    accounts,
    monthlySnapshots,
    accountSnapshots,
    holdings,
    holdingTrades,
    holdingSnapshots,
  };
}
