import { DEFAULT_FINANCIAL_SETTINGS, type CategoryType } from '../types/models';

export const SCHEMA_VERSION = 4;

export const V1_REQUIRED_TABLES = [
  '_sync_meta',
  'categories',
  'transactions',
  'accounts',
  'etf_holdings',
  'monthly_snapshots',
  'account_snapshots',
  'etf_snapshots',
  'financial_settings',
] as const;

export const V2_REQUIRED_TABLES = [
  '_sync_meta',
  'categories',
  'category_budgets',
  'transactions',
  'accounts',
  'holdings',
  'monthly_snapshots',
  'account_snapshots',
  'holding_snapshots',
  'financial_settings',
] as const;

export const REQUIRED_TABLES = [
  '_sync_meta',
  'categories',
  'category_budgets',
  'transactions',
  'accounts',
  'holdings',
  'holding_trades',
  'monthly_snapshots',
  'account_snapshots',
  'holding_snapshots',
  'financial_settings',
] as const;

export type RequiredTableName = (typeof REQUIRED_TABLES)[number];

/**
 * Canonical SQLite DDL for Valora (`valora.db`, schema_version = 4).
 * Matches `valora_v4_hydrogen_plan.md` §1.1.
 */
export const SCHEMA_DDL = `
PRAGMA foreign_keys = ON;

-- 1. Sync & Database Metadata (local state; not row-merged)
CREATE TABLE IF NOT EXISTS _sync_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- 2. Two-Level Categories
CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    primary_name TEXT NOT NULL,
    secondary_name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'expense',
    icon_key TEXT NOT NULL DEFAULT 'category',
    color_hex TEXT NOT NULL DEFAULT '#9AA5B1',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_unique_active
    ON categories(primary_name, secondary_name) WHERE deleted_at_ms IS NULL;

-- 3. Category Watchlist & Monthly Budgets
CREATE TABLE IF NOT EXISTS category_budgets (
    id TEXT PRIMARY KEY,
    primary_category TEXT NOT NULL UNIQUE,
    is_watchlisted INTEGER NOT NULL DEFAULT 0,
    monthly_budget REAL DEFAULT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);

-- 4. Cashflow Transactions (strictly decoupled from accounts)
CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
    primary_category TEXT NOT NULL,
    secondary_category TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    parent_tx_id TEXT DEFAULT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    refund_of_tx_id TEXT DEFAULT NULL REFERENCES transactions(id) ON DELETE SET NULL,
    exclude_from_stats INTEGER NOT NULL DEFAULT 0,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_cat_date ON transactions(primary_category, date) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_parent ON transactions(parent_tx_id) WHERE parent_tx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tx_refund ON transactions(refund_of_tx_id) WHERE refund_of_tx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tx_active_date_created ON transactions(date DESC, created_at_ms DESC) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_deleted_date_created ON transactions(deleted_at_ms, date DESC, created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_tx_cat_id ON transactions(category_id) WHERE category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tx_primary_secondary_date ON transactions(primary_category, secondary_category, date DESC) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_type_date ON transactions(type, date DESC) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_updated ON transactions(updated_at_ms);

-- 5. Balance-Tracked Wealth & Liability Items
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    group_type TEXT NOT NULL DEFAULT 'cash_liquidity',
    is_liability INTEGER NOT NULL DEFAULT 0,
    country_code TEXT NOT NULL DEFAULT '',
    currency TEXT NOT NULL DEFAULT 'EUR',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_unique_active
    ON accounts(name) WHERE deleted_at_ms IS NULL;

-- 6. Unit-Tracked Investment Holdings (ETFs, Stocks, Crypto, Commodities, Funds)
CREATE TABLE IF NOT EXISTS holdings (
    id TEXT PRIMARY KEY,
    symbol TEXT NOT NULL,
    quote_ticker TEXT NOT NULL DEFAULT '',
    exchange_label TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    asset_class TEXT NOT NULL DEFAULT 'etf',
    portfolio_group TEXT NOT NULL DEFAULT 'Core Portfolio',
    currency TEXT NOT NULL DEFAULT 'EUR',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_holdings_unique_active
    ON holdings(symbol) WHERE deleted_at_ms IS NULL;

-- 7. Monthly Snapshot Metadata & Cashflow Overrides (pure raw facts only)
CREATE TABLE IF NOT EXISTS monthly_snapshots (
    id TEXT PRIMARY KEY,
    year_month TEXT NOT NULL UNIQUE,
    override_income REAL DEFAULT NULL,
    override_expenses REAL DEFAULT NULL,
    notes TEXT NOT NULL DEFAULT '',
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_monthly_snap_ym ON monthly_snapshots(year_month) WHERE deleted_at_ms IS NULL;

-- 8. Per-Account Monthly Raw Balances
CREATE TABLE IF NOT EXISTS account_snapshots (
    id TEXT PRIMARY KEY,
    year_month TEXT NOT NULL REFERENCES monthly_snapshots(year_month) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    balance REAL NOT NULL DEFAULT 0.0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL,
    UNIQUE(year_month, account_id)
);
CREATE INDEX IF NOT EXISTS idx_acc_snap_ym ON account_snapshots(year_month) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_acc_snap_acc_ym ON account_snapshots(account_id, year_month) WHERE deleted_at_ms IS NULL;

-- 9. Per-Holding Monthly Raw Positions (shares & unit_price only)
CREATE TABLE IF NOT EXISTS holding_snapshots (
    id TEXT PRIMARY KEY,
    year_month TEXT NOT NULL REFERENCES monthly_snapshots(year_month) ON DELETE CASCADE,
    holding_id TEXT NOT NULL REFERENCES holdings(id) ON DELETE CASCADE,
    shares REAL NOT NULL DEFAULT 0.0,
    unit_price REAL NOT NULL DEFAULT 0.0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL,
    UNIQUE(year_month, holding_id)
);
CREATE INDEX IF NOT EXISTS idx_hold_snap_ym ON holding_snapshots(year_month) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_hold_snap_hold_ym ON holding_snapshots(holding_id, year_month) WHERE deleted_at_ms IS NULL;

-- 10. Synced User Financial Parameters
CREATE TABLE IF NOT EXISTS financial_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);

-- 11. Investment Buy/Sell Trade Ledger (detached from cashflow transactions)
CREATE TABLE IF NOT EXISTS holding_trades (
    id TEXT PRIMARY KEY,
    holding_id TEXT NOT NULL REFERENCES holdings(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'buy',
    shares REAL NOT NULL,
    unit_price REAL NOT NULL,
    fees REAL NOT NULL DEFAULT 0.0,
    notes TEXT NOT NULL DEFAULT '',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_hold_trades_holding_date
    ON holding_trades(holding_id, date) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_hold_trades_date_created
    ON holding_trades(date DESC, created_at_ms DESC) WHERE deleted_at_ms IS NULL;
`.trim();

