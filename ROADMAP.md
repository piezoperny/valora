# Valora — Product Roadmap & Development Plan

> **Living source of truth** for Valora's future evolution.
> Pair with [`AGENTS.md`](./AGENTS.md) (auto-loaded by Antigravity on every session) so every improvement stays aligned, lean, and verified.

---

## How to Use This File with Antigravity

Start any future coding session with prompts like:
- `"Implement Phase 1 in @ROADMAP.md"` (or `"Pick up the next unchecked item in @ROADMAP.md"`)
- `"Plan and execute Phase 2 in @ROADMAP.md"`
- `"I have a new idea: <idea>. Evaluate it against @ROADMAP.md and place it in the right phase before we code."`

**Rule for Antigravity:** Whenever tasks or phases in this file are completed, check off the `[x]` items, update the phase **Status** in the overview table, and record a short entry in [Completed Milestones](#completed-milestones) before concluding the task.

---

## Product North Star

Valora is a **calm, minimalist, high-signal, offline-first personal finance PWA** (Desktop & Android), backed by local SQLite-WASM (`valora.db`) and user-owned Google Drive row-level sync.

Every future improvement must serve at least one of three goals:
1. **Faster rituals** — Near-zero friction for daily transaction logging and monthly wealth check-ins.
2. **Actionable clarity** — Clear, honest financial takeaways (like Cash Advisor's `€500`-rounded verdict) instead of noisy charts or speculative projections.
3. **Long-term reliability & maintainability** — Zero data-loss sync/backups, strict privacy mode, and clean, modular code that stays fast to evolve.

### Explicit Non-Goals (Do Not Re-Introduce)

To prevent scope creep and keep Valora focused, **do not add or re-introduce**:
- **FIRE simulators or multi-decade compound retirement calculators** — Intentionally removed (`77f5069`); leftover dead code is scheduled for full removal in Phase 1.
- **External live-quote APIs (TwelveData, Finnhub, Yahoo Finance, etc.)** — Holdings use explicit, zero-dependency manual unit prices and monthly snapshots. Do not add API-key tickers or external market-data fetchers.
- **Silent background recurring-transaction mutations** — Never auto-insert ledger rows behind the user's back; prefer 1-tap presets/templates confirmed by the user.
- **Backend servers, cloud accounts, or telemetry** — Valora remains 100% client-side (`@sqlite.org/sqlite-wasm` + user's own Google Drive).
- **Speculative clutter** — No multi-currency FX engines, dividend/fee sub-ledgers, or multi-bucket sinking funds unless explicitly promoted into a phase by the owner.

---

## Current Baseline (Post-v5 Snapshot)

- **Storage & Sync**: `SCHEMA_VERSION = 4` (`11` SQLite tables in `src/db/schema.sql.ts`), Web Worker `opfs-sahpool` + IndexedDB fallback, Google Drive row-level `ATTACH DATABASE` merger (`src/sync/sqliteRowMerger.ts`), recursive GFS backups (`30d / 24m / ∞y`) + 3-slot `pre-sync` tier (`src/backup/`).
- **Screens (`6`)**:
  - `HomeScreen` — 8 customizable widgets including `CashAdvisorWidget` (`€500`-rounded Invest / Build Cushion verdict), `SpendingPaceWidget`, `CategoriesWatchlistWidget`, `BalanceTrendWidget`, `CashFlowWidget`, `ExpensesStructureWidget`, `CreditUtilizationWidget`, `LatestTransactionsWidget`.
  - `LedgerScreen` — List/Table modes, splits, refund linking, bulk actions, Saved Views, Trash drawer, RFC-4180 CSV import/export.
  - `PortfolioScreen` — Holdings & Activity sub-tabs, hybrid snapshot + trade (`buy`/`sell`/`split`) share continuity, range-rebased Modified Dietz TWR % chart.
  - `SnapshotsMatrixScreen` — Desktop spreadsheet matrix (`1M` / `Rolling 6M` / `H1` / `H2` / `Full Year`), entity retirement lifecycle, mobile Monthly Check-In cards.
  - `InsightsScreen` — 5 focused views: `drivers` (Saved vs. Grown), `trends` (Category Breakdown + `MonthlyExpensesRecapChart`), `cashflow`, `net_worth` (`StackedNetWorthChart`), and `pivot` (`Category × Month`).
  - `VaultScreen` — Google Drive sync & KeePass setup bundle, GFS backup restore, raw `.db` / encrypted `.enc.json` / `.csv` I/O, PIN & WebAuthn lock, manual holding price overrides, theme & currency settings.

---

## Roadmap Overview

| Phase | Title | Status | Primary Outcome | Modularization Target |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1** | Purge FIRE & Live-Quote Leftovers + Doc Alignment | `DONE` | Zero dead FIRE/quote code, UI fields, or stale docs | `src/domain/analytics.ts` cleanup |
| **Phase 2** | Smart Quick-Add Memory & 1-Tap Templates | `DONE` | Instant payee->category prefill & pinned presets | `QuickAddTransactionModal.tsx`, `LedgerScreen.tsx` |
| **Phase 3** | Guided Monthly Check-In Ritual (Manual Prices) | `DONE` | 60-second month-end balance & manual ETF price update | `SnapshotsMatrixScreen.tsx` |
| **Phase 4** | Monthly & Annual Recap Digest | `DONE` | Scannable Month/Year savings, anomalies, and wealth delta | `InsightsScreen.tsx` |
| **Phase 5** | Interactive Money Flow Sankey Diagram | `DONE` | 3-column Income -> Expenses + Savings -> Categories SVG flow | `src/components/charts/MoneyFlowSankeyChart.tsx` |

*(Ongoing whenever touched: modularize `VaultScreen.tsx` and `App.tsx` into focused sub-modules.)*

---

## Detailed Phase Plans

### Phase 1 — Purge Remaining FIRE & Live-Quote Leftovers + Doc Alignment
**Status:** `DONE`

**Why:** FIRE views and live ETF quote fetching were dropped from Valora's product direction, but ~400 lines of FIRE math/types, `Quote Ticker` form inputs, legacy `localStorage` quote hydration, and `README.md` descriptions still linger in the codebase.

#### Tasks
- [x] **Remove dead FIRE domain code & settings defaults**:
  - Delete `computeFireMetrics`, `buildFireTierSummary`, `FireMetrics`, `FireCalculatorInput`, `FireTierSummary`, `CoastFireSummary`, `FireMilestone`, `FireSafeAllowance`, and `fireMonthlyTarget` / `fireDesiredWr` from `src/domain/analytics.ts`.
  - Remove `fire_monthly_target_allowance` and `fire_desired_wr` from `DEFAULT_FINANCIAL_SETTINGS` in `src/types/models.ts` (and seed defaults in `src/db/schema.sql.ts`, keeping existing DB rows harmlessly ignored).
  - Remove obsolete `computeFireMetrics` unit tests from `tests/domain/analytics.test.ts` (keep all timeline, expense breakdown, and net-worth projection tests intact) and confirm `src/components/charts/FireRingGauge.tsx` / `InvestmentProjectionChart.tsx` are absent from `src/components/charts/index.ts` and disk.
- [x] **Remove remaining live-quote & `Quote Ticker` UI/runtime leftovers**:
  - Remove the `Quote Ticker` input field from `src/components/forms/AddEtfModal.tsx` (pass `quote_ticker: ''` internally so the repository contract stays simple) and remove `quote_ticker` display fallbacks in `src/components/forms/EditEtfPositionModal.tsx` and `src/screens/VaultScreen.tsx` (show `symbol` / `exchange_label` / `asset_class` instead).
  - Update the `3. LIVE QUOTES & APPEARANCE / CURRENCY` section comment/headings in `src/screens/VaultScreen.tsx` to reflect manual holding prices & appearance.
  - Remove obsolete `valora_quote_cache_v1` / `valora_quote_provider` / `valora_quote_api_key` hydration/cleanup in `src/App.tsx`.
  - **Sync compatibility invariant**: Keep the `quote_ticker TEXT NOT NULL DEFAULT ''` column in SQLite `holdings` DDL (`SCHEMA_VERSION = 4`) untouched so existing `valora.db` files and Google Drive `sqliteRowMerger` continue syncing with zero schema migration risk.
- [x] **Align documentation with post-v5 reality**:
  - Update `README.md`: remove all mentions of `FIRE Simulator` and `TwelveData` / `Finnhub` live quotes; document `CashAdvisorWidget` (`€500`-rounded runway vs. investable surplus verdict) and the focused Insights views.
  - Fix stale `schema_version = 3` header docstrings in `src/types/models.ts`.

#### Acceptance Criteria
- `rg -i "computeFireMetrics|FireRingGauge|twelvedata|finnhub|Quote Ticker" src/ tests/ README.md` returns zero matches.
- `npm run typecheck`, `npm test`, and `npm run build` pass cleanly.

---

### Phase 2 — Effortless Daily Logging (Quick-Add Memory & 1-Tap Templates)
**Status:** `DONE`

**Why:** Daily expense entry is Valora's highest-frequency action. Typing a familiar note/merchant should immediately recall its usual category, and recurring bills/income should take 1 tap—without background auto-posting rules.

#### Tasks
- [x] **Smart payee/notes autocomplete & category memory (`src/domain/quickAddMemory.ts`)**:
  - Build a pure, fast lookup over active transactions (`deleted_at_ms === null`, excluding `split_parent`) ranking distinct recent notes/payees by recency and frequency.
  - As the user types in `QuickAddTransactionModal` `notes` (or picks a suggestion chip), offer lightweight autocomplete suggestions; selecting one pre-fills `primary_category`, `secondary_category`, `category_id`, and `txType` (only if the user hasn't manually locked a category yet, or smoothly updates it on explicit selection).
- [x] **Pinned 1-Tap Transaction Templates**:
  - Allow saving/pinning frequent transactions (e.g., *Groceries*, *Rent*, *Coffee*, *Salary*, *Gym*—with optional pre-filled amount, category, type, and note) stored in `financial_settings` (`quick_add_templates_json`) so presets sync across Desktop & Android via Google Drive without a schema bump.
  - Render a compact horizontal 1-tap preset strip at the top of `QuickAddTransactionModal` (`create` mode): tapping a template pre-fills the form (and focuses `amount` if amount is blank, or enables instant 1-tap save if amount is pre-set).
  - Add *"Save as template"* toggle/action in Quick-Add or Ledger row actions, plus simple reorder/delete management.
- [x] **Boy-Scout Modularization (`QuickAddTransactionModal` & `LedgerScreen`)**:
  - Split `src/components/forms/QuickAddTransactionModal.tsx` (~1,450 lines) into focused subcomponents (`src/components/forms/quick-add/{QuickAddTemplatesStrip,QuickAddCategoryPicker,QuickAddSplitEditor,QuickAddNumpad}.tsx`).
  - Extract cohesive slices from `src/screens/LedgerScreen.tsx` (~1,960 lines) if touched (e.g., `LedgerRowActions.tsx`).
- [x] **Tests**:
  - Unit tests in `tests/domain/quickAddMemory.test.ts` + component workflow tests in `tests/importers/quickAddModal.test.tsx`.

#### Acceptance Criteria
- Typing 2+ characters of a previously logged note surfaces instant suggestions and pre-fills its last-used category.
- Pinned templates sync via `financial_settings`, respect `privacyMask` where amounts appear, and work identically on Desktop (`>= 1024px`) and Mobile (`< 1024px`).

---

### Phase 3 — Guided Monthly Check-In Ritual (Fast Manual Prices)
**Status:** `DONE`

**Why:** Updating month-end cash balances and manual ETF unit prices should feel like a calm 60-second ritual—pre-filling what didn't change, highlighting what still needs a fresh number, and saving atomically.

#### Tasks
- [x] **Pure Check-In Preparation Helper (`src/domain/monthlyCheckIn.ts`)**:
  - Given `targetYearMonth`, active `accounts`, active `holdings`, `accountSnapshots`, `holdingSnapshots`, and `holdingTrades`, compute the check-in checklist:
    - Pre-fill each active account's draft balance from the latest prior month snapshot (marking whether `targetYearMonth` is already recorded vs. carried forward).
    - Pre-fill each active holding's effective shares (trade-derived via `getHoldingSharesAtMonth` when trade-tracked, otherwise prior snapshot shares) and latest known manual `unitPrice`, clearly flagging holdings whose price hasn't been updated for `targetYearMonth`.
    - Compute live preview totals (`Total Net Worth`, `Liquid Cash`, `Investments`, `Liabilities`, and month-over-month delta vs. prior month) as numbers are edited.
- [x] **Guided Check-In UI Flow (Desktop & Mobile)**:
  - Surface a subtle, dismissible *"Monthly check-in for `<Month>`"* prompt on `HomeScreen` / `SnapshotsMatrixScreen` when the current (or just-ended) month has missing active account/holding snapshots.
  - Upgrade the Monthly Check-In modal/sheet so the user can step through or batch-edit all active accounts & holdings in one clean keyboard-navigable list (`Enter` / `Tab` advances to next field, expression calculator supported, zero external quote buttons), and commit in one atomic `onSaveBatchCheckIn` call.
  - Ensure `PortfolioScreen` also exposes a fast, 1-click inline manual price update popover/modal for the current month so updating an ETF price never requires visiting `VaultScreen`.
- [x] **Boy-Scout Modularization (`SnapshotsMatrixScreen`)**:
  - Decompose `src/screens/SnapshotsMatrixScreen.tsx` (~2,780 lines) into focused modules (`src/components/snapshots/{GuidedCheckInModal,MonthlyCheckInBanner}.tsx`).
- [x] **Tests**:
  - Unit tests in `tests/domain/monthlyCheckIn.test.ts` (retired entities excluded, trade-derived shares read-only, carry-forward vs. confirmed state) + UI tests in `tests/dashboard/snapshotsMatrix.test.tsx`.

#### Acceptance Criteria
- Completing a full month-end check-in for all active accounts and ETFs takes a single guided screen and one atomic save, strictly locked when `privacyMask` is active (with *Reveal to edit*).
- `SnapshotsMatrixScreen.tsx` is modularized and shrinks cleanly as check-in modules are extracted.

---

### Phase 4 — Monthly & Annual Recap Digest
**Status:** `DONE`

**Why:** Raw charts require manual interpretation. Summarizing key monthly and annual shifts in plain, deterministic cards turns historical data into immediate awareness without adding extra category configuration.

#### Tasks
- [x] **Plain-Language Monthly & Annual Recap Digest (`src/domain/recapDigest.ts`)**:
  - Pure deterministic recap engine computing high-signal facts for a selected Month (`YYYY-MM`) or Year (`YYYY`):
    - Net savings & savings rate vs. trailing 6–12 month (or prior-year) baseline.
    - Top 2–3 notable category anomalies (significant `€` and `%` spike or drop vs. baseline, filtering noise `< €25` or `< 20%`).
    - Wealth delta breakdown (`Saved` from cashflow vs. `Market / Asset Growth` from `computeNetWorthDrivers`).
    - Top 3 expense categories by spend and share.
- [x] **Modular Recap View (`src/components/insights/RecapDigestView.tsx`)**:
  - Default/first tab in `InsightsScreen` with Month/Year toggle, period stepper defaulting to latest month/year with transactions, subtle `"In progress"` pill for current period, and strict `TabularAmount` + `privacyMask`.
- [x] **Tests**:
  - Unit tests in `tests/domain/recapDigest.test.ts` (including `realisticDataset` invariants) + UI tests in `tests/dashboard/recapDigestView.test.tsx`.

#### Acceptance Criteria
- Opening `Insights` immediately presents a calm, scannable Monthly/Annual Recap with zero extra configuration and full `privacyMask` compliance.

---

## Icebox (Explicitly Parked — Do Not Build Unless Promoted)

Ideas intentionally kept out of active phases to protect Valora's minimalism:
- Portfolio target allocation `%` weights & buy-only rebalance calculator
- Fixed vs. Flexible expense category classification
- Chart / Pivot cell click-through drill-down to filtered Ledger views
- Bank CSV saved mapping profiles & keyword auto-categorization rules
- Multi-currency FX conversion for non-base accounts/holdings
- Vault data-health / orphan diagnostics card
- Dividend & broker-fee fields on portfolio activity

---

## Completed Milestones

- **Baseline (through v5)** — SQLite-WASM v4 schema (`11` tables), Google Drive row-level Smart Merge + GFS & `pre-sync` backups, Botanical Pine & Apple-Satin adaptive PWA, simplified `CashAdvisorWidget` (`€500`-rounded verdict), `MonthlyExpensesRecapChart`, removal of legacy Contributions / Investment Projection / FIRE views, and 10k-row `<10ms` `normalizeLedger` performance.
- **Phase 1 — Purge FIRE & Live-Quote Leftovers + Doc Alignment** — Deleted dead FIRE/compound-projection domain math, types, defaults, and tests; removed `Quote Ticker` input, `quote_ticker` UI fallbacks, and legacy `localStorage` quote cache hydration (preserving SQLite `holdings.quote_ticker` for sync compatibility); aligned `README.md` and `models.ts` docstrings with post-v5 reality.
- **Phase 2 — Effortless Daily Logging (Quick-Add Memory & 1-Tap Templates)** — Added `src/domain/quickAddMemory.ts` (privacy-safe payee/note memory + synced `quick_add_templates_json` presets), moved Notes above Category with smart autocomplete/auto-prefill, added 1-tap template strip + inline Pin/Manage + Ledger row Pin action, and extracted 5 Quick-Add subcomponents + `LedgerRowActions.tsx` (`QuickAddTransactionModal.tsx`: `1,453 -> 1,203` lines, `LedgerScreen.tsx`: `1,963 -> 1,947` lines).
- **Phase 3 — Guided Monthly Check-In Ritual (Fast Manual Prices)** — Added `src/domain/monthlyCheckIn.ts` (checklist status, carried-forward detection, trade-derived shares, expression-capable live Net Worth + MoM Δ totals), extracted `GuidedCheckInModal.tsx` and `MonthlyCheckInBanner.tsx` (month-scoped dismiss + 1-click launch from `HomeScreen` & `SnapshotsMatrixScreen`, shrinking `SnapshotsMatrixScreen.tsx` by ~180 lines).
- **Phase 4 — Monthly & Annual Recap Digest** — Added `src/domain/recapDigest.ts` and modular `RecapDigestView.tsx` as the default `InsightsScreen` tab (Month/Year toggle, savings rate vs. baseline, top 3 category spikes/drops filtering `< €25` noise, Saved vs. Grown wealth delta, Top 3 expense categories, and full `privacyMask` support).
- **Phase 5 — Interactive Money Flow Sankey Diagram** — Added zero-dependency `src/domain/sankey.ts` (3-column `Income -> Expenses + Savings -> Expense Categories + Invested (ETFs) + Kept in cash`, `computePeriodInvestedAmount` with buy/sell netting and share-delta fallback, deficit `From savings` balancing, expandable `Other (N)` tail grouping, collision-free label spacing) and `MoneyFlowSankeyChart.tsx` inside `Insights → Cash & Money Flow` with `Sankey | Donut` toggle, `Year` / `Month` / `All Time` period selector, responsive 1:1 mobile SVG layout (`< 520px`), hover/tap path highlighting (`% of savings` readout + cash-buffer pill), realistic dataset invariants, and strict `privacyMask`.
- **Home Net Worth Breakdown Sheet & Insights Consolidation** — Extracted `src/components/dashboard/NetWorthBreakdownSheet.tsx` combining **Asset Class** (`StackedNetWorthChart` + 4 KPIs) and **Saved vs. Grown** (`NetWorthDriversChart` + 4 KPIs, `12M / 24M / All`, `Monthly / Quarterly / Yearly`, conditional portfolio filter when 2+ groups exist), triggered from `BalanceTrendWidget` via a subtle `Layers` icon pill or tapping the hero net worth amount; removed redundant `Drivers` and `Net Worth` tabs from `InsightsScreen.tsx` (shrinking it by ~368 lines) so the remaining 4 tabs (**Recap | Trends | Cash Flow | Pivot**) fit on one mobile row with zero scrolling.
