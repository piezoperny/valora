#!/usr/bin/env node
/**
 * Generates a clean, canonical `valora.db` SQLite database seeded exclusively
 * from `tests/fixtures/realisticDataset.ts` (never personal data) for README
 * screenshots and local demos.
 *
 * Usage:
 *   node scripts/generate-demo-db.mjs /tmp/valora-demo.db
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const outPath = process.argv[2] || '/tmp/valora-readme-demo.db';

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  const [{ buildRealisticDataset }, { SqliteEngine }] = await Promise.all([
    server.ssrLoadModule('/tests/fixtures/realisticDataset.ts'),
    server.ssrLoadModule('/src/db/sqliteEngine.ts'),
  ]);

  const dataset = buildRealisticDataset();
  const engine = new SqliteEngine({ storageMode: 'memory' });
  await engine.init();

  const statements = [];

  // Clear factory default categories so demo categories stay clean and focused
  statements.push({ sql: 'DELETE FROM categories' });

  for (const c of dataset.categories) {
    statements.push({
      sql: `INSERT OR REPLACE INTO categories
              (id, primary_name, secondary_name, type, icon_key, color_hex, sort_order, is_archived, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        c.id,
        c.primary_name,
        c.secondary_name,
        c.type,
        c.icon_key,
        c.color_hex,
        c.sort_order,
        c.is_archived,
        c.updated_at_ms,
        c.deleted_at_ms,
      ],
    });
  }

  for (const b of dataset.categoryBudgets) {
    statements.push({
      sql: `INSERT OR REPLACE INTO category_budgets
              (id, primary_category, is_watchlisted, monthly_budget, sort_order, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        b.id,
        b.primary_category,
        b.is_watchlisted,
        b.monthly_budget,
        b.sort_order,
        b.updated_at_ms,
        b.deleted_at_ms,
      ],
    });
  }

  for (const a of dataset.accounts) {
    statements.push({
      sql: `INSERT OR REPLACE INTO accounts
              (id, name, group_type, is_liability, country_code, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        a.id,
        a.name,
        a.group_type,
        a.is_liability,
        a.country_code,
        a.currency,
        a.metadata_json,
        a.sort_order,
        a.is_archived,
        a.updated_at_ms,
        a.deleted_at_ms,
      ],
    });
  }

  for (const h of dataset.holdings) {
    statements.push({
      sql: `INSERT OR REPLACE INTO holdings
              (id, symbol, quote_ticker, exchange_label, name, asset_class, portfolio_group, currency, metadata_json, sort_order, is_archived, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        h.id,
        h.symbol,
        h.quote_ticker,
        h.exchange_label,
        h.name,
        h.asset_class,
        h.portfolio_group,
        h.currency,
        h.metadata_json,
        h.sort_order,
        h.is_archived,
        h.updated_at_ms,
        h.deleted_at_ms,
      ],
    });
  }

  for (const ms of dataset.monthlySnapshots) {
    statements.push({
      sql: `INSERT OR REPLACE INTO monthly_snapshots
              (id, year_month, override_income, override_expenses, notes, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        ms.id,
        ms.year_month,
        ms.override_income,
        ms.override_expenses,
        ms.notes,
        ms.updated_at_ms,
        ms.deleted_at_ms,
      ],
    });
  }

  for (const as of dataset.accountSnapshots) {
    statements.push({
      sql: `INSERT OR REPLACE INTO account_snapshots
              (id, year_month, account_id, balance, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?)`,
      bind: [
        as.id,
        as.year_month,
        as.account_id,
        as.balance,
        as.updated_at_ms,
        as.deleted_at_ms,
      ],
    });
  }

  for (const hs of dataset.holdingSnapshots) {
    statements.push({
      sql: `INSERT OR REPLACE INTO holding_snapshots
              (id, year_month, holding_id, shares, unit_price, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        hs.id,
        hs.year_month,
        hs.holding_id,
        hs.shares,
        hs.unit_price,
        hs.updated_at_ms,
        hs.deleted_at_ms,
      ],
    });
  }

  for (const tr of dataset.holdingTrades) {
    statements.push({
      sql: `INSERT OR REPLACE INTO holding_trades
              (id, holding_id, date, type, shares, unit_price, fees, notes, created_at_ms, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        tr.id,
        tr.holding_id,
        tr.date,
        tr.type,
        tr.shares,
        tr.unit_price,
        tr.fees,
        tr.notes,
        tr.created_at_ms,
        tr.updated_at_ms,
        tr.deleted_at_ms,
      ],
    });
  }

  for (const tx of dataset.transactions) {
    statements.push({
      sql: `INSERT OR REPLACE INTO transactions
              (id, date, type, amount, category_id, primary_category, secondary_category, notes, parent_tx_id, refund_of_tx_id, exclude_from_stats, created_at_ms, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        tx.id,
        tx.date,
        tx.type,
        tx.amount,
        tx.category_id,
        tx.primary_category,
        tx.secondary_category,
        tx.notes,
        tx.parent_tx_id,
        tx.refund_of_tx_id,
        tx.exclude_from_stats,
        tx.created_at_ms,
        tx.updated_at_ms,
        tx.deleted_at_ms,
      ],
    });
  }

  engine.executeBatch(statements);
  const bytes = await engine.exportDatabaseBytes({ vacuum: true });
  await engine.close();

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, bytes);
  console.log(`Generated demo database at ${outPath} (${bytes.byteLength} bytes)`);
} finally {
  await server.close();
}
