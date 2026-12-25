import {
  ACCOUNT_GROUP_TYPES,
  ASSET_CLASSES,
  CATEGORY_TYPES,
  HOLDING_TRADE_TYPES,
  LIABILITY_GROUP_TYPES,
  TRANSACTION_TYPES,
  type Account,
  type AccountGroupType,
  type AccountSnapshot,
  type AssetClass,
  type Category,
  type CategoryBudget,
  type CategoryType,
  type FinancialSetting,
  type Holding,
  type HoldingSnapshot,
  type HoldingTrade,
  type HoldingTradeType,
  type MonthlySnapshot,
  type SyncMetaKey,
  type Transaction,
  type TransactionType,
} from '../types/models';
import type { SqliteEngine } from './sqliteEngine';

function markLocalDirty(engine: SqliteEngine): void {
  engine.execute(
    `INSERT INTO _sync_meta (key, value) VALUES ('local_dirty', '1')
     ON CONFLICT(key) DO UPDATE SET value = '1'`,
  );
}

function assertCategoryType(type: string): CategoryType {
  if (!(CATEGORY_TYPES as readonly string[]).includes(type)) {
    throw new Error(`Invalid CategoryType "${type}". Expected one of: ${CATEGORY_TYPES.join(', ')}`);
  }
  return type as CategoryType;
}

function assertTransactionType(type: string): TransactionType {
  if (!(TRANSACTION_TYPES as readonly string[]).includes(type)) {
    throw new Error(
      `Invalid TransactionType "${type}". Expected one of: ${TRANSACTION_TYPES.join(', ')}`,
    );
  }
  return type as TransactionType;
}

function assertAccountGroupType(groupType: string): AccountGroupType {
  if (!(ACCOUNT_GROUP_TYPES as readonly string[]).includes(groupType)) {
    throw new Error(
      `Invalid AccountGroupType "${groupType}". Expected one of: ${ACCOUNT_GROUP_TYPES.join(', ')}`,
    );
  }
  return groupType as AccountGroupType;
}

function assertAssetClass(assetClass: string): AssetClass {
  if (!(ASSET_CLASSES as readonly string[]).includes(assetClass)) {
    throw new Error(
      `Invalid AssetClass "${assetClass}". Expected one of: ${ASSET_CLASSES.join(', ')}`,
    );
  }
  return assetClass as AssetClass;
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
    const type = assertCategoryType(input.type);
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
          type,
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
    const type = patch.type !== undefined ? assertCategoryType(patch.type) : existing.type;
    const nextPrimary = patch.primary_name ?? existing.primary_name;
    const nextSecondary = patch.secondary_name ?? existing.secondary_name;
    const namesChanged =
      nextPrimary !== existing.primary_name || nextSecondary !== existing.secondary_name;
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE categories
         SET primary_name = ?, secondary_name = ?, type = ?, icon_key = ?, color_hex = ?,
             sort_order = ?, is_archived = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          nextPrimary,
          nextSecondary,
          type,
          patch.icon_key ?? existing.icon_key,
          patch.color_hex ?? existing.color_hex,
          patch.sort_order ?? existing.sort_order,
          patch.is_archived ?? existing.is_archived,
          now,
          id,
        ],
      );
      if (namesChanged) {
        this.engine.execute(
          `UPDATE transactions
           SET primary_category = ?, secondary_category = ?, updated_at_ms = ?
           WHERE category_id = ?`,
          [nextPrimary, nextSecondary, now, id],
        );
      }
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
// CategoryBudgetsRepo
// ---------------------------------------------------------------------------

export interface UpsertCategoryBudgetInput {
  primary_category: string;
  is_watchlisted?: number;
  monthly_budget?: number | null;
  sort_order?: number;
}

