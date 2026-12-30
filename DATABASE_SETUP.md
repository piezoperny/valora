# First-Time Database Setup & Excel Migration Guide

Valora stores all of your financial data in a single portable SQLite 3 database (**`valora.db`**) right inside your browser — with zero accounts, zero servers, and zero cloud lock-in.

This guide walks you through setting up `valora.db` for the first time, whether you want to **start fresh**, **import bank CSVs**, or **migrate an existing Excel workbook** using Gemini.

---

## 1. Open Valora (Automatic Local Initialization)

Open **[piezoperny.github.io/valora](https://piezoperny.github.io/valora/)** (or your local/self-hosted URL).

The moment the page loads, Valora initializes a fresh `valora.db` (`SCHEMA_VERSION = 4`) inside your browser's local storage (OPFS `opfs-sahpool` with automatic IndexedDB fallback) pre-seeded with default expense & income categories.

<p align="center">
  <img src="docs/screenshots/setup-fresh-dashboard.webp" alt="Freshly initialized Valora dashboard" width="100%" />
</p>

> **Recommended first step:** Go to **Vault → Preferences** to confirm your currency symbol (`€`, `$`, `£`, etc.), and in **Vault → Data & Health** click **Request Persistence** so your browser will not evict local storage if disk space runs low.

---

## 2. Choose How to Populate Your Database

Pick the path that best fits where your data lives today:

| Starting point | Best path |
| :--- | :--- |
| Starting clean from today | **[Option A — Start Fresh in the App](#option-a--start-fresh-in-the-app)** |
| Bank exports or a simple transactions spreadsheet | **[Option B — Import Transactions via CSV](#option-b--import-transactions-via-csv)** |
| Full historical Excel workbook (transactions + monthly balances + ETFs/holdings) | **[Option C — Migrate an Excel Workbook with Gemini](#option-c--migrate-an-excel-workbook-with-gemini)** |

---

### Option A — Start Fresh in the App

1. **Add your accounts & holdings:**
   - Open **Snapshots** (or click **`+`** next to *bank & cash*, *portfolios*, *assets*, or *loans & cards* in the left sidebar).
   - Click **`+ add account / asset`** for checking/savings accounts, real estate, or credit cards/loans, and **`+ add holding`** for ETFs, stocks, crypto, or funds.
2. **Record your first monthly snapshot:**
   - Click **`update month`** in the top-right of **Snapshots** to open the guided Monthly Check-In, enter your current balances and manual ETF unit prices, and save in one atomic commit.

<p align="center">
  <img src="docs/screenshots/setup-snapshots-matrix.webp" alt="Net Worth Snapshots matrix with add account, add holding, and update month buttons" width="100%" />
</p>

3. **Log daily cash flow:**
   - Click **`+ add transaction`** (or press **`N`** on desktop) to log expenses and income.

---

### Option B — Import Transactions via CSV

If your spreadsheet or bank export only contains transactions (dates, amounts, categories, notes), you don't need any external converter:

1. In Excel or Google Sheets, export your transactions sheet as **CSV** (`.csv`).
2. In Valora, open **Transactions → Import CSV**.
3. Drop or paste your CSV — Valora auto-detects delimiters (`,`, `;`, tab), supports European & US decimal formats, lets you map columns, and flags duplicate rows before importing.

<p align="center">
  <img src="docs/screenshots/setup-csv-import.webp" alt="Import Transactions from CSV modal in Valora" width="100%" />
</p>

---

### Option C — Migrate an Excel Workbook with Gemini

If you have a custom multi-tab Excel workbook with historical transactions, monthly net worth balances, accounts, and ETF/investment holdings, the fastest and most reliable approach is the **"Blank `valora.db`" workflow** with Gemini.

Instead of asking an AI to recreate SQLite tables from scratch, you hand it a real blank `valora.db` exported straight from Valora so every table, index, and metadata key is guaranteed valid.

#### Step 1 — Download a blank `valora.db`
Open **Vault → Data & Health**, scroll to **Data Migration, Import & Backup**, and click **`download valora.db`**.

<p align="center">
  <img src="docs/screenshots/setup-vault-data-health.webp" alt="Vault Data & Health screen showing Download valora.db and Load valora.db dropzone" width="100%" />
</p>

#### Step 2 — Run the migration in a Gemini chat
Open a new chat with Gemini, attach **both**:
1. Your Excel workbook (`.xlsx`)
2. The blank **`valora.db`** you just downloaded

Then paste the prompt below.

> **Privacy-first alternative:** If you prefer not to upload your actual financial figures to Gemini, paste only your **sheet names, column headers, and 2–3 fake sample rows** along with the prompt, and ask Gemini to output only the Python script (`migrate.py`). Then run `python3 migrate.py` locally on your machine against your real `.xlsx` and blank `valora.db`.

<details open>
<summary><strong>Copy-paste Gemini prompt: Excel workbook → populated <code>valora.db</code></strong></summary>

```markdown
I want to migrate my personal finance data from the attached Excel workbook into the attached blank SQLite database (`valora.db`) for the Valora personal finance app.

Please work in **two steps**:
- **Step 1 (Inspect & Plan):** Inspect all sheets, headers, sample rows, and formulas in my Excel file, and inspect the tables/existing seed rows in `valora.db`. Then present a concise mapping plan showing what will go into each Valora table, and ask me only the essential clarifying questions (if anything is ambiguous—like which accounts are liabilities, how to map categories, or which sheets to ignore). **Do not generate the final database yet.**
- **Step 2 (Convert & Verify):** Once I confirm the plan, write and run a Python script (`openpyxl` + `sqlite3`) to populate a copy of `valora.db`, run integrity & reconciliation checks, and give me the populated `valora.db` file to download (plus the Python script if I want to re-run it locally).

---

### Valora Database Rules & Conventions (Strictly Follow)

1. **Preserve the base database:**
   - Start from the attached `valora.db` so all existing tables, indexes, `_sync_meta`, and `financial_settings` remain intact.
   - Do **not** alter, drop, or rename any tables or columns, and do **not** modify `_sync_meta`.
   - Always run `PRAGMA foreign_keys = ON;` before inserting.

2. **IDs, timestamps & soft-deletes:**
   - Use current epoch milliseconds (`int(time.time() * 1000)`) for `updated_at_ms` (and `created_at_ms` where present).
   - Set `deleted_at_ms = NULL` and `is_archived = 0` for active rows.
   - Use UUIDv4 strings (`str(uuid.uuid4())`) for `id` in `categories`, `transactions`, `accounts`, `holdings`, and `holding_trades`.
   - Use **deterministic IDs** for these tables:
     - `monthly_snapshots.id`: equals `year_month` (e.g. `'2026-03'`)
     - `account_snapshots.id`: `f"{year_month}:{account_id}"`
     - `holding_snapshots.id`: `f"{year_month}:{holding_id}"`
     - `category_budgets.id`: `primary_category.lower()`

3. **Categories (`categories`):**
   - Reuse existing seeded categories in `valora.db` whenever they match; insert new `(primary_name, secondary_name)` pairs only when needed (must be unique where `deleted_at_ms IS NULL`).
   - `type`: `'expense'` or `'income'`.

4. **Transactions (`transactions` — cashflow ledger, decoupled from accounts):**
   - `date`: ISO `'YYYY-MM-DD'`.
   - `type`: `'withdrawal'` (expenses/outflows) or `'deposit'` (income/inflows/refunds).
   - **Sign convention:** `amount` MUST be **negative** (`< 0`) for `'withdrawal'` and **positive** (`> 0`) for `'deposit'`.
   - Populate `category_id`, `primary_category`, and `secondary_category` consistently with `categories`.
   - Set `exclude_from_stats = 1` for internal transfers between my own accounts if they appear in the transaction list (or skip them—ask me in Step 1).

5. **Accounts (`accounts` — cash, savings, property, loans, credit cards):**
   - `name` must be unique among active rows.
   - `group_type` must be one of:
     - Assets (`is_liability = 0`): `'cash_liquidity'`, `'savings'`, `'cash_on_hand'`, `'real_estate'`, `'vehicle'`, `'venture'`, `'pension'`
     - Liabilities (`is_liability = 1`): `'loan'`, `'credit_card'`
   - `metadata_json`: valid JSON object string (default `'{}'`). If an account was closed after a certain month, optionally set `{"retiredAfterYm": "YYYY-MM"}`.

6. **Investment Holdings (`holdings` — unit-tracked ETFs, stocks, crypto, funds):**
   - `symbol` must be unique among active rows (use ticker/ISIN or short clean code).
   - `asset_class` must be one of: `'etf'`, `'stock'`, `'crypto'`, `'commodity'`, `'bond'`, `'fund'`.
   - `portfolio_group`: e.g. `'Core Portfolio'` (or my spreadsheet's grouping).
   - `quote_ticker`: `''`, `metadata_json`: `'{}'`.

7. **Monthly Wealth Snapshots (`monthly_snapshots`, `account_snapshots`, `holding_snapshots`):**
   - **Insert order matters:** Insert every unique `year_month` (`'YYYY-MM'`) into `monthly_snapshots` **first**, before inserting into `account_snapshots` or `holding_snapshots`.
   - `account_snapshots.balance`: store as a **positive** number for liabilities (`is_liability = 1`, representing amount owed); normal signed/positive value for assets.
   - `holding_snapshots`: store raw `shares` and `unit_price` (never a total value column; Valora computes `shares * unit_price`). If my Excel only has total value without share counts, ask me in Step 1 whether to track it as an account or use `shares = 1, unit_price = total_value`.
   - `monthly_snapshots.override_income` / `override_expenses`: leave `NULL` unless I have historical months with summary income/expense totals but no individual transactions (if overridden, both are stored as **positive** numbers).

8. **Investment Trades (`holding_trades` — optional, only if my Excel has buy/sell history):**
   - `date`: `'YYYY-MM-DD'`, `type`: `'buy'`, `'sell'`, or `'split'`, `shares` (> 0), `unit_price`, `fees` (default `0.0`).

9. **Currency & Settings (`financial_settings`):**
   - Update `currency_symbol` if my spreadsheet uses a currency other than `'€'` (e.g. `'$'`, `'£'`).

10. **Mandatory Verification Before Returning `valora.db`:**
    - Run `PRAGMA quick_check;` (must return `ok`) and `PRAGMA foreign_key_check;` (must return 0 rows).
    - Print a reconciliation summary comparing my Excel totals vs. the populated SQLite DB:
      - Row counts per table
      - Total income and total expenses by year
      - Latest month's Net Worth (Liquid Cash + Investments − Liabilities)
      - Any skipped or unparseable rows.
```

</details>

#### Step 3 — Load the populated `valora.db` back into Valora
1. Go back to **Vault → Data & Health → Data Migration, Import & Backup**.
2. Drag and drop your populated `valora.db` onto **`Drop valora.db here or click to load`** (or click **`load valora.db`**).
3. Valora automatically validates the SQLite header, runs `PRAGMA quick_check`, verifies all required tables, and keeps a `.bak` rollback copy of your previous database before swapping it in.

---

## 3. Verify & Protect Your Data

Once your data is loaded:

1. **Check Dashboard & Snapshots:** Confirm your latest Net Worth, monthly cash flow, and portfolio holdings match your expectations.
2. **Review Data Health:** In **Vault → Data & Health**, check the diagnostics list for any duplicate categories or uncategorized rows.
3. **Set up Sync or Backups (Recommended):**
   - Follow **[`GDRIVE_SETUP.md`](./GDRIVE_SETUP.md)** to sync `valora.db` across desktop and Android via your own Google Drive.
   - Or keep periodic local copies with **`download valora.db`** / **`aes-256 backup`** in **Vault → Data & Health**.
