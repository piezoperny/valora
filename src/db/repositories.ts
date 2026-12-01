import type {
  Account,
  AccountGroupType,
  AccountSnapshot,
  Category,
  CategoryType,
  EtfHolding,
  EtfSnapshot,
  FinancialSetting,
  MonthlySnapshot,
  SyncMetaKey,
  Transaction,
  TransactionType,
} from '../types/models';
import type { SqliteEngine } from './sqliteEngine';

function markLocalDirty(engine: SqliteEngine): void {
  engine.execute(
    `INSERT INTO _sync_meta (key, value) VALUES ('local_dirty', '1')
     ON CONFLICT(key) DO UPDATE SET value = '1'`,
  );
}

// ---------------------------------------------------------------------------
// SyncMetaRepo
// ---------------------------------------------------------------------------

export class SyncMetaRepo {
  constructor(private readonly engine: SqliteEngine) {}

  get(key: SyncMetaKey | string): string | null {
    const row = this.engine.queryOne<{ value: string }>(
      `SELECT value FROM _sync_meta WHERE key = ?`,
      [key],
    );
    return row ? row.value : null;
  }

  set(key: SyncMetaKey | string, value: string): void {
    this.engine.execute(
      `INSERT INTO _sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value],
    );
  }

  getAll(): Record<string, string> {
    const rows = this.engine.query<{ key: string; value: string }>(
      `SELECT key, value FROM _sync_meta`,
    );
    const out: Record<string, string> = {};
    for (const r of rows) {
      out[r.key] = r.value;
    }
    return out;
  }

  isLocalDirty(): boolean {
    return this.get('local_dirty') === '1';
  }

  setLocalDirty(dirty: boolean): void {
    this.set('local_dirty', dirty ? '1' : '0');
  }
}

// ---------------------------------------------------------------------------
// CategoriesRepo
// ---------------------------------------------------------------------------

export interface CreateCategoryInput {
  id?: string;
  primary_name: string;
  secondary_name: string;
  type: CategoryType;
  icon_key?: string;
  color_hex?: string;
  sort_order?: number;
  is_archived?: number;
}

export interface UpdateCategoryInput {
  primary_name?: string;
  secondary_name?: string;
  type?: CategoryType;
  icon_key?: string;
  color_hex?: string;
  sort_order?: number;
  is_archived?: number;
}

export class CategoriesRepo {
  constructor(private readonly engine: SqliteEngine) {}

  list(opts: { includeArchived?: boolean; includeDeleted?: boolean } = {}): Category[] {
    const conditions: string[] = [];
    if (!opts.includeDeleted) conditions.push('deleted_at_ms IS NULL');
    if (!opts.includeArchived) conditions.push('is_archived = 0');
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.engine.query<Category & Record<string, never>>(
      `SELECT * FROM categories ${where} ORDER BY sort_order ASC, primary_name ASC, secondary_name ASC`,
    );
  }

  getById(id: string): Category | null {
    return this.engine.queryOne<Category & Record<string, never>>(
      `SELECT * FROM categories WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    );
  }

  create(input: CreateCategoryInput): Category {
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO categories
          (id, primary_name, secondary_name, type, icon_key, color_hex, sort_order, is_archived, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.primary_name,
          input.secondary_name,
          input.type,
          input.icon_key ?? 'category',
          input.color_hex ?? '#9AA5B1',
          input.sort_order ?? 0,
          input.is_archived ?? 0,
          now,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id)!;
  }

  update(id: string, patch: UpdateCategoryInput): Category | null {
    const existing = this.getById(id);
    if (!existing) return null;
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE categories
         SET primary_name = ?, secondary_name = ?, type = ?, icon_key = ?, color_hex = ?,
             sort_order = ?, is_archived = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.primary_name ?? existing.primary_name,
          patch.secondary_name ?? existing.secondary_name,
          patch.type ?? existing.type,
          patch.icon_key ?? existing.icon_key,
          patch.color_hex ?? existing.color_hex,
          patch.sort_order ?? existing.sort_order,
          patch.is_archived ?? existing.is_archived,
          now,
          id,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id);
  }

  softDelete(id: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE categories SET deleted_at_ms = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
        [now, now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }
}

// ---------------------------------------------------------------------------
// TransactionsRepo
// ---------------------------------------------------------------------------

export interface CreateTransactionInput {
  id?: string;
  date: string;
  type: TransactionType;
  amount: number;
  category_id?: string | null;
  primary_category: string;
  secondary_category?: string;
  notes?: string;
  created_at_ms?: number;
}

