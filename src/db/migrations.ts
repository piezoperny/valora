import type { Database } from '@sqlite.org/sqlite-wasm';

function getTableSet(db: Database, schemaName = 'main'): Set<string> {
  const safeSchema = schemaName.replace(/"/g, '""');
  const tables = new Set<string>();
  db.exec({
    sql: `SELECT name FROM "${safeSchema}".sqlite_master WHERE type = 'table'`,
    rowMode: 'array',
    callback: (row) => {
      tables.add(String(row[0]));
    },
  });
  return tables;
}

/**
 * Detects whether a database (or attached schema) is empty (0), v1 (1), or v2+ (2+).
 * Falls back to table inspection so v1 DBs without `user_version` set are still detected.
 */
export function detectSchemaVersion(db: Database, schemaName = 'main'): number {
  const safeSchema = schemaName.replace(/"/g, '""');
  const rawVersion = Number(db.selectValue(`PRAGMA "${safeSchema}".user_version;`) ?? 0);
  const tables = getTableSet(db, schemaName);

  if (tables.size === 0) {
    return 0;
  }

  if (tables.has('etf_holdings') || tables.has('etf_snapshots')) {
    return 1;
  }

  if (tables.has('holding_trades')) {
    if (rawVersion >= 4) {
      return rawVersion;
    }
    if (rawVersion === 3) {
      return 3;
    }
    const hasV4Index = db.selectValue(
      `SELECT 1 FROM "${safeSchema}".sqlite_master WHERE type = 'index' AND name = 'idx_categories_unique_active'`,
    );
    return hasV4Index ? 4 : 3;
  }

  if (tables.has('holdings') && tables.has('holding_snapshots') && tables.has('category_budgets')) {
    return 2;
  }

  if (tables.has('categories') && tables.has('transactions') && tables.has('accounts')) {
    return rawVersion >= 2 ? rawVersion : 1;
  }

  return rawVersion;
}

/**
 * Non-destructively migrates a v1 Valora SQLite database to Schema v2.
 * Preserves 100% of rows, timestamps, tombstones, and legacy ETF quote fields
 * (stored in `holdings.metadata_json` as `legacyCurrentShares`, `legacyLastUnitPrice`,
 * and `legacyYtdStartPrice`).
 */
export function migrateV1ToV2(db: Database, schemaName = 'main'): boolean {
  const version = detectSchemaVersion(db, schemaName);
  if (version === 0 || version >= 2) {
    return false;
  }

  const s = schemaName.replace(/"/g, '""');
  const tables = getTableSet(db, schemaName);

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Recreate categories without rigid CHECK constraint
    if (tables.has('categories')) {
      db.exec(`
        CREATE TABLE "${s}".categories_v2 (
            id TEXT PRIMARY KEY,
            primary_name TEXT NOT NULL,
            secondary_name TEXT NOT NULL,
            type TEXT NOT NULL DEFAULT 'expense',
            icon_key TEXT NOT NULL DEFAULT 'category',
            color_hex TEXT NOT NULL DEFAULT '#9AA5B1',
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_archived INTEGER NOT NULL DEFAULT 0,
            updated_at_ms INTEGER NOT NULL,
            deleted_at_ms INTEGER DEFAULT NULL,
            UNIQUE(primary_name, secondary_name)
        );
        INSERT INTO "${s}".categories_v2 (
            id, primary_name, secondary_name, type, icon_key, color_hex,
            sort_order, is_archived, updated_at_ms, deleted_at_ms
        )
        SELECT
            id, primary_name, secondary_name, type, icon_key, color_hex,
            sort_order, is_archived, updated_at_ms, deleted_at_ms
        FROM "${s}".categories;
        DROP TABLE "${s}".categories;
        ALTER TABLE "${s}".categories_v2 RENAME TO categories;
      `);
    }

    // 2. Create category_budgets
    db.exec(`
      CREATE TABLE IF NOT EXISTS "${s}".category_budgets (
          id TEXT PRIMARY KEY,
          primary_category TEXT NOT NULL UNIQUE,
          is_watchlisted INTEGER NOT NULL DEFAULT 0,
          monthly_budget REAL DEFAULT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          updated_at_ms INTEGER NOT NULL,
          deleted_at_ms INTEGER DEFAULT NULL
      );
    `);

    // 3. Recreate transactions without CHECK constraint, adding split/refund/exclude columns
    if (tables.has('transactions')) {
      db.exec(`
        CREATE TABLE "${s}".transactions_v2 (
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
        INSERT INTO "${s}".transactions_v2 (
            id, date, type, amount, category_id, primary_category, secondary_category, notes,
            parent_tx_id, refund_of_tx_id, exclude_from_stats,
            created_at_ms, updated_at_ms, deleted_at_ms
        )
        SELECT
            id, date, type, amount, category_id, primary_category, secondary_category, notes,
            NULL, NULL, 0,
            created_at_ms, updated_at_ms, deleted_at_ms
        FROM "${s}".transactions;
        DROP TABLE "${s}".transactions;
        ALTER TABLE "${s}".transactions_v2 RENAME TO transactions;
      `);
    }

    // 4. Recreate accounts without CHECK constraint, adding is_liability & metadata_json
    if (tables.has('accounts')) {
      db.exec(`
        CREATE TABLE "${s}".accounts_v2 (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL UNIQUE,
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
        INSERT INTO "${s}".accounts_v2 (
            id, name, group_type, is_liability, country_code, currency,
            metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms
        )
        SELECT
            id, name, group_type, 0, country_code, currency,
            '{}', sort_order, is_archived, updated_at_ms, deleted_at_ms
        FROM "${s}".accounts;
        DROP TABLE "${s}".accounts;
        ALTER TABLE "${s}".accounts_v2 RENAME TO accounts;
      `);
    }

    // 5. Migrate etf_holdings -> holdings (preserving legacy quote/shares in metadata_json)
    if (tables.has('etf_holdings')) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS "${s}".holdings (
            id TEXT PRIMARY KEY,
            symbol TEXT NOT NULL UNIQUE,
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
        INSERT INTO "${s}".holdings (
            id, symbol, quote_ticker, exchange_label, name,
            asset_class, portfolio_group, currency, metadata_json,
            sort_order, is_archived, updated_at_ms, deleted_at_ms
        )
        SELECT
            id, symbol, quote_ticker, exchange_label, name,
            'etf', 'Core Portfolio', 'EUR',
            json_object(
              'legacyCurrentShares', current_shares,
              'legacyLastUnitPrice', last_unit_price,
              'legacyYtdStartPrice', ytd_start_price
            ),
            sort_order, is_archived, updated_at_ms, deleted_at_ms
        FROM "${s}".etf_holdings;
        DROP TABLE "${s}".etf_holdings;
      `);
    }

    // 6. Recreate monthly_snapshots without derived columns
    if (tables.has('monthly_snapshots')) {
      db.exec(`
        CREATE TABLE "${s}".monthly_snapshots_v2 (
            id TEXT PRIMARY KEY,
            year_month TEXT NOT NULL UNIQUE,
            override_income REAL DEFAULT NULL,
            override_expenses REAL DEFAULT NULL,
            notes TEXT NOT NULL DEFAULT '',
            updated_at_ms INTEGER NOT NULL,
            deleted_at_ms INTEGER DEFAULT NULL
        );
        INSERT INTO "${s}".monthly_snapshots_v2 (
            id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms
        )
        SELECT
            id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms
        FROM "${s}".monthly_snapshots;
        DROP TABLE "${s}".monthly_snapshots;
        ALTER TABLE "${s}".monthly_snapshots_v2 RENAME TO monthly_snapshots;
      `);
    }

    // 7. Migrate etf_snapshots -> holding_snapshots (without derived total_value)
    if (tables.has('etf_snapshots')) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS "${s}".holding_snapshots (
            id TEXT PRIMARY KEY,
            year_month TEXT NOT NULL REFERENCES monthly_snapshots(year_month) ON DELETE CASCADE,
            holding_id TEXT NOT NULL REFERENCES holdings(id) ON DELETE CASCADE,
            shares REAL NOT NULL DEFAULT 0.0,
            unit_price REAL NOT NULL DEFAULT 0.0,
            updated_at_ms INTEGER NOT NULL,
            deleted_at_ms INTEGER DEFAULT NULL,
            UNIQUE(year_month, holding_id)
        );
        INSERT INTO "${s}".holding_snapshots (
            id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms
        )
        SELECT
            id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms
        FROM "${s}".etf_snapshots;
        DROP TABLE "${s}".etf_snapshots;
      `);
    }

    // 8. Create all v2 indexes
    db.exec(`
      CREATE INDEX IF NOT EXISTS "${s}".idx_tx_date ON transactions(date) WHERE deleted_at_ms IS NULL;
      CREATE INDEX IF NOT EXISTS "${s}".idx_tx_cat_date ON transactions(primary_category, date) WHERE deleted_at_ms IS NULL;
      CREATE INDEX IF NOT EXISTS "${s}".idx_tx_parent ON transactions(parent_tx_id) WHERE parent_tx_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS "${s}".idx_tx_refund ON transactions(refund_of_tx_id) WHERE refund_of_tx_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS "${s}".idx_acc_snap_ym ON account_snapshots(year_month) WHERE deleted_at_ms IS NULL;
      CREATE INDEX IF NOT EXISTS "${s}".idx_hold_snap_ym ON holding_snapshots(year_month) WHERE deleted_at_ms IS NULL;
    `);

    // 9. Bump schema version
    db.exec(`PRAGMA "${s}".user_version = 2;`);
    db.exec('COMMIT;');
    return true;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/**
 * Non-destructively migrates a v2 Valora SQLite database to Schema v3.
 * Adds `holding_trades` table and `idx_hold_trades_holding_date` index.
 */
export function migrateV2ToV3(db: Database, schemaName = 'main'): boolean {
  const version = detectSchemaVersion(db, schemaName);
  if (version < 2 || version >= 3) {
    return false;
  }

  const s = schemaName.replace(/"/g, '""');

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN TRANSACTION;');
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS "${s}".holding_trades (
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
      CREATE INDEX IF NOT EXISTS "${s}".idx_hold_trades_holding_date
          ON holding_trades(holding_id, date) WHERE deleted_at_ms IS NULL;
    `);

    db.exec(`PRAGMA "${s}".user_version = 3;`);
    db.exec('COMMIT;');
    return true;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/**
 * Non-destructively migrates a v3 Valora SQLite database to Schema v4.
 * Replaces table-level UNIQUE constraints on `categories`, `accounts`, and `holdings`
 * with partial unique indexes (`WHERE deleted_at_ms IS NULL`) so soft-deleted
 * names/symbols can be reused.
 */
export function migrateV3ToV4(db: Database, schemaName = 'main'): boolean {
  const version = detectSchemaVersion(db, schemaName);
  if (version < 3 || version >= 4) {
    return false;
  }

  const s = schemaName.replace(/"/g, '""');

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN TRANSACTION;');
  try {
    db.exec(`
      CREATE TABLE "${s}".categories_v4 (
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
      INSERT INTO "${s}".categories_v4 (
          id, primary_name, secondary_name, type, icon_key, color_hex,
          sort_order, is_archived, updated_at_ms, deleted_at_ms
      )
      SELECT
          id, primary_name, secondary_name, type, icon_key, color_hex,
          sort_order, is_archived, updated_at_ms, deleted_at_ms
      FROM "${s}".categories;
      DROP TABLE "${s}".categories;
      ALTER TABLE "${s}".categories_v4 RENAME TO categories;
      CREATE UNIQUE INDEX IF NOT EXISTS "${s}".idx_categories_unique_active
          ON categories(primary_name, secondary_name) WHERE deleted_at_ms IS NULL;

      CREATE TABLE "${s}".accounts_v4 (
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
      INSERT INTO "${s}".accounts_v4 (
          id, name, group_type, is_liability, country_code, currency,
          metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms
      )
      SELECT
          id, name, group_type, is_liability, country_code, currency,
          metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms
      FROM "${s}".accounts;
      DROP TABLE "${s}".accounts;
      ALTER TABLE "${s}".accounts_v4 RENAME TO accounts;
      CREATE UNIQUE INDEX IF NOT EXISTS "${s}".idx_accounts_unique_active
          ON accounts(name) WHERE deleted_at_ms IS NULL;

      CREATE TABLE "${s}".holdings_v4 (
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
      INSERT INTO "${s}".holdings_v4 (
          id, symbol, quote_ticker, exchange_label, name, asset_class, portfolio_group,
          currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms
      )
      SELECT
          id, symbol, quote_ticker, exchange_label, name, asset_class, portfolio_group,
          currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms
      FROM "${s}".holdings;
      DROP TABLE "${s}".holdings;
      ALTER TABLE "${s}".holdings_v4 RENAME TO holdings;
      CREATE UNIQUE INDEX IF NOT EXISTS "${s}".idx_holdings_unique_active
          ON holdings(symbol) WHERE deleted_at_ms IS NULL;
    `);

    db.exec(`PRAGMA "${s}".user_version = 4;`);
    db.exec('COMMIT;');
    return true;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/**
 * Legacy indexes that are strictly shadowed by UNIQUE/composite indexes or unused
 * by repository SQL queries. Dropped idempotently on existing databases so space
 * is reclaimed on the next VACUUM without affecting schema_version or Drive sync.
 */
export const REDUNDANT_LEGACY_INDEXES = [
  'idx_tx_date',
  'idx_tx_cat_date',
  'idx_tx_primary_secondary_date',
  'idx_tx_deleted_date_created',
  'idx_tx_updated',
  'idx_monthly_snap_ym',
  'idx_acc_snap_ym',
  'idx_acc_snap_acc_ym',
  'idx_hold_snap_ym',
  'idx_hold_snap_hold_ym',
] as const;

/**
 * Idempotently ensures all actively used performance indexes exist on an
 * existing Schema v4+ database and drops strictly redundant/unused legacy
 * indexes without altering any synced table columns or breaking
 * backward-compatible Google Drive row merging.
 */
export function ensurePerformanceIndexes(db: Database, schemaName = 'main'): void {
  const s = schemaName.replace(/"/g, '""');
  const tables = getTableSet(db, schemaName);

  const ddl: string[] = REDUNDANT_LEGACY_INDEXES.map(
    (idx) => `DROP INDEX IF EXISTS "${s}"."${idx}";`,
  );

  if (tables.has('transactions')) {
    ddl.push(
      `CREATE INDEX IF NOT EXISTS "${s}".idx_tx_parent ON transactions(parent_tx_id) WHERE parent_tx_id IS NOT NULL;`,
      `CREATE INDEX IF NOT EXISTS "${s}".idx_tx_refund ON transactions(refund_of_tx_id) WHERE refund_of_tx_id IS NOT NULL;`,
      `CREATE INDEX IF NOT EXISTS "${s}".idx_tx_active_date_created ON transactions(date DESC, created_at_ms DESC) WHERE deleted_at_ms IS NULL;`,
      `CREATE INDEX IF NOT EXISTS "${s}".idx_tx_cat_id ON transactions(category_id) WHERE category_id IS NOT NULL;`,
      `CREATE INDEX IF NOT EXISTS "${s}".idx_tx_type_date ON transactions(type, date DESC) WHERE deleted_at_ms IS NULL;`,
    );
  }
  if (tables.has('holding_trades')) {
    ddl.push(
      `CREATE INDEX IF NOT EXISTS "${s}".idx_hold_trades_holding_date ON holding_trades(holding_id, date) WHERE deleted_at_ms IS NULL;`,
      `CREATE INDEX IF NOT EXISTS "${s}".idx_hold_trades_date_created ON holding_trades(date DESC, created_at_ms DESC) WHERE deleted_at_ms IS NULL;`,
    );
  }

  if (ddl.length > 0) {
    db.exec(ddl.join('\n'));
  }
}