export class CategoryBudgetsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  list(opts: { includeDeleted?: boolean; watchlistedOnly?: boolean } = {}): CategoryBudget[] {
    const conditions: string[] = [];
    if (!opts.includeDeleted) conditions.push('deleted_at_ms IS NULL');
    if (opts.watchlistedOnly) conditions.push('is_watchlisted = 1');
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.engine.query<CategoryBudget & Record<string, never>>(
      `SELECT * FROM category_budgets ${where} ORDER BY sort_order ASC, primary_category ASC`,
    );
  }

  getById(id: string): CategoryBudget | null {
    return this.engine.queryOne<CategoryBudget & Record<string, never>>(
      `SELECT * FROM category_budgets WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    );
  }

  getByPrimaryCategory(primaryCategory: string): CategoryBudget | null {
    const trimmed = primaryCategory.trim();
    const id = trimmed.toLowerCase();
    return this.engine.queryOne<CategoryBudget & Record<string, never>>(
      `SELECT * FROM category_budgets
       WHERE (id = ? OR primary_category = ? OR LOWER(primary_category) = LOWER(?))
         AND deleted_at_ms IS NULL
       LIMIT 1`,
      [id, trimmed, trimmed],
    );
  }

  upsert(input: UpsertCategoryBudgetInput): CategoryBudget {
    const primary = input.primary_category.trim();
    const defaultId = primary.toLowerCase();
    const now = Date.now();
    let targetId = defaultId;
    this.engine.transaction(() => {
      const existing = this.engine.queryOne<{ id: string; sort_order: number }>(
        `SELECT id, sort_order FROM category_budgets
         WHERE id = ? OR primary_category = ? OR LOWER(primary_category) = LOWER(?)
         LIMIT 1`,
        [defaultId, primary, primary],
      );
      targetId = existing ? existing.id : defaultId;

      let sortOrder = input.sort_order;
      if (sortOrder === undefined) {
        if (existing) {
          sortOrder = existing.sort_order;
        } else {
          const maxRow = this.engine.queryOne<{ next_order: number }>(
            `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM category_budgets WHERE deleted_at_ms IS NULL`,
          );
          sortOrder = maxRow?.next_order ?? 0;
        }
      }

      this.engine.execute(
        `INSERT INTO category_budgets
          (id, primary_category, is_watchlisted, monthly_budget, sort_order, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           primary_category = excluded.primary_category,
           is_watchlisted = excluded.is_watchlisted,
           monthly_budget = excluded.monthly_budget,
           sort_order = excluded.sort_order,
           updated_at_ms = excluded.updated_at_ms,
           deleted_at_ms = NULL`,
        [
          targetId,
          primary,
          input.is_watchlisted ?? 0,
          input.monthly_budget ?? null,
          sortOrder,
          now,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(targetId)!;
  }

  reorder(orderedIds: readonly string[]): void {
    const now = Date.now();
    this.engine.transaction(() => {
      orderedIds.forEach((id, index) => {
        this.engine.execute(
          `UPDATE category_budgets SET sort_order = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
          [index, now, id],
        );
      });
      markLocalDirty(this.engine);
    });
  }

  softDelete(id: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE category_budgets SET deleted_at_ms = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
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
  parent_tx_id?: string | null;
  refund_of_tx_id?: string | null;
  exclude_from_stats?: number;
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
  parent_tx_id?: string | null;
  refund_of_tx_id?: string | null;
  exclude_from_stats?: number;
}

export interface TransactionFilter {
  yearMonth?: string; // 'YYYY-MM'
  year?: string; // 'YYYY'
  dateFrom?: string; // 'YYYY-MM-DD'
  dateTo?: string; // 'YYYY-MM-DD'
  primaryCategory?: string;
  type?: TransactionType;
  search?: string;
  excludeFromStats?: number;
  parentTxId?: string | null;
  refundOfTxId?: string | null;
  limit?: number;
  offset?: number;
  includeDeleted?: boolean;
}

function normalizeTransactionAmount(type: TransactionType, amount: number): number {
  if (type === 'withdrawal') return -Math.abs(amount);
  if (type === 'deposit') return Math.abs(amount);
  return amount; // split_parent preserves signed amount
}

