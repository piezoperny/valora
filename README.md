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
Want the same `valora.db` on both laptop and phone? Follow the short guide in **[`GDRIVE_SETUP.md`](./GDRIVE_SETUP.md)** to connect your own Google Drive using the narrow `drive.file` scope. Once linked, you can export a **KeePass setup bundle** to pair another device in seconds.

---

## architecture & privacy

- **100% client-side & offline-first** — Runs `@sqlite.org/sqlite-wasm` in a dedicated Web Worker backed by **OPFS (`opfs-sahpool`)** with automatic **IndexedDB** fallback, `.bak` corruption recovery, and graceful multi-tab lock detection. Zero backend servers, zero telemetry, zero external quote APIs.
- **built for a decade of data** — Composite SQLite indexes, prepared-statement batch execution, `PRAGMA optimize` + on-demand `VACUUM` compaction in Vault, lazy-loaded screens/modals, and `useDeferredValue` filtering keep queries, analytics, and sync merges snappy past **25,000+ transactions and 120 monthly snapshots**.
- **smart row-level sync & backups** — Syncs `valora.db` in place on Google Drive (preserving Drive Version History) via `ATTACH DATABASE` row-level LWW merging with topological FK ordering and a side-by-side conflict resolver. Automatic local **Grandfather-Father-Son** backups (`30` daily, `24` monthly, `∞` yearly) plus a rolling `3`-slot `pre-sync` safety net.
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