export interface UpdateTransactionInput {
  date?: string;
  type?: TransactionType;
  amount?: number;
  category_id?: string | null;
  primary_category?: string;
  secondary_category?: string;
  notes?: string;
}

export interface TransactionFilter {
  yearMonth?: string; // 'YYYY-MM'
  year?: string; // 'YYYY'
  primaryCategory?: string;
  type?: TransactionType;
  search?: string;
  limit?: number;
  offset?: number;
  includeDeleted?: boolean;
}

export class TransactionsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  list(filter: TransactionFilter = {}): Transaction[] {
    const conditions: string[] = [];
    const bind: (string | number | null)[] = [];

    if (!filter.includeDeleted) {
      conditions.push('deleted_at_ms IS NULL');
    }
    if (filter.yearMonth) {
      conditions.push('date LIKE ?');
      bind.push(`${filter.yearMonth}-%`);
    } else if (filter.year) {
      conditions.push('date LIKE ?');
      bind.push(`${filter.year}-%`);
    }
    if (filter.primaryCategory) {
      conditions.push('LOWER(primary_category) = LOWER(?)');
      bind.push(filter.primaryCategory);
    }
    if (filter.type) {
      conditions.push('type = ?');
      bind.push(filter.type);
    }
    if (filter.search) {
      const q = `%${filter.search}%`;
      conditions.push(
        '(notes LIKE ? OR primary_category LIKE ? OR secondary_category LIKE ?)',
      );
      bind.push(q, q, q);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    let sql = `SELECT * FROM transactions ${where} ORDER BY date DESC, created_at_ms DESC`;
    if (typeof filter.limit === 'number') {
      sql += ` LIMIT ?`;
      bind.push(filter.limit);
      if (typeof filter.offset === 'number') {
        sql += ` OFFSET ?`;
        bind.push(filter.offset);
      }
    }

    return this.engine.query<Transaction & Record<string, never>>(sql, bind);
  }

  getById(id: string): Transaction | null {
    return this.engine.queryOne<Transaction & Record<string, never>>(
      `SELECT * FROM transactions WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    );
  }

  create(input: CreateTransactionInput): Transaction {
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    const createdAt = input.created_at_ms ?? now;
    const normalizedAmount =
      input.type === 'withdrawal' ? -Math.abs(input.amount) : Math.abs(input.amount);

    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO transactions
          (id, date, type, amount, category_id, primary_category, secondary_category, notes, created_at_ms, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.date,
          input.type,
          normalizedAmount,
          input.category_id ?? null,
          input.primary_category,
          input.secondary_category ?? '',
          input.notes ?? '',
          createdAt,
          now,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id)!;
  }

  update(id: string, patch: UpdateTransactionInput): Transaction | null {
    const existing = this.getById(id);
    if (!existing) return null;
    const now = Date.now();
    const nextType = patch.type ?? existing.type;
    const rawAmount = patch.amount ?? existing.amount;
    const normalizedAmount =
      nextType === 'withdrawal' ? -Math.abs(rawAmount) : Math.abs(rawAmount);

    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE transactions
         SET date = ?, type = ?, amount = ?, category_id = ?, primary_category = ?,
             secondary_category = ?, notes = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.date ?? existing.date,
          nextType,
          normalizedAmount,
          patch.category_id !== undefined ? patch.category_id : existing.category_id,
          patch.primary_category ?? existing.primary_category,
          patch.secondary_category ?? existing.secondary_category,
          patch.notes ?? existing.notes,
          now,
          id,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id);
  }

  softDelete(id: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE transactions SET deleted_at_ms = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
        [now, now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }
}

// ---------------------------------------------------------------------------
// AccountsRepo
// ---------------------------------------------------------------------------

export interface CreateAccountInput {
  id?: string;
  name: string;
  group_type?: AccountGroupType;
  country_code?: string;
  currency?: string;
  sort_order?: number;
  is_archived?: number;
}

export interface UpdateAccountInput {
  name?: string;
  group_type?: AccountGroupType;
  country_code?: string;
  currency?: string;
  sort_order?: number;
  is_archived?: number;
}

export class AccountsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  list(opts: { includeArchived?: boolean; includeDeleted?: boolean } = {}): Account[] {
    const conditions: string[] = [];
    if (!opts.includeDeleted) conditions.push('deleted_at_ms IS NULL');
    if (!opts.includeArchived) conditions.push('is_archived = 0');
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.engine.query<Account & Record<string, never>>(
      `SELECT * FROM accounts ${where} ORDER BY sort_order ASC, name ASC`,
    );
  }

  getById(id: string): Account | null {
    return this.engine.queryOne<Account & Record<string, never>>(
      `SELECT * FROM accounts WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    );
  }

