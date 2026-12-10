/**
 * Canonical TypeScript data models for Valora (`valora.db`, schema_version = 3).
 * Matches Section 2 of `valora_v3_hydrogen_plan.md` 1:1.
 */

export type SyncMetaKey =
  | 'db_instance_id'
  | 'last_synced_drive_file_id'
  | 'last_synced_drive_file_name'
  | 'last_synced_revision_id'
  | 'last_synced_at_ms'
  | 'local_dirty';

export interface SyncMetaEntry {
  key: SyncMetaKey | string;
  value: string;
}

export const CATEGORY_TYPES = ['expense', 'income'] as const;
export type CategoryType = (typeof CATEGORY_TYPES)[number];

export interface Category {
  id: string;
  primary_name: string;
  secondary_name: string;
  type: CategoryType;
  icon_key: string;
  color_hex: string;
  sort_order: number;
  is_archived: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface CategoryBudget {
  id: string; // deterministic: lower(primary_category)
  primary_category: string;
  is_watchlisted: number; // 0 | 1
  monthly_budget: number | null;
  sort_order: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export const TRANSACTION_TYPES = ['withdrawal', 'deposit', 'split_parent'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export interface Transaction {
  id: string;
  date: string; // ISO 'YYYY-MM-DD'
  type: TransactionType;
  amount: number; // negative for 'withdrawal', positive for 'deposit'/refund
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  notes: string;
  parent_tx_id: string | null;
  refund_of_tx_id: string | null;
  exclude_from_stats: number; // 0 | 1
  created_at_ms: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export const ACCOUNT_GROUP_TYPES = [
  'cash_liquidity',
  'savings',
  'cash_on_hand',
  'real_estate',
  'vehicle',
  'venture',
  'pension',
  'loan',
  'credit_card',
] as const;
export type AccountGroupType = (typeof ACCOUNT_GROUP_TYPES)[number];

export const LIABILITY_GROUP_TYPES: ReadonlySet<AccountGroupType> = new Set([
  'loan',
  'credit_card',
]);

export interface AccountMetadata {
  creditLimit?: number;
  apr?: number;
  purchasePrice?: number;
  annualDepreciationPct?: number;
  payoffDate?: string;
  activeFromYm?: string;
  retiredAfterYm?: string;
  [key: string]: unknown;
}

export interface Account {
  id: string;
  name: string;
  group_type: AccountGroupType;
  is_liability: number; // 0 | 1 (1 for 'loan' | 'credit_card')
  country_code: string;
  currency: string;
  metadata_json: string;
  sort_order: number;
  is_archived: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export const ASSET_CLASSES = [
  'etf',
  'stock',
  'crypto',
  'commodity',
  'bond',
  'fund',
] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];

export interface HoldingMetadata {
  legacyCurrentShares?: number;
  legacyLastUnitPrice?: number;
  legacyYtdStartPrice?: number;
  activeFromYm?: string;
  retiredAfterYm?: string;
  manualUnitPrice?: number;
  manualPriceUpdatedAt?: string;
  initialAvgCost?: number;
  [key: string]: unknown;
}

export interface Holding {
  id: string;
  symbol: string;
  quote_ticker: string;
  exchange_label: string;
  name: string;
  asset_class: AssetClass;
  portfolio_group: string;
  currency: string;
  metadata_json: string;
  sort_order: number;
  is_archived: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface MonthlySnapshot {
  id: string; // equals year_month, e.g. '2026-11'
  year_month: string; // 'YYYY-MM'
  override_income: number | null;
  override_expenses: number | null; // positive magnitude if overridden
  notes: string;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface AccountSnapshot {
  id: string; // deterministic '<year_month>:<account_id>'
  year_month: string;
  account_id: string;
  balance: number; // positive magnitude owed when account.is_liability = 1
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface HoldingSnapshot {
  id: string; // deterministic '<year_month>:<holding_id>'
  year_month: string;
  holding_id: string;
  shares: number;
  unit_price: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export const HOLDING_TRADE_TYPES = ['buy', 'sell', 'split'] as const;
export type HoldingTradeType = (typeof HOLDING_TRADE_TYPES)[number];

export interface HoldingTrade {
  id: string;
  holding_id: string;
  date: string; // ISO 'YYYY-MM-DD'
  type: HoldingTradeType;
  shares: number;
  unit_price: number;
  fees: number;
  notes: string;
  created_at_ms: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface FinancialSetting {
  key: string;
  value: string;
  updated_at_ms: number;
}

export type SyncableTableName =
  | 'categories'
  | 'category_budgets'
  | 'accounts'
  | 'holdings'
  | 'holding_trades'
  | 'monthly_snapshots'
  | 'account_snapshots'
  | 'holding_snapshots'
  | 'transactions'
  | 'financial_settings';

export type ConflictResolutionChoice = 'local' | 'remote' | 'both';

export interface RowConflict {
  table: SyncableTableName;
  rowId: string;
  localRow: Record<string, unknown>;
  remoteRow: Record<string, unknown>;
  localUpdatedAtMs: number;
  remoteUpdatedAtMs: number;
  resolution?: ConflictResolutionChoice;
}

export const DEFAULT_FINANCIAL_SETTINGS = {
  currency_symbol: '€',
  fire_monthly_target_allowance: '1400',
  fire_desired_wr: '0.03',
  runway_burn_window_months: '18',
} as const;