/**
 * Pure synchronous RFC 4122 UUIDv5 (SHA-1) generator for deterministic seed IDs.
 * Namespace defaults to DNS namespace (`6ba7b810-9dad-11d1-80b4-00c04fd430c8`).
 */
const VALORA_NAMESPACE_UUID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

function parseUuidBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '');
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function sha1(data: Uint8Array): Uint8Array {
  const words: number[] = [];
  for (let i = 0; i < data.length; i++) {
    words[i >> 2] = (words[i >> 2] ?? 0) | (data[i] << (24 - (i % 4) * 8));
  }
  const bitLen = data.length * 8;
  words[bitLen >> 5] = (words[bitLen >> 5] ?? 0) | (0x80 << (24 - (bitLen % 32)));
  words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Int32Array(80);
  const rotl = (n: number, s: number) => (n << s) | (n >>> (32 - s));

  for (let i = 0; i < words.length; i += 16) {
    for (let j = 0; j < 16; j++) {
      w[j] = words[i + j] ?? 0;
    }
    for (let j = 16; j < 80; j++) {
      w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let j = 0; j < 80; j++) {
      let f = 0;
      let k = 0;
      if (j < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (j < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (j < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + f + e + k + w[j]) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }

  const out = new Uint8Array(20);
  const hs = [h0, h1, h2, h3, h4];
  for (let i = 0; i < 5; i++) {
    out[i * 4] = (hs[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (hs[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (hs[i] >>> 8) & 0xff;
    out[i * 4 + 3] = hs[i] & 0xff;
  }
  return out;
}

export function uuidv5(name: string, namespace: string = VALORA_NAMESPACE_UUID): string {
  const nsBytes = parseUuidBytes(namespace);
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(nsBytes.length + nameBytes.length);
  input.set(nsBytes, 0);
  input.set(nameBytes, nsBytes.length);
  const hash = sha1(input);

  hash[6] = (hash[6] & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8] & 0x3f) | 0x80; // variant RFC 4122

  const hex = Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface DefaultCategorySeed {
  id: string;
  primary_name: string;
  secondary_name: string;
  type: CategoryType;
  icon_key: string;
  color_hex: string;
  sort_order: number;
}

const RAW_DEFAULT_CATEGORIES: ReadonlyArray<{
  primary: string;
  secondary: string;
  type: CategoryType;
  icon: string;
  color: string;
}> = [
  // 1-3: bills
  { primary: 'bills', secondary: 'telephone', type: 'expense', icon: 'phone', color: '#E57373' },
  { primary: 'bills', secondary: 'rent/mortgage', type: 'expense', icon: 'home', color: '#E57373' },
  { primary: 'bills', secondary: 'utilities', type: 'expense', icon: 'zap', color: '#E57373' },
  // 4-6: education
  { primary: 'education', secondary: 'books', type: 'expense', icon: 'book-open', color: '#8C9EFF' },
  { primary: 'education', secondary: 'tuition', type: 'expense', icon: 'graduation-cap', color: '#8C9EFF' },
  { primary: 'education', secondary: 'courses', type: 'expense', icon: 'laptop', color: '#8C9EFF' },
  // 7: dining out
  { primary: 'dining out', secondary: 'dining out', type: 'expense', icon: 'utensils', color: '#FFB74D' },
  // 8: food
  { primary: 'food', secondary: 'groceries', type: 'expense', icon: 'shopping-cart', color: '#2D7A59' },
  // 9-11: gifts
  { primary: 'gifts', secondary: 'family', type: 'expense', icon: 'gift', color: '#F06292' },
  { primary: 'gifts', secondary: 'friends', type: 'expense', icon: 'gift', color: '#F06292' },
  { primary: 'gifts', secondary: 'special occasions', type: 'expense', icon: 'sparkles', color: '#F06292' },
  // 12-15: health
  { primary: 'health', secondary: 'medical exams', type: 'expense', icon: 'stethoscope', color: '#4DB6AC' },
  { primary: 'health', secondary: 'medical procedures', type: 'expense', icon: 'heart-pulse', color: '#4DB6AC' },
  { primary: 'health', secondary: 'drugs', type: 'expense', icon: 'pill', color: '#4DB6AC' },
  { primary: 'health', secondary: 'therapy', type: 'expense', icon: 'brain', color: '#4DB6AC' },
  // 16-20: homeneeds
  { primary: 'homeneeds', secondary: 'clothing', type: 'expense', icon: 'shirt', color: '#A1887F' },
  { primary: 'homeneeds', secondary: 'others', type: 'expense', icon: 'package', color: '#A1887F' },
  { primary: 'homeneeds', secondary: 'forniture', type: 'expense', icon: 'sofa', color: '#A1887F' },
  { primary: 'homeneeds', secondary: 'appliances', type: 'expense', icon: 'plug', color: '#A1887F' },
  { primary: 'homeneeds', secondary: 'cleaning supplies', type: 'expense', icon: 'spray-can', color: '#A1887F' },
  // 21-23: income
  { primary: 'income', secondary: 'refunds', type: 'income', icon: 'rotate-ccw', color: '#2D7A59' },
  { primary: 'income', secondary: 'salary', type: 'income', icon: 'wallet', color: '#2D7A59' },
  { primary: 'income', secondary: 'side projects', type: 'income', icon: 'briefcase', color: '#2D7A59' },
  // 24-26: insurance
  { primary: 'insurance', secondary: 'health insurance', type: 'expense', icon: 'shield-plus', color: '#7986CB' },
  { primary: 'insurance', secondary: 'auto insurance', type: 'expense', icon: 'shield-check', color: '#7986CB' },
  { primary: 'insurance', secondary: 'life insurance', type: 'expense', icon: 'shield', color: '#7986CB' },
  // 27-30: leisure
  { primary: 'leisure', secondary: 'entertainment', type: 'expense', icon: 'film', color: '#BA68C8' },
  { primary: 'leisure', secondary: 'subscriptions', type: 'expense', icon: 'repeat', color: '#BA68C8' },
  { primary: 'leisure', secondary: 'hobbies', type: 'expense', icon: 'palette', color: '#BA68C8' },
  { primary: 'leisure', secondary: 'going out', type: 'expense', icon: 'wine', color: '#BA68C8' },
  // 31: miscellaneous
  { primary: 'miscellaneous', secondary: 'unexpected expenses', type: 'expense', icon: 'circle-help', color: '#9AA5B1' },
  // 32-35: sport
  { primary: 'sport', secondary: 'cycling', type: 'expense', icon: 'bike', color: '#64B5F6' },
  { primary: 'sport', secondary: 'gym', type: 'expense', icon: 'dumbbell', color: '#64B5F6' },
  { primary: 'sport', secondary: 'hiking', type: 'expense', icon: 'mountain', color: '#64B5F6' },
  { primary: 'sport', secondary: 'running', type: 'expense', icon: 'footprints', color: '#64B5F6' },
  // 36-38: taxes
  { primary: 'taxes', secondary: 'income tax', type: 'expense', icon: 'landmark', color: '#90A4AE' },
  { primary: 'taxes', secondary: 'property tax', type: 'expense', icon: 'building', color: '#90A4AE' },
  { primary: 'taxes', secondary: 'other taxes', type: 'expense', icon: 'receipt', color: '#90A4AE' },
  // 39-41: transport
  { primary: 'transport', secondary: 'public transport', type: 'expense', icon: 'train', color: '#4FC3F7' },
  { primary: 'transport', secondary: 'fuel', type: 'expense', icon: 'fuel', color: '#4FC3F7' },
  { primary: 'transport', secondary: 'car/bike maintenance', type: 'expense', icon: 'wrench', color: '#4FC3F7' },
  // 42-44: vacation
  { primary: 'vacation', secondary: 'transport', type: 'expense', icon: 'plane', color: '#FFD54F' },
  { primary: 'vacation', secondary: 'accomodation', type: 'expense', icon: 'bed', color: '#FFD54F' },
  { primary: 'vacation', secondary: 'activities', type: 'expense', icon: 'compass', color: '#FFD54F' },
];

export const DEFAULT_CATEGORIES: ReadonlyArray<DefaultCategorySeed> = RAW_DEFAULT_CATEGORIES.map(
  (c, index) => ({
    id: uuidv5(`valora:category:${c.primary}:${c.secondary}`),
    primary_name: c.primary,
    secondary_name: c.secondary,
    type: c.type,
    icon_key: c.icon,
    color_hex: c.color,
    sort_order: index + 1,
  }),
);

export const DEFAULT_SETTINGS_ENTRIES: ReadonlyArray<{ key: string; value: string }> = Object.entries(
  DEFAULT_FINANCIAL_SETTINGS,
).map(([key, value]) => ({ key, value }));
