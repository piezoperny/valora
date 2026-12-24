# Valora — Offline-First Personal Finance PWA

**Valora** is an open-source, offline-first personal finance **Progressive Web App (PWA)** for **Desktop browsers and Android**, backed by a canonical **`valora.db` SQLite 3** database in your browser (OPFS / IndexedDB) and synced to your own **Google Drive** via smart row-level SQLite merging.

---

## Key Features

- **Offline-First SQLite-WASM (`valora.db`)**: Runs `@sqlite.org/sqlite-wasm` in a dedicated Web Worker using `opfs-sahpool` (with automatic IndexedDB fallback and `.bak` corruption recovery) — zero backend server, zero COOP/COEP headers required, works in Airplane Mode via Workbox precaching with lazy-loaded heavy screens and zero dark-mode FOUC.
- **Botanical Pine & Apple-Satin Adaptive PWA**:
  - Custom Apple-satin folded-V icon crafted for **Samsung One UI / Android adaptive masks** (`icon-maskable-512.png`, `apple-touch-icon.png`), with WCAG AA+ dark-mode pine contrast and native dark-mode form controls.
  - **Desktop (`>= 1024px`)**: Collapsible sidebar with live wealth tree, keyboard shortcuts (`N` Quick-Add, `/` search, `1`–`6` tab switch, `P` Privacy Mode, `?` shortcuts cheat-sheet), strict **Privacy Mode** (locks inline/check-in/widget monetary editing with one-click *Reveal to edit* and masks chart ticks, percentages, and Pivot heatmaps/deltas), a full **Jan–Dec / H1–H2 Spreadsheet Year Matrix** (with sticky header), and a keyboard-first **Guided Monthly Check-In** ritual (with `Updated`/`Carried`/`Missing` status badges, expression inputs, and live Net Worth + MoM Δ preview).
  - **Mobile / Android (`< 1024px`)**: Clean bottom tab bar, persistent global header Quick-Add (`+`) button across all tabs with smart payee/note category memory, synced 1-tap pinned templates, and **Save & another** multi-receipt logging, compact `Filters` bottom sheet with removable active filter pills, overflow row actions & inline quick-category editing on Transactions, actionable **Undo** toasts, custom calendar date picker across forms & filters, unified touch-drag scrubbing across all charts, smart expression amount input (`(...)`, `×`, `÷`, `−`), safe-area-aware focus-trapped modals/sheets, calm surface-matched loading skeletons, and guided **Monthly Check-In** cards.
  - **Minimalist Dark-Mode Surface Hierarchy**: 3-tier charcoal surfaces (`#111312` / `#1A1D1B` / `#232724`) with subtle `rgba(255,255,255,0.04)` borders and `0.07` top-edge highlights, `tabular-nums` alignment with muted decimal cents, and a harmonized emerald, desaturated slate-blue (`#6089A8`), and coral chart palette.
- **Portfolio & Hybrid Trade Ledger**:
  - Track ETF/stock holdings via monthly snapshots and/or logged buy/sell/split trades with hybrid continuity, prior month-end `0%` range-anchored Modified Dietz TWR % (`3M`, `6M`, `YTD`, `1Y`, `ALL`), a BG Saxo-inspired `Return %` performance chart, and explicit **manual unit prices** (with 1-click inline price updates & last-updated month hints; zero external quote API dependencies).
- **Dashboard & Focused Insights**:
  - Customizable Dashboard featuring a 1-tap **Today** period reset pill, **Cash Advisor** widget (`€500`-rounded emergency runway vs. investable cash verdict), **Balance Trend** with a 1-tap **Net Worth Breakdown** sheet (**Asset Class** stacked history + **Saved vs. Grown** drivers), Spending Pace, Categories Watchlist, Credit Utilization, Cash Flow, Expenses Structure, and tap-to-edit **Latest Transactions**.
  - 4 focused **Insights** views (fitting on a single mobile row with zero scroll) with interactive click-through **Ledger drill-downs** (and a 1-tap **Back to Insights** return pill): **Recap Digest** (scannable Month/Year savings rate vs. baseline, clickable notable category spikes/drops, Saved-vs-Grown wealth delta, and Top 3 expense categories), **Trends & Monthly Expenses Recap** (stacked category breakdown + monthly recap chart), **Cash & Money Flow** (historical cashflow bars + interactive 3-column **Money Flow Sankey** & Donut toggle across `YYYY-MM`, `YYYY`, and `ALL`), and a category-filterable **Monthly Pivot Matrix** (`Category × Month` cells + row/column totals).
- **Google Drive Smart Row-Level Sync**:
  - Client-side Google Identity Services (`drive.file` scope) + Google Picker API (see [`GDRIVE_SETUP.md`](./GDRIVE_SETUP.md))
  - In-place `PATCH` updates by `fileId` to preserve Google Drive Version History + `transactions.csv` mirror
  - Automatic row-by-row `ATTACH DATABASE` merge with topological FK ordering, offline multi-device edit reconciliation, concurrent-edit pull protection, secondary-key conflict handling, side-by-side Conflict Resolution modal, and automatic sync pause with a **Push to Drive / Unlink / Resume** banner after backup restore or `.db` import
- **Recursive GFS & Pre-Sync Backups, Data Health & Portable Export**:
  - Tabbed **Vault** (**Sync & Backups | Data & Health | Preferences | Entities**) with a compact Sync & Health status strip, pure **Data-Health Diagnostics** (uncategorized/orphan categories, mismatched splits, orphan refunds, potential duplicates, missing current-month snapshots, old Trash `> 30d`), and guided cleanup tools (**Purge Old Trash**, same-type **Merge Categories**) backed by automatic local safety backups
  - Automatic local Grandfather-Father-Son backups (OPFS / metadata-indexed IndexedDB: 30 daily, 24 monthly, unlimited yearly) plus a dedicated rolling 3-slot `pre-sync` tier and Google Drive mirroring
  - Direct `valora.db` load/download (with SQLite integrity check & rollback) and RFC-4180 / formula-injection-safe `transactions.csv` import & export (with column-wide MDY/DMY date inference and accounting-negative parsing)
- **Local Security**: Optional PBKDF2-SHA256 device PIN lock, verified **WebAuthn** biometric unlock (Android fingerprint / Touch ID / Windows Hello), and **AES-256-GCM** passphrase-encrypted JSON backup export/import (including full trade history).

---

## Development & Verification

```bash
npm ci
npm run dev        # Start local Vite dev server (http://localhost:5173)
npm run typecheck  # TypeScript check
npm test           # Run Vitest suite
npm run build      # Build production PWA + Workbox precache into dist/
```

Every push to `main` runs `typecheck`, `test`, and `build` via [`.github/workflows/deploy-pwa.yml`](./.github/workflows/deploy-pwa.yml) and deploys `dist/` to GitHub Pages.

---

## License

[MIT](./LICENSE)