  create(input: CreateAccountInput): Account {
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO accounts
          (id, name, group_type, country_code, currency, sort_order, is_archived, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.name,
          input.group_type ?? 'cash_liquidity',
          input.country_code ?? '',
          input.currency ?? 'EUR',
          input.sort_order ?? 0,
          input.is_archived ?? 0,
          now,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id)!;
  }

  update(id: string, patch: UpdateAccountInput): Account | null {
    const existing = this.getById(id);
    if (!existing) return null;
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE accounts
         SET name = ?, group_type = ?, country_code = ?, currency = ?,
             sort_order = ?, is_archived = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.name ?? existing.name,
          patch.group_type ?? existing.group_type,
          patch.country_code ?? existing.country_code,
          patch.currency ?? existing.currency,
          patch.sort_order ?? existing.sort_order,
          patch.is_archived ?? existing.is_archived,
          now,
          id,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id);
  }

  softDelete(id: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE accounts SET deleted_at_ms = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
        [now, now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }
}

// ---------------------------------------------------------------------------
// HoldingsRepo (ETF Holdings)
// ---------------------------------------------------------------------------

export interface CreateHoldingInput {
  id?: string;
  symbol: string;
  quote_ticker: string;
  exchange_label?: string;
  name?: string;
  current_shares?: number;
  last_unit_price?: number;
  last_price_updated_at?: string;
  ytd_start_price?: number;
  sort_order?: number;
  is_archived?: number;
}

export interface UpdateHoldingInput {
  symbol?: string;
  quote_ticker?: string;
  exchange_label?: string;
  name?: string;
  current_shares?: number;
  last_unit_price?: number;
  last_price_updated_at?: string;
  ytd_start_price?: number;
  sort_order?: number;
  is_archived?: number;
}

