/**
 * Canonical TypeScript data models for Valora (`valora.db`, schema_version = 1).
 * Matches Section 2 of `valora_hydrogen_plan.md` 1:1.
 */

export type SyncMetaKey =
  | 'db_instance_id'
  | 'last_synced_drive_file_id'
  | 'last_synced_revision_id'
  | 'last_synced_at_ms'
  | 'local_dirty';

export interface SyncMetaEntry {
  key: SyncMetaKey | string;
  value: string;
}

export type CategoryType = 'expense' | 'income';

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

export type TransactionType = 'withdrawal' | 'deposit';

export interface Transaction {
  id: string;
  date: string; // ISO 'YYYY-MM-DD'
  type: TransactionType;
  amount: number; // negative for 'withdrawal', positive for 'deposit'
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  notes: string;
  created_at_ms: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export type AccountGroupType = 'cash_liquidity' | 'savings' | 'cash_on_hand';

export interface Account {
  id: string;
  name: string;
  group_type: AccountGroupType;
  country_code: string;
  currency: string;
  sort_order: number;
  is_archived: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface EtfHolding {
  id: string;
  symbol: string;
  quote_ticker: string;
  exchange_label: string;
  name: string;
  current_shares: number;
  last_unit_price: number;
  last_price_updated_at: string;
  ytd_start_price: number;
  sort_order: number;
  is_archived: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface MonthlySnapshot {
  id: string; // equals year_month, e.g. '2026-11'
  year_month: string; // 'YYYY-MM'
  total_liquidity: number;
  total_stocks: number;
  total_net_worth: number;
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
  balance: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export interface EtfSnapshot {
  id: string; // deterministic '<year_month>:<holding_id>'
  year_month: string;
  holding_id: string;
  shares: number;
  unit_price: number;
  total_value: number;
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
  | 'transactions'
  | 'accounts'
  | 'etf_holdings'
  | 'monthly_snapshots'
  | 'account_snapshots'
  | 'etf_snapshots'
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
