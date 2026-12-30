<div align="center">
  <img src="public/icon-512.png" alt="valora logo" width="88" height="88" />
  <h1>valora</h1>
  <p>
    <em>calm, offline-first personal finance — backed by local sqlite and your own google drive.</em>
  </p>

  <p>
    <a href="https://piezoperny.github.io/valora/">
      <img src="https://img.shields.io/badge/open_live_pwa-2D7A59?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Open Live PWA" />
    </a>
    <a href="https://github.com/piezoperny/valora/actions/workflows/deploy-pwa.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/piezoperny/valora/deploy-pwa.yml?branch=main&style=for-the-badge&label=build&color=2D7A59" alt="Build Status" />
    </a>
    <img src="https://img.shields.io/badge/sqlite--wasm-opfs-1A1D1B?style=for-the-badge&logo=sqlite&logoColor=4EB889" alt="SQLite-WASM OPFS" />
    <img src="https://img.shields.io/badge/react_19-typescript-1A1D1B?style=for-the-badge&logo=react&logoColor=4EB889" alt="React 19 & TypeScript" />
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/license-MIT-1A1D1B?style=for-the-badge" alt="MIT License" />
    </a>
  </p>
</div>

---

**valora** is a minimalist, zero-backend personal finance **Progressive Web App (PWA)** for desktop and Android. Every transaction, account balance, ETF trade, and monthly snapshot lives in a single portable **`valora.db` SQLite 3** file right inside your browser — fast in airplane mode, private by default, and optionally synced across your devices through your own Google Drive.

<p align="center">
  <img src="docs/screenshots/dashboard-desktop.webp" alt="valora dark-mode desktop dashboard" width="100%" />
</p>

---

## inside valora

<table>
  <tr>
    <td width="66%" valign="top">
      <img src="docs/screenshots/transactions-ledger.webp" alt="transactions ledger" width="100%" />
      <p align="center"><sub><strong>transactions ledger</strong> — instant search (<code>/</code>), splits, linked refunds, inline category edits, saved views, and 1-tap undo.</sub></p>
    </td>
    <td width="34%" valign="top">
      <img src="docs/screenshots/dashboard-mobile.webp" alt="mobile dashboard" width="100%" />
      <p align="center"><sub><strong>mobile pwa</strong> — thumb-friendly bottom nav, quick-add templates, and touch-scrubbed charts.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/portfolio.webp" alt="portfolio holdings and TWR performance" width="100%" />
      <p align="center"><sub><strong>portfolio</strong> — hybrid snapshot + trade continuity, range-rebased Modified Dietz TWR %, and manual unit prices (zero API keys).</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/analytics-sankey.webp" alt="money flow sankey diagram" width="100%" />
      <p align="center"><sub><strong>analytics &amp; money flow</strong> — interactive 3-column Sankey (income → expenses &amp; savings → ETFs &amp; cash), recap digest, trends, and monthly pivot.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/screenshots/vault-sync.webp" alt="vault and google drive sync" width="100%" />
      <p align="center"><sub><strong>vault &amp; sync</strong> — Google Drive row-level SQLite merge, KeePass setup bundle, recursive GFS backups, data health diagnostics, and storage compaction.</sub></p>
    </td>
  </tr>
</table>

---

## getting started