export class HoldingsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  list(opts: { includeArchived?: boolean; includeDeleted?: boolean } = {}): EtfHolding[] {
    const conditions: string[] = [];
    if (!opts.includeDeleted) conditions.push('deleted_at_ms IS NULL');
    if (!opts.includeArchived) conditions.push('is_archived = 0');
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.engine.query<EtfHolding & Record<string, never>>(
      `SELECT * FROM etf_holdings ${where} ORDER BY sort_order ASC, symbol ASC`,
    );
  }

  getById(id: string): EtfHolding | null {
    return this.engine.queryOne<EtfHolding & Record<string, never>>(
      `SELECT * FROM etf_holdings WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    );
  }

  create(input: CreateHoldingInput): EtfHolding {
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO etf_holdings
          (id, symbol, quote_ticker, exchange_label, name, current_shares, last_unit_price,
           last_price_updated_at, ytd_start_price, sort_order, is_archived, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.symbol,
          input.quote_ticker,
          input.exchange_label ?? '',
          input.name ?? '',
          input.current_shares ?? 0,
          input.last_unit_price ?? 0,
          input.last_price_updated_at ?? '',
          input.ytd_start_price ?? 0,
          input.sort_order ?? 0,
          input.is_archived ?? 0,
          now,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id)!;
  }

  update(id: string, patch: UpdateHoldingInput): EtfHolding | null {
    const existing = this.getById(id);
    if (!existing) return null;
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE etf_holdings
         SET symbol = ?, quote_ticker = ?, exchange_label = ?, name = ?,
             current_shares = ?, last_unit_price = ?, last_price_updated_at = ?,
             ytd_start_price = ?, sort_order = ?, is_archived = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.symbol ?? existing.symbol,
          patch.quote_ticker ?? existing.quote_ticker,
          patch.exchange_label ?? existing.exchange_label,
          patch.name ?? existing.name,
          patch.current_shares ?? existing.current_shares,
          patch.last_unit_price ?? existing.last_unit_price,
          patch.last_price_updated_at ?? existing.last_price_updated_at,
          patch.ytd_start_price ?? existing.ytd_start_price,
          patch.sort_order ?? existing.sort_order,
          patch.is_archived ?? existing.is_archived,
          now,
          id,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id);
  }

  softDelete(id: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE etf_holdings SET deleted_at_ms = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
        [now, now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }
}

// ---------------------------------------------------------------------------
// SnapshotsRepo (Monthly, Account & ETF Snapshots with Auto-Recompute)
// ---------------------------------------------------------------------------

export interface UpsertMonthlySnapshotInput {
  year_month: string;
  override_income?: number | null;
  override_expenses?: number | null;
  notes?: string;
}

export class SnapshotsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  listMonthly(opts: { includeDeleted?: boolean } = {}): MonthlySnapshot[] {
    const where = opts.includeDeleted ? '' : 'WHERE deleted_at_ms IS NULL';
    return this.engine.query<MonthlySnapshot & Record<string, never>>(
      `SELECT * FROM monthly_snapshots ${where} ORDER BY year_month ASC`,
    );
  }

  getMonthly(yearMonth: string): MonthlySnapshot | null {
    return this.engine.queryOne<MonthlySnapshot & Record<string, never>>(
      `SELECT * FROM monthly_snapshots WHERE year_month = ? AND deleted_at_ms IS NULL`,
      [yearMonth],
    );
  }

  listAccountSnapshots(yearMonth?: string): AccountSnapshot[] {
    if (yearMonth) {
      return this.engine.query<AccountSnapshot & Record<string, never>>(
        `SELECT * FROM account_snapshots WHERE year_month = ? AND deleted_at_ms IS NULL`,
        [yearMonth],
      );
    }
    return this.engine.query<AccountSnapshot & Record<string, never>>(
      `SELECT * FROM account_snapshots WHERE deleted_at_ms IS NULL ORDER BY year_month ASC`,
    );
  }

  listEtfSnapshots(yearMonth?: string): EtfSnapshot[] {
    if (yearMonth) {
      return this.engine.query<EtfSnapshot & Record<string, never>>(
        `SELECT * FROM etf_snapshots WHERE year_month = ? AND deleted_at_ms IS NULL`,
        [yearMonth],
      );
    }
    return this.engine.query<EtfSnapshot & Record<string, never>>(
      `SELECT * FROM etf_snapshots WHERE deleted_at_ms IS NULL ORDER BY year_month ASC`,
    );
  }

  private ensureMonthlyParent(yearMonth: string, now: number): void {
    this.engine.execute(
      `INSERT INTO monthly_snapshots
        (id, year_month, total_liquidity, total_stocks, total_net_worth, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
       VALUES (?, ?, 0.0, 0.0, 0.0, NULL, NULL, '', ?, NULL)
       ON CONFLICT(year_month) DO UPDATE SET
         deleted_at_ms = NULL,
         updated_at_ms = CASE WHEN monthly_snapshots.deleted_at_ms IS NOT NULL THEN excluded.updated_at_ms ELSE monthly_snapshots.updated_at_ms END`,
      [yearMonth, yearMonth, now],
    );
  }

  recomputeMonthlyTotals(yearMonth: string): MonthlySnapshot | null {
    const now = Date.now();
    const liqRow = this.engine.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(balance), 0.0) AS total
       FROM account_snapshots
       WHERE year_month = ? AND deleted_at_ms IS NULL`,
      [yearMonth],
    );
    const stkRow = this.engine.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(total_value), 0.0) AS total
       FROM etf_snapshots
       WHERE year_month = ? AND deleted_at_ms IS NULL`,
      [yearMonth],
    );
    const totalLiquidity = Number(liqRow?.total ?? 0);
    const totalStocks = Number(stkRow?.total ?? 0);
    const totalNetWorth = totalLiquidity + totalStocks;

    this.engine.execute(
      `UPDATE monthly_snapshots
       SET total_liquidity = ?, total_stocks = ?, total_net_worth = ?, updated_at_ms = ?
       WHERE year_month = ? AND deleted_at_ms IS NULL`,
      [totalLiquidity, totalStocks, totalNetWorth, now, yearMonth],
    );
    return this.getMonthly(yearMonth);
  }

  upsertMonthly(input: UpsertMonthlySnapshotInput): MonthlySnapshot {
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO monthly_snapshots
          (id, year_month, total_liquidity, total_stocks, total_net_worth, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, 0.0, 0.0, 0.0, ?, ?, ?, ?, NULL)
         ON CONFLICT(year_month) DO UPDATE SET
           override_income = COALESCE(excluded.override_income, monthly_snapshots.override_income),
           override_expenses = COALESCE(excluded.override_expenses, monthly_snapshots.override_expenses),
           notes = COALESCE(excluded.notes, monthly_snapshots.notes),
           deleted_at_ms = NULL,
           updated_at_ms = excluded.updated_at_ms`,
        [
          input.year_month,
          input.year_month,
          input.override_income ?? null,
          input.override_expenses ?? null,
          input.notes ?? '',
          now,
        ],
      );
      this.recomputeMonthlyTotals(input.year_month);
      markLocalDirty(this.engine);
    });
    return this.getMonthly(input.year_month)!;
  }

  upsertAccountSnapshot(
    yearMonth: string,
    accountId: string,
    balance: number,
  ): AccountSnapshot {
    const now = Date.now();
    const id = `${yearMonth}:${accountId}`;
    this.engine.transaction(() => {
      this.ensureMonthlyParent(yearMonth, now);
      this.engine.execute(
        `INSERT INTO account_snapshots
          (id, year_month, account_id, balance, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(year_month, account_id) DO UPDATE SET
           balance = excluded.balance,
           updated_at_ms = excluded.updated_at_ms,
           deleted_at_ms = NULL`,
        [id, yearMonth, accountId, balance, now],
      );
      this.recomputeMonthlyTotals(yearMonth);
      markLocalDirty(this.engine);
    });
    return this.engine.queryOne<AccountSnapshot & Record<string, never>>(
      `SELECT * FROM account_snapshots WHERE id = ?`,
      [id],
    )!;
  }

  softDeleteAccountSnapshot(yearMonth: string, accountId: string): boolean {
    const now = Date.now();
    const id = `${yearMonth}:${accountId}`;
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE account_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [now, now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        this.recomputeMonthlyTotals(yearMonth);
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }

  upsertEtfSnapshot(
    yearMonth: string,
    holdingId: string,
    shares: number,
    unitPrice: number,
    totalValue?: number,
  ): EtfSnapshot {
    const now = Date.now();
    const id = `${yearMonth}:${holdingId}`;
    const computedTotal = totalValue !== undefined ? totalValue : shares * unitPrice;
    this.engine.transaction(() => {
      this.ensureMonthlyParent(yearMonth, now);
      this.engine.execute(
        `INSERT INTO etf_snapshots
          (id, year_month, holding_id, shares, unit_price, total_value, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(year_month, holding_id) DO UPDATE SET
           shares = excluded.shares,
           unit_price = excluded.unit_price,
           total_value = excluded.total_value,
           updated_at_ms = excluded.updated_at_ms,
           deleted_at_ms = NULL`,
        [id, yearMonth, holdingId, shares, unitPrice, computedTotal, now],
      );
      this.recomputeMonthlyTotals(yearMonth);
      markLocalDirty(this.engine);
    });
    return this.engine.queryOne<EtfSnapshot & Record<string, never>>(
      `SELECT * FROM etf_snapshots WHERE id = ?`,
      [id],
    )!;
  }

  softDeleteEtfSnapshot(yearMonth: string, holdingId: string): boolean {
    const now = Date.now();
    const id = `${yearMonth}:${holdingId}`;
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE etf_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [now, now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        this.recomputeMonthlyTotals(yearMonth);
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }

  softDeleteMonthly(yearMonth: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE monthly_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE year_month = ? AND deleted_at_ms IS NULL`,
        [now, now, yearMonth],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }
}

// ---------------------------------------------------------------------------
// SettingsRepo
// ---------------------------------------------------------------------------

export class SettingsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  get(key: string): string | null {
    const row = this.engine.queryOne<{ value: string }>(
      `SELECT value FROM financial_settings WHERE key = ?`,
      [key],
    );
    return row ? row.value : null;
  }

  getAll(): Record<string, string> {
    const rows = this.engine.query<FinancialSetting & Record<string, never>>(
      `SELECT key, value, updated_at_ms FROM financial_settings`,
    );
    const out: Record<string, string> = {};
    for (const r of rows) {
      out[r.key] = r.value;
    }
    return out;
  }

  set(key: string, value: string): FinancialSetting {
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO financial_settings (key, value, updated_at_ms)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at_ms = excluded.updated_at_ms`,
        [key, value, now],
      );
      markLocalDirty(this.engine);
    });
    return { key, value, updated_at_ms: now };
  }
}

// ---------------------------------------------------------------------------
// Bundle helper
// ---------------------------------------------------------------------------

export interface Repositories {
  syncMeta: SyncMetaRepo;
  categories: CategoriesRepo;
  transactions: TransactionsRepo;
  accounts: AccountsRepo;
  holdings: HoldingsRepo;
  snapshots: SnapshotsRepo;
  settings: SettingsRepo;
}

export function createRepositories(engine: SqliteEngine): Repositories {
  return {
    syncMeta: new SyncMetaRepo(engine),
    categories: new CategoriesRepo(engine),
    transactions: new TransactionsRepo(engine),
    accounts: new AccountsRepo(engine),
    holdings: new HoldingsRepo(engine),
    snapshots: new SnapshotsRepo(engine),
    settings: new SettingsRepo(engine),
  };
}
