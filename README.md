# Valora

An open-source, lightweight, cute/minimalistic native Android app for tracking **Net Worth, Expenses, Cashflow, and ETFs** — inspired by Trade Republic, Google Material 3 Expressive, and spreadsheet-first personal finance.

## Features
- **Home (Net Worth & Pulse)**: Hero Net Worth with MoM & YoY %, interactive scrubbable chart with `+1Y Runway` projection, Stocks vs. Liquidity split, ETF holdings with optional one-tap Yahoo Finance price refresh, and Monthly Check-In.
- **Ledger**: Fast transaction logging (Withdrawal / Deposit), two-level Primary + Secondary categories, search, month & category filters, and monthly savings rate.
- **Insights**: Expenses Breakdown (by month or full year) with pastel Donut chart & subcategory drilldown, Monthly Cashflow & 12M Moving Average Expenses, and 18M average burn & 1-Year No-Income Runway forecast.
- **Readable SQLite (`valora.db`)**: Standard unencrypted SQLite database with clean snake_case tables (`categories`, `transactions`, `accounts`, `etf_holdings`, `monthly_snapshots`, `account_snapshots`, `etf_snapshots`).
- **Vault & Sync**:
  - One-time `mpnwt.xlsx` Excel importer
  - Visible Google Drive `Valora/` folder two-way sync (`valora.db` + `transactions.csv` mirror, WAL-safe checkpoint, conflict prompt, optional WorkManager auto-push) — see [GDRIVE_SETUP.md](GDRIVE_SETUP.md)
  - Local SAF `.db` export/import, formula-safe CSV export, and optional AES-256-GCM passphrase-encrypted JSON backup
  - Optional on-device PBKDF2 PIN & Biometric lock

## License
MIT — see [LICENSE](LICENSE).