### 1. open the live app
Head to **[piezoperny.github.io/valora](https://piezoperny.github.io/valora/)**. No account, no sign-up, and no server — your local `valora.db` initializes immediately inside your browser.

### 2. install as an app (optional, recommended)
- **Android (Chrome / Samsung Internet):** Tap the browser menu (`⋮`) → **Add to Home screen** / **Install app** for the full-screen adaptive-icon PWA experience.
- **Desktop (Chrome / Edge / Brave):** Click the install icon in the address bar to launch valora in its own standalone window with offline caching.

### 3. log your first transaction
- Tap **`+ add transaction`** (or press **`N`** on desktop).
- Type a note or merchant — valora remembers your usual category automatically, supports quick math expressions (`12.50 + 4.20`), and lets you pin recurring bills as **1-tap templates**.
- Need to bring in history? Open **transactions → import csv** for RFC-4180 bank CSV import with automatic date inference and duplicate detection.

### 4. run your first monthly snapshot
- Open **snapshots** and add your cash accounts, cards, or ETF holdings.
- At month-end, tap **monthly check-in** to review pre-filled balances, enter fresh manual ETF unit prices, preview your net worth delta, and save everything in one atomic commit.
- Back on **dashboard**, the **Cash Advisor** widget translates your runway and cash cushion into a calm, `€500`-rounded invest-or-save verdict.

### 5. enable google drive sync (optional)
Want the same `valora.db` on both laptop and phone? Follow the beginner-friendly, step-by-step guide in **[`GDRIVE_SETUP.md`](./GDRIVE_SETUP.md)** to create your free personal Google Cloud keys and connect using **Manual Keys** (no KeePass required) via the narrow `drive.file` scope. Once linked, you can copy a 1-paste setup bundle into any password manager or note to pair a second device in seconds.

---

## first-time database setup & excel migration

Setting up `valora.db` for the first time — or migrating years of history from an existing Excel spreadsheet — takes only a few minutes. See the full illustrated walkthrough in **[`DATABASE_SETUP.md`](./DATABASE_SETUP.md)** (covers starting fresh, bank CSV import, and full Excel migration).

### quick overview: migrating an excel workbook with gemini

If you already track transactions, monthly account balances, and ETF holdings in Excel, the easiest way to populate `valora.db` is the **blank-database workflow**:

1. **Open valora** and go to **Vault → Data & Health → Data Migration, Import & Backup**.
2. Click **`download valora.db`** to export a fresh, empty SQLite file with the exact schema and default categories already initialized.
3. Open a chat with **Gemini**, attach both your **Excel file (`.xlsx`)** and the **blank `valora.db`**, and paste the prompt below. *(Prefer not to upload real numbers? Paste only your sheet names, column headers, and 2–3 fake rows and ask Gemini for the local Python script instead.)*
4. Drag and drop the populated `valora.db` back onto **`Drop valora.db here or click to load`** (or click **`load valora.db`**). Valora validates it with `PRAGMA quick_check` and automatically keeps a `.bak` rollback copy.

<p align="center">
  <img src="docs/screenshots/setup-vault-data-health.webp" alt="Vault Data & Health screen showing Download valora.db and Load valora.db" width="100%" />
</p>

<details>
<summary><strong>click to expand: ready-to-copy gemini prompt (excel → <code>valora.db</code>)</strong></summary>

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

---

## architecture & privacy

- **100% client-side & offline-first** — Runs `@sqlite.org/sqlite-wasm` in a dedicated Web Worker backed by **OPFS (`opfs-sahpool`)** with automatic **IndexedDB** fallback, `.bak` corruption recovery, and graceful multi-tab lock detection. Zero backend servers, zero telemetry, zero external quote APIs.
- **built for a decade of data** — Lean 4 KB SQLite pages (`160 KB` blank footprint), focused composite indexes, prepared-statement batch execution, `PRAGMA optimize` + on-demand `VACUUM` compaction in Vault, lazy-loaded screens/modals, and `useDeferredValue` filtering keep queries, analytics, and sync merges snappy past **25,000+ transactions and 120 monthly snapshots**.
- **smart row-level sync & versioned backups** — Syncs `valora.db` in place on Google Drive (preserving Drive Version History) via `ATTACH DATABASE` row-level LWW merging with topological FK ordering and a side-by-side conflict resolver. Automatic local & Drive **Grandfather-Father-Son** backups (`30` daily, `24` monthly, `∞` yearly) plus a rolling `3`-slot `pre-sync` safety net tag every backup with the app version (e.g. `valora-2026-12-30-v1.1.0.db`) so same-day upgrades never overwrite prior-version snapshots.
- **strict privacy mode & local lock** — Press **`P`** (or tap the eye icon) to mask all balances, percentages, chart axes, and lock inline editors behind *Reveal to edit*. Optional **PBKDF2-SHA256 PIN**, **WebAuthn** biometric unlock, and **AES-256-GCM** encrypted JSON export.

---

## local development

```bash
npm ci
npm run dev        # start local vite dev server (http://localhost:5173)
npm run typecheck  # strict typescript check
npm test           # run vitest suite (including 10-year 25k-row stress benchmark)
npm run build      # build production pwa + workbox precache into dist/
```

### regenerating readme screenshots
Screenshots in `docs/screenshots/` are generated exclusively from the synthetic demo fixture in [`tests/fixtures/realisticDataset.ts`](./tests/fixtures/realisticDataset.ts) (never personal data) with dark mode forced at 2× DPI:

```bash
npm run build
python3 scripts/capture-readme-screenshots.py
```

Every push to `main` runs `typecheck`, `test`, and `build` via [`.github/workflows/deploy-pwa.yml`](./.github/workflows/deploy-pwa.yml) and deploys `dist/` to GitHub Pages.

---

## license

[MIT](./LICENSE)
