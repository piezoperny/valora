# Valora — Offline-First Personal Finance PWA

**Valora** is an open-source, offline-first personal finance **Progressive Web App (PWA)** for **Desktop browsers and Android**, backed by a canonical **`valora.db` SQLite 3** database in your browser (OPFS / IndexedDB) and synced to your own **Google Drive** via smart row-level SQLite merging.

---

## Key Features

- **Offline-First SQLite-WASM (`valora.db`)**: Runs `@sqlite.org/sqlite-wasm` in a dedicated Web Worker using `opfs-sahpool` (with automatic IndexedDB fallback) — zero backend server, zero COOP/COEP headers required, works in Airplane Mode via Workbox precaching.
- **Botanical Pine & Apple-Satin Adaptive PWA**:
  - Custom Apple-satin folded-V icon crafted for **Samsung One UI / Android adaptive masks** (`icon-maskable-512.png`, `apple-touch-icon.png`), with WCAG AA+ dark-mode pine contrast and native dark-mode form controls.
  - **Desktop (`>= 1024px`)**: Collapsible sidebar with live wealth tree, keyboard shortcuts (`N` Quick-Add, `/` search), Privacy Mode (`privacyMask`), and a full **Jan–Dec / H1–H2 Spreadsheet Year Matrix** with inline-editable ETF & Cash Account cells.
  - **Mobile / Android (`< 1024px`)**: Clean bottom tab bar, contextual header quick-add actions (`+ Add transaction`, `+ Log trade`), compact `Filters` bottom sheet on Transactions, touch-scrubbable charts, and guided **Monthly Check-In** cards.
  - **Minimalist Dark-Mode Surface Hierarchy**: 3-tier charcoal surfaces (`#111312` / `#1A1D1B` / `#232724`) with subtle `rgba(255,255,255,0.04)` borders and `0.07` top-edge highlights, `tabular-nums` alignment with muted decimal cents, and a harmonized emerald, desaturated slate-blue (`#6089A8`), and coral chart palette.
- **Portfolio & Hybrid Trade Ledger**:
  - Track ETF/stock holdings via monthly snapshots and/or logged buy/sell/split trades with hybrid continuity, Modified Dietz TWR %, and BG Saxo-inspired `Return %` performance chart.
- **Insights & FIRE Analytics**:
  - Interactive Net Worth scrub chart (`6M`, `1Y`, `ALL`, `+1Y Runway`), Net Worth Drivers (`Saved vs Grown`), Stacked Wealth breakdown, and Cash & Money Flow (`YYYY-MM`, `YYYY`, `ALL`).
  - Monthly Category Pivot Matrix (`Category × Month`), Spending Pace, Categories Watchlist, and live **FIRE Simulator** (Lean / Regular / Fat FIRE + multi-horizon projection).
- **Google Drive Smart Row-Level Sync**:
  - Client-side Google Identity Services (`drive.file` scope) + Google Picker API (see [`GDRIVE_SETUP.md`](./GDRIVE_SETUP.md))
  - In-place `PATCH` updates by `fileId` to preserve Google Drive Version History + `transactions.csv` mirror
  - Automatic row-by-row `ATTACH DATABASE` merge with topological FK ordering, secondary-key conflict handling, and side-by-side Conflict Resolution modal
- **Recursive GFS Backups & Portable Export**:
  - Automatic local Grandfather-Father-Son backups (OPFS / IndexedDB: 30 daily, 24 monthly, unlimited yearly) + Google Drive mirroring
  - Direct `valora.db` load/download (with SQLite integrity check & rollback) and RFC-4180 / formula-injection-safe `transactions.csv` import & export
- **Live ETF Quotes**: Optional **TwelveData** or **Finnhub** API key stored strictly in `localStorage` (never in `valora.db`), plus manual unit price override anytime.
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
