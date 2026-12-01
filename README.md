# Valora — Offline-First Personal Finance PWA

**Valora** is an open-source, offline-first personal finance **Progressive Web App (PWA)** for **Desktop browsers and Android**, backed by a canonical **`valora.db` SQLite 3** database in your browser (OPFS / IndexedDB) and synced to your own **Google Drive** via smart row-level SQLite merging.

---

## Key Features

- **Offline-First SQLite-WASM (`valora.db`)**: Runs `@sqlite.org/sqlite-wasm` in a dedicated Web Worker using `opfs-sahpool` (with automatic IndexedDB fallback) — zero backend server, zero COOP/COEP headers required, works in Airplane Mode via Workbox precaching.
- **Desktop Spreadsheet Year Matrix + Mobile Check-In**:
  - **Desktop (`>= 1024px`)**: Left navigation rail, keyboard shortcuts (`N` Quick-Add, `/` search), and a full **Jan–Dec Spreadsheet Year Matrix** with inline-editable ETF & Cash Account cells and live `NW`, `NW Change`, `Change %`, `Stocks`, `Liquidity`, `Income`, `Expenses`, `Saving`, and `Saving %` rows.
  - **Mobile / Android (`< 1024px`)**: Floating M3 Expressive bottom pill navigation, tactile `+` Quick-Add FAB with numpad, and guided **Monthly Check-In** cards.
- **Insights & FIRE Analytics**:
  - Interactive Net Worth scrub chart (`6M`, `1Y`, `ALL`, `+1Y Runway`)
  - Expenses Breakdown (`YYYY-MM`, `YYYY`, `ALL`) with Donut chart & Primary → Secondary drilldown
  - Monthly Category Recap Matrix (`Category × Month`)
  - 12M Moving Average, 18M Burn Rate & 1Y No-Income Runway, and live **FIRE Simulator**
- **Google Drive Smart Row-Level Sync**:
  - Client-side Google Identity Services (`drive.file` scope) + Google Picker API (see [`GDRIVE_SETUP.md`](./GDRIVE_SETUP.md))
  - In-place `PATCH` updates by `fileId` to preserve Google Drive Version History + `transactions.csv` mirror
  - Automatic row-by-row `ATTACH DATABASE` merge with side-by-side Conflict Resolution modal
- **Workbook Migration (`mpnwt.xlsx` → `valora.db`)**:
  - **In-app drag-and-drop** importer in **Vault** (`fflate` + `DOMParser`, deterministic UUIDv5 — idempotent re-imports)
  - **Standalone Python 3 CLI** (`scripts/migrate_mpnwt_to_sqlite.py`, zero third-party dependencies):
    ```bash
    python3 scripts/migrate_mpnwt_to_sqlite.py /path/to/mpnwt.xlsx ./valora.db
    ```
  - Formula-injection-safe `transactions.csv` export and raw `valora.db` download/load
- **Live ETF Quotes**: Optional **TwelveData** or **Finnhub** API key stored strictly in `localStorage` (never in `valora.db`), plus manual unit price override anytime.
- **Local Security**: Optional PBKDF2-SHA256 device PIN lock, **WebAuthn** biometric unlock (Android fingerprint / Touch ID / Windows Hello), and **AES-256-GCM** passphrase-encrypted JSON backup export/import.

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