export class TransactionsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  private buildWhere(filter: TransactionFilter = {}): {
    where: string;
    bind: (string | number | null)[];
  } {
    const conditions: string[] = [];
    const bind: (string | number | null)[] = [];

    if (!filter.includeDeleted) {
      conditions.push('deleted_at_ms IS NULL');
    }
    if (filter.yearMonth) {
      conditions.push('date >= ? AND date <= ?');
      bind.push(`${filter.yearMonth}-01`, `${filter.yearMonth}-31`);
    } else if (filter.year) {
      conditions.push('date >= ? AND date <= ?');
      bind.push(`${filter.year}-01-01`, `${filter.year}-12-31`);
    }
    if (filter.dateFrom) {
      conditions.push('date >= ?');
      bind.push(filter.dateFrom);
    }
    if (filter.dateTo) {
      conditions.push('date <= ?');
      bind.push(filter.dateTo);
    }
    if (filter.primaryCategory) {
      conditions.push('LOWER(primary_category) = LOWER(?)');
      bind.push(filter.primaryCategory);
    }
    if (filter.type) {
      conditions.push('type = ?');
      bind.push(filter.type);
    }
    if (filter.excludeFromStats !== undefined) {
      conditions.push('exclude_from_stats = ?');
      bind.push(filter.excludeFromStats);
    }
    if (filter.parentTxId !== undefined) {
      if (filter.parentTxId === null) {
        conditions.push('parent_tx_id IS NULL');
      } else {
        conditions.push('parent_tx_id = ?');
        bind.push(filter.parentTxId);
      }
    }
    if (filter.refundOfTxId !== undefined) {
      if (filter.refundOfTxId === null) {
        conditions.push('refund_of_tx_id IS NULL');
      } else {
        conditions.push('refund_of_tx_id = ?');
        bind.push(filter.refundOfTxId);
      }
    }
    if (filter.search) {
      const escapedSearch = filter.search.replace(/[\\%_]/g, '\\$&');
      const q = `%${escapedSearch}%`;
      conditions.push(
        `(notes LIKE ? ESCAPE '\\' OR primary_category LIKE ? ESCAPE '\\' OR secondary_category LIKE ? ESCAPE '\\')`,
      );
      bind.push(q, q, q);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return { where, bind };
  }

  list(filter: TransactionFilter = {}): Transaction[] {
    const { where, bind } = this.buildWhere(filter);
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

  count(filter: TransactionFilter = {}): number {
    const { where, bind } = this.buildWhere(filter);
    const row = this.engine.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM transactions ${where}`,
      bind,
    );
    return Number(row?.total ?? 0);
  }

  /**
   * Computes monthly cashflow totals directly in SQLite (excluding soft-deleted,
   * split parents, and excluded transfers) to avoid hydrating tens of thousands
   * of rows when only summary totals are needed.
   */
  getMonthlySummary(
    yearMonth?: string,
  ): Array<{ year_month: string; income: number; expenses: number; tx_count: number }> {
    const conditions = [
      'deleted_at_ms IS NULL',
      'exclude_from_stats = 0',
      "type != 'split_parent'",
    ];
    const bind: string[] = [];
    if (yearMonth) {
      conditions.push('date >= ? AND date <= ?');
      bind.push(`${yearMonth}-01`, `${yearMonth}-31`);
    }
    return this.engine.query<{
      year_month: string;
      income: number;
      expenses: number;
      tx_count: number;
    }>(
      `SELECT
         substr(date, 1, 7) AS year_month,
         COALESCE(SUM(CASE WHEN amount > 0 AND refund_of_tx_id IS NULL THEN amount ELSE 0 END), 0) AS income,
         COALESCE(SUM(CASE WHEN amount < 0 THEN -amount WHEN refund_of_tx_id IS NOT NULL THEN -amount ELSE 0 END), 0) AS expenses,
         COUNT(*) AS tx_count
       FROM transactions
       WHERE ${conditions.join(' AND ')}
       GROUP BY substr(date, 1, 7)
       ORDER BY year_month ASC`,
      bind,
    );
  }

  getById(id: string): Transaction | null {
    return this.engine.queryOne<Transaction & Record<string, never>>(
      `SELECT * FROM transactions WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    );
  }

  create(input: CreateTransactionInput): Transaction {
    const type = assertTransactionType(input.type);
    if (!Number.isFinite(input.amount)) {
      throw new Error('Invalid amount: must be a finite number');
    }
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    const createdAt = input.created_at_ms ?? now;
    const normalizedAmount = normalizeTransactionAmount(type, input.amount);

    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO transactions
          (id, date, type, amount, category_id, primary_category, secondary_category, notes,
           parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.date,
          type,
          normalizedAmount,
          input.category_id ?? null,
          input.primary_category,
          input.secondary_category ?? '',
          input.notes ?? '',
          input.parent_tx_id ?? null,
          input.refund_of_tx_id ?? null,
          input.exclude_from_stats ?? 0,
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
    if (patch.amount !== undefined && !Number.isFinite(patch.amount)) {
      throw new Error('Invalid amount: must be a finite number');
    }
    const now = Date.now();
    const nextType =
      patch.type !== undefined ? assertTransactionType(patch.type) : existing.type;
    const rawAmount = patch.amount ?? existing.amount;
    const normalizedAmount = normalizeTransactionAmount(nextType, rawAmount);

    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE transactions
         SET date = ?, type = ?, amount = ?, category_id = ?, primary_category = ?,
             secondary_category = ?, notes = ?, parent_tx_id = ?, refund_of_tx_id = ?,
             exclude_from_stats = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.date ?? existing.date,
          nextType,
          normalizedAmount,
          patch.category_id !== undefined ? patch.category_id : existing.category_id,
          patch.primary_category ?? existing.primary_category,
          patch.secondary_category ?? existing.secondary_category,
          patch.notes ?? existing.notes,
          patch.parent_tx_id !== undefined ? patch.parent_tx_id : existing.parent_tx_id,
          patch.refund_of_tx_id !== undefined
            ? patch.refund_of_tx_id
            : existing.refund_of_tx_id,
          patch.exclude_from_stats ?? existing.exclude_from_stats,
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
        this.engine.execute(
          `UPDATE transactions SET deleted_at_ms = ?, updated_at_ms = ? WHERE parent_tx_id = ? AND deleted_at_ms IS NULL`,
          [now, now, id],
        );
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }

  restore(id: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const parent = this.engine.queryOne<{ deleted_at_ms: number | null }>(
        `SELECT deleted_at_ms FROM transactions WHERE id = ?`,
        [id],
      );
      if (!parent || parent.deleted_at_ms === null) {
        return;
      }
      const prevDeletedAt = parent.deleted_at_ms;
      const res = this.engine.execute(
        `UPDATE transactions SET deleted_at_ms = NULL, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NOT NULL`,
        [now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        this.engine.execute(
          `UPDATE transactions SET deleted_at_ms = NULL, updated_at_ms = ? WHERE parent_tx_id = ? AND deleted_at_ms = ?`,
          [now, id, prevDeletedAt],
        );
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }

  hardDelete(id: string): boolean {
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(`DELETE FROM transactions WHERE id = ?`, [id]);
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
  is_liability?: number;
  country_code?: string;
  currency?: string;
  metadata_json?: string;
  sort_order?: number;
  is_archived?: number;
}

export interface UpdateAccountInput {
  name?: string;
  group_type?: AccountGroupType;
  is_liability?: number;
  country_code?: string;
  currency?: string;
  metadata_json?: string;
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
    const groupType = assertAccountGroupType(input.group_type ?? 'cash_liquidity');
    const isLiability =
      input.is_liability !== undefined
        ? input.is_liability
        : LIABILITY_GROUP_TYPES.has(groupType)
          ? 1
          : 0;
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO accounts
          (id, name, group_type, is_liability, country_code, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.name,
          groupType,
          isLiability,
          input.country_code ?? '',
          input.currency ?? 'EUR',
          input.metadata_json ?? '{}',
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
    const groupType =
      patch.group_type !== undefined
        ? assertAccountGroupType(patch.group_type)
        : existing.group_type;
    const isLiability =
      patch.is_liability !== undefined
        ? patch.is_liability
        : patch.group_type !== undefined
          ? LIABILITY_GROUP_TYPES.has(groupType)
            ? 1
            : 0
          : existing.is_liability;
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE accounts
         SET name = ?, group_type = ?, is_liability = ?, country_code = ?, currency = ?,
             metadata_json = ?, sort_order = ?, is_archived = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.name ?? existing.name,
          groupType,
          isLiability,
          patch.country_code ?? existing.country_code,
          patch.currency ?? existing.currency,
          patch.metadata_json ?? existing.metadata_json,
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
// HoldingsRepo (Unit-Tracked Investment Holdings)
// ---------------------------------------------------------------------------

export interface CreateHoldingInput {
  id?: string;
  symbol: string;
  quote_ticker?: string;
  exchange_label?: string;
  name?: string;
  asset_class?: AssetClass;
  portfolio_group?: string;
  currency?: string;
  metadata_json?: string;
  sort_order?: number;
  is_archived?: number;
}

export interface UpdateHoldingInput {
  symbol?: string;
  quote_ticker?: string;
  exchange_label?: string;
  name?: string;
  asset_class?: AssetClass;
  portfolio_group?: string;
  currency?: string;
  metadata_json?: string;
  sort_order?: number;
  is_archived?: number;
}

export class HoldingsRepo {
  constructor(private readonly engine: SqliteEngine) {}

  list(opts: { includeArchived?: boolean; includeDeleted?: boolean } = {}): Holding[] {
    const conditions: string[] = [];
    if (!opts.includeDeleted) conditions.push('deleted_at_ms IS NULL');
    if (!opts.includeArchived) conditions.push('is_archived = 0');
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.engine.query<Holding & Record<string, never>>(
      `SELECT * FROM holdings ${where} ORDER BY sort_order ASC, symbol ASC`,
    );
  }

  getById(id: string): Holding | null {
    return this.engine.queryOne<Holding & Record<string, never>>(
      `SELECT * FROM holdings WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    );
  }

  create(input: CreateHoldingInput): Holding {
    const assetClass = assertAssetClass(input.asset_class ?? 'etf');
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO holdings
          (id, symbol, quote_ticker, exchange_label, name, asset_class, portfolio_group,
           currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.symbol,
          input.quote_ticker ?? '',
          input.exchange_label ?? '',
          input.name ?? '',
          assetClass,
          input.portfolio_group ?? 'Core Portfolio',
          input.currency ?? 'EUR',
          input.metadata_json ?? '{}',
          input.sort_order ?? 0,
          input.is_archived ?? 0,
          now,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id)!;
  }

  update(id: string, patch: UpdateHoldingInput): Holding | null {
    const existing = this.getById(id);
    if (!existing) return null;
    const assetClass =
      patch.asset_class !== undefined
        ? assertAssetClass(patch.asset_class)
        : existing.asset_class;
    const now = Date.now();
    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE holdings
         SET symbol = ?, quote_ticker = ?, exchange_label = ?, name = ?,
             asset_class = ?, portfolio_group = ?, currency = ?, metadata_json = ?,
             sort_order = ?, is_archived = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.symbol ?? existing.symbol,
          patch.quote_ticker ?? existing.quote_ticker,
          patch.exchange_label ?? existing.exchange_label,
          patch.name ?? existing.name,
          assetClass,
          patch.portfolio_group ?? existing.portfolio_group,
          patch.currency ?? existing.currency,
          patch.metadata_json ?? existing.metadata_json,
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
        `UPDATE holdings SET deleted_at_ms = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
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
// SnapshotsRepo (Monthly, Account & Holding Snapshots — Pure Raw Facts Only)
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

  listHoldingSnapshots(yearMonth?: string): HoldingSnapshot[] {
    if (yearMonth) {
      return this.engine.query<HoldingSnapshot & Record<string, never>>(
        `SELECT * FROM holding_snapshots WHERE year_month = ? AND deleted_at_ms IS NULL`,
        [yearMonth],
      );
    }
    return this.engine.query<HoldingSnapshot & Record<string, never>>(
      `SELECT * FROM holding_snapshots WHERE deleted_at_ms IS NULL ORDER BY year_month ASC`,
    );
  }

  private ensureMonthlyParent(yearMonth: string, now: number): void {
    this.engine.execute(
      `INSERT INTO monthly_snapshots
        (id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
       VALUES (?, ?, NULL, NULL, '', ?, NULL)
       ON CONFLICT(year_month) DO UPDATE SET
         deleted_at_ms = NULL,
         updated_at_ms = CASE WHEN monthly_snapshots.deleted_at_ms IS NOT NULL THEN excluded.updated_at_ms ELSE monthly_snapshots.updated_at_ms END`,
      [yearMonth, yearMonth, now],
    );
  }

  upsertMonthly(input: UpsertMonthlySnapshotInput): MonthlySnapshot {
    const now = Date.now();
    const hasOverrideIncome = input.override_income !== undefined ? 1 : 0;
    const hasOverrideExpenses = input.override_expenses !== undefined ? 1 : 0;
    const hasNotes = input.notes !== undefined ? 1 : 0;
    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO monthly_snapshots
          (id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(year_month) DO UPDATE SET
           override_income = CASE WHEN ? = 1 THEN excluded.override_income ELSE monthly_snapshots.override_income END,
           override_expenses = CASE WHEN ? = 1 THEN excluded.override_expenses ELSE monthly_snapshots.override_expenses END,
           notes = CASE WHEN ? = 1 THEN excluded.notes ELSE monthly_snapshots.notes END,
           deleted_at_ms = NULL,
           updated_at_ms = excluded.updated_at_ms`,
        [
          input.year_month,
          input.year_month,
          input.override_income ?? null,
          input.override_expenses ?? null,
          input.notes ?? '',
          now,
          hasOverrideIncome,
          hasOverrideExpenses,
          hasNotes,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getMonthly(input.year_month)!;
  }

  upsertAccountSnapshot(
    yearMonth: string,
    accountId: string,
    balance: number,
  ): AccountSnapshot {
    if (!Number.isFinite(balance)) {
      throw new Error('Invalid balance: must be a finite number');
    }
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
      markLocalDirty(this.engine);
    });
    return this.engine.queryOne<AccountSnapshot & Record<string, never>>(
      `SELECT * FROM account_snapshots WHERE year_month = ? AND account_id = ?`,
      [yearMonth, accountId],
    )!;
  }

  softDeleteAccountSnapshot(yearMonth: string, accountId: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE account_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE year_month = ? AND account_id = ? AND deleted_at_ms IS NULL`,
        [now, now, yearMonth, accountId],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }

  upsertHoldingSnapshot(
    yearMonth: string,
    holdingId: string,
    shares: number,
    unitPrice: number,
  ): HoldingSnapshot {
    if (!Number.isFinite(shares)) {
      throw new Error('Invalid shares: must be a finite number');
    }
    if (!Number.isFinite(unitPrice)) {
      throw new Error('Invalid unitPrice: must be a finite number');
    }
    const now = Date.now();
    const id = `${yearMonth}:${holdingId}`;
    this.engine.transaction(() => {
      this.ensureMonthlyParent(yearMonth, now);
      this.engine.execute(
        `INSERT INTO holding_snapshots
          (id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(year_month, holding_id) DO UPDATE SET
           shares = excluded.shares,
           unit_price = excluded.unit_price,
           updated_at_ms = excluded.updated_at_ms,
           deleted_at_ms = NULL`,
        [id, yearMonth, holdingId, shares, unitPrice, now],
      );
      markLocalDirty(this.engine);
    });
    return this.engine.queryOne<HoldingSnapshot & Record<string, never>>(
      `SELECT * FROM holding_snapshots WHERE year_month = ? AND holding_id = ?`,
      [yearMonth, holdingId],
    )!;
  }

  softDeleteHoldingSnapshot(yearMonth: string, holdingId: string): boolean {
    const now = Date.now();
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(
        `UPDATE holding_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE year_month = ? AND holding_id = ? AND deleted_at_ms IS NULL`,
        [now, now, yearMonth, holdingId],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }

  softDeleteMonthly(yearMonth: string): boolean {
    const now = Date.now();
    let totalChanges = 0;
    this.engine.transaction(() => {
      const r1 = this.engine.execute(
        `UPDATE account_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE year_month = ? AND deleted_at_ms IS NULL`,
        [now, now, yearMonth],
      );
      const r2 = this.engine.execute(
        `UPDATE holding_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE year_month = ? AND deleted_at_ms IS NULL`,
        [now, now, yearMonth],
      );
      const r3 = this.engine.execute(
        `UPDATE monthly_snapshots
         SET deleted_at_ms = ?, updated_at_ms = ?
         WHERE year_month = ? AND deleted_at_ms IS NULL`,
        [now, now, yearMonth],
      );
      totalChanges = r1.changes + r2.changes + r3.changes;
      if (totalChanges > 0) {
        markLocalDirty(this.engine);
      }
    });
    return totalChanges > 0;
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
// HoldingTradesRepo
// ---------------------------------------------------------------------------

function assertHoldingTradeType(type: string): HoldingTradeType {
  if (!(HOLDING_TRADE_TYPES as readonly string[]).includes(type)) {
    throw new Error(`Invalid holding trade type: "${type}". Must be one of ${HOLDING_TRADE_TYPES.join(', ')}`);
  }
  return type as HoldingTradeType;
}

function assertPositiveFinite(value: number, field: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${field}: must be a finite number > 0`);
  }
  return value;
}

function assertNonNegativeFinite(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${field}: must be a finite number >= 0`);
  }
  return value;
}

export interface CreateHoldingTradeInput {
  id?: string;
  holding_id: string;
  date: string;
  type?: HoldingTradeType;
  shares: number;
  unit_price: number;
  fees?: number;
  notes?: string;
}

export interface UpdateHoldingTradeInput {
  holding_id?: string;
  date?: string;
  type?: HoldingTradeType;
  shares?: number;
  unit_price?: number;
  fees?: number;
  notes?: string;
}

export class HoldingTradesRepo {
  constructor(private readonly engine: SqliteEngine) {}

  list(filter: { holdingId?: string; includeDeleted?: boolean } = {}): HoldingTrade[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (!filter.includeDeleted) {
      clauses.push('deleted_at_ms IS NULL');
    }
    if (filter.holdingId) {
      clauses.push('holding_id = ?');
      params.push(filter.holdingId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.engine.query(
      `SELECT * FROM holding_trades ${where} ORDER BY date DESC, created_at_ms DESC`,
      params,
    ) as unknown as HoldingTrade[];
  }

  getById(id: string): HoldingTrade | null {
    return this.engine.queryOne(
      `SELECT * FROM holding_trades WHERE id = ? AND deleted_at_ms IS NULL`,
      [id],
    ) as unknown as HoldingTrade | null;
  }

  create(input: CreateHoldingTradeInput): HoldingTrade {
    const type = assertHoldingTradeType(input.type ?? 'buy');
    const shares = assertPositiveFinite(input.shares, 'shares');
    const unitPrice = assertNonNegativeFinite(input.unit_price, 'unit_price');
    const fees = assertNonNegativeFinite(input.fees ?? 0, 'fees');
    const now = Date.now();
    const id = input.id ?? crypto.randomUUID();

    this.engine.transaction(() => {
      this.engine.execute(
        `INSERT INTO holding_trades
          (id, holding_id, date, type, shares, unit_price, fees, notes, created_at_ms, updated_at_ms, deleted_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          id,
          input.holding_id,
          input.date,
          type,
          shares,
          unitPrice,
          fees,
          input.notes ?? '',
          now,
          now,
        ],
      );
      markLocalDirty(this.engine);
    });
    return this.getById(id)!;
  }

  update(id: string, patch: UpdateHoldingTradeInput): HoldingTrade | null {
    const existing = this.getById(id);
    if (!existing) return null;

    const type =
      patch.type !== undefined ? assertHoldingTradeType(patch.type) : existing.type;
    const shares =
      patch.shares !== undefined
        ? assertPositiveFinite(patch.shares, 'shares')
        : existing.shares;
    const unitPrice =
      patch.unit_price !== undefined
        ? assertNonNegativeFinite(patch.unit_price, 'unit_price')
        : existing.unit_price;
    const fees =
      patch.fees !== undefined
        ? assertNonNegativeFinite(patch.fees, 'fees')
        : existing.fees;
    const now = Date.now();

    this.engine.transaction(() => {
      this.engine.execute(
        `UPDATE holding_trades
         SET holding_id = ?, date = ?, type = ?, shares = ?, unit_price = ?, fees = ?, notes = ?, updated_at_ms = ?
         WHERE id = ? AND deleted_at_ms IS NULL`,
        [
          patch.holding_id ?? existing.holding_id,
          patch.date ?? existing.date,
          type,
          shares,
          unitPrice,
          fees,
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
        `UPDATE holding_trades SET deleted_at_ms = ?, updated_at_ms = ? WHERE id = ? AND deleted_at_ms IS NULL`,
        [now, now, id],
      );
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }

  hardDelete(id: string): boolean {
    let changes = 0;
    this.engine.transaction(() => {
      const res = this.engine.execute(`DELETE FROM holding_trades WHERE id = ?`, [id]);
      changes = res.changes;
      if (changes > 0) {
        markLocalDirty(this.engine);
      }
    });
    return changes > 0;
  }
}

// ---------------------------------------------------------------------------
// Bundle helper
// ---------------------------------------------------------------------------

export interface Repositories {
  syncMeta: SyncMetaRepo;
  categories: CategoriesRepo;
  categoryBudgets: CategoryBudgetsRepo;
  transactions: TransactionsRepo;
  accounts: AccountsRepo;
  holdings: HoldingsRepo;
  holdingTrades: HoldingTradesRepo;
  snapshots: SnapshotsRepo;
  settings: SettingsRepo;
}

export function createRepositories(engine: SqliteEngine): Repositories {
  return {
    syncMeta: new SyncMetaRepo(engine),
    categories: new CategoriesRepo(engine),
    categoryBudgets: new CategoryBudgetsRepo(engine),
    transactions: new TransactionsRepo(engine),
    accounts: new AccountsRepo(engine),
    holdings: new HoldingsRepo(engine),
    holdingTrades: new HoldingTradesRepo(engine),
    snapshots: new SnapshotsRepo(engine),
    settings: new SettingsRepo(engine),
  };
}
