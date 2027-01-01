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
| **Phase 6** | Daily Logging, Undo & Ledger Ergonomics | `DONE` | Actionable Undo toasts, faster Quick-Add, calmer mobile rows, inline category edit | `ToastHost.tsx`, `LedgerScreen.tsx`, `LedgerRowActions.tsx` |
| **Phase 7** | Vault Overhaul, Sync Clarity & Data Health | `DONE` | Tabbed Vault IA, clearer Sync status & conflict UX, Data-Health & Cleanup tools | Split `VaultScreen.tsx` into `< 450`-line tab modules + `src/domain/dataHealth.ts` |
| **Phase 8** | Interactive Cross-App Drill-Downs | `DONE` | 1-click drill-down from Insights (Pivot, Recap, Sankey, Trends) to filtered Ledger + Back pill | `App.tsx` filter handoff, `LedgerScreen.tsx`, `InsightsScreen.tsx` |
| **Phase 9** | Cross-App Craft, Privacy Audit & Ergonomics | `DONE` | Focus traps & stacked-`Escape` fix, privacy leak sweep, unified scrubbing, shortcuts & skeletons | `BottomSheetOrModal.tsx`, `App.tsx`, `PortfolioScreen.tsx`, `SnapshotsMatrixScreen.tsx` |
| **Phase 10** | Visual Polish, Chart Craft & Mobile Ergonomics | `DONE` | Sticky Quick-Add footer, Ledger badge & mobile row fixes, unified chart colors & gridlines, dark-mode button harmony, PWA font cache | `QuickAddTransactionModal.tsx`, `LedgerScreen.tsx`, `CashflowBarChart.tsx`, `CategoryDonutChart.tsx`, `VaultScreen.tsx` |

*(Ongoing whenever touched: modularize remaining monoliths into focused `< 500`-line sub-modules.)*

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

### Phase 6 — Daily Logging, Undo & Ledger Ergonomics
**Status:** `DONE`

**Why:** Daily transaction logging and reviewing the Ledger are Valora's highest-frequency interactions. Adding instant Undo feedback, calmer mobile rows, removable filter pills, and faster Quick-Add actions removes everyday friction without adding complexity.

#### Tasks
- [x] **Global Undo Toast / Snackbar (`src/components/ui/ToastHost.tsx`)**:
  - Lightweight, accessible toast/snackbar system positioned above the mobile bottom bar (respecting `env(safe-area-inset-bottom)`), supporting 1-tap `Undo` on single/bulk soft-delete, bulk category/exclusion edits, and subtle confirmation feedback on Quick-Add save/duplicate/template pin.
- [x] **Faster Quick-Add & Row Actions (`QuickAddTransactionModal.tsx` & `LedgerRowActions.tsx`)**:
  - Verified `Today` / `Yesterday` quick date chips in Quick-Add (`DatePickerField`).
  - Added `"Save & another"` flow in Quick-Add so logging multiple receipts in a row keeps date & type intact without re-opening the modal each time.
  - Ensured 1-tap `Duplicate` on any Ledger row works smoothly with clear feedback.
- [x] **Mobile & Desktop Ledger Browsing Polish (`LedgerScreen.tsx` & extracted subcomponents)**:
  - On mobile (`< sm`), collapsed inline row actions (`Pin`, `Duplicate`, `Delete`) into a clean `•••` overflow menu so amounts have breathing room and accidental 1-tap deletes are eliminated; kept desktop inline actions.
  - Rendered removable active filter chips (`LedgerActiveFilterBar.tsx`) above the transaction list and a 1-click **"Reset filters"** button in the empty filtered state.
  - Made day group headers (List mode) and `<thead>` (Table mode) sticky while scrolling.
  - Added inline quick-category popover (`LedgerInlineCategoryPopover.tsx`) directly on transaction rows without opening the full edit modal.
- [x] **Boy-Scout Modularization & Tests**:
  - Extracted `LedgerActiveFilterBar.tsx`, `LedgerInlineCategoryPopover.tsx`, `LedgerTrashModal.tsx`, and `ToastHost.tsx` (`LedgerScreen.tsx`: `1,948 -> 1,906` lines).
  - Added unit/component tests in `tests/dashboard/ledgerPhase6.test.tsx`.

#### Acceptance Criteria
- Deleting or bulk-modifying transactions immediately offers a working 1-tap `Undo` toast that restores the prior state.
- Mobile Ledger rows never crowd amounts with 3 tiny icons, and all new UI honors `privacyMask`, `tabular-nums`, and zero `uppercase`.

---

### Phase 7 — Vault Overhaul, Sync Clarity & Data Health
**Status:** `DONE`

**Why:** `VaultScreen.tsx` (2,539 lines) stacks 6 dense sections vertically, Sync status uses a misleading checkmark for pending edits, and users lack a self-service way to spot orphan/stale records or safely clean up old Trash.

#### Tasks
- [x] **Tabbed Vault Redesign & Modularization (`src/components/vault/*`)**:
  - Reorganized `VaultScreen.tsx` (`2,540 -> 2,015` lines) into 4 clean segmented sub-tabs: **Sync & Backups | Data & Health | Preferences | Entities**, extracting `VaultSyncStatusStrip.tsx`, `VaultDataHealthCard.tsx`, `VaultPreferencesTab.tsx`, `VaultEntitiesTab.tsx`, and `SyncConflictModal.tsx`.
  - Passed `privacyMask` into `VaultScreen` so manual holding prices are masked (`€••••`) and locked behind 1-click *Reveal to edit*.
- [x] **Sync & Conflict Clarity**:
  - Replaced the green `CheckCircle2` icon on `"Pending"` in `AppSidebar` with `CloudUpload`; surfaced a compact Sync & Health status strip with stale/paused warnings, 1-click Sync, and clickable Data Health badge.
  - Upgraded `SyncConflictModal` with human-readable titles, strict `privacyMask` on monetary values, and `All This Device` / `All Google Drive` quick selectors.
- [x] **Data-Health & Orphan Diagnostics (`src/domain/dataHealth.ts`)**:
  - Pure deterministic health report checking: uncategorized/orphan-category transactions (ignoring excluded transfers), mismatched split parents, orphan refunds, potential duplicates, stale/missing current-month snapshots, and old Trash (`> 30d`)—with expandable inline flagged rows (`Edit` / `Trash`) and 1-click jump to Snapshots.
- [x] **Guided Vault Cleanup Tools**:
  - Explicit user-triggered cleanup actions (Purge Trash `> 30d`, same-type Merge Categories with budget migration + soft-delete for Drive LWW sync), each with affected count preview, inline Confirm, and an automatic local safety backup first.
- [x] **Tests**:
  - Unit tests in `tests/domain/dataHealth.test.ts` (including `realisticDataset` invariants) + UI tests in `tests/dashboard/vaultPhase7.test.tsx`.

#### Acceptance Criteria
- `VaultScreen.tsx` shrinks dramatically into a clean tabbed layout; all 4 tabs work cleanly on Desktop and Mobile with strict `privacyMask`.

---

### Phase 8 — Interactive Cross-App Drill-Downs
**Status:** `DONE`

**Why:** Insights charts and tables surface anomalies and category totals, but investigating the underlying transactions currently requires manually switching to Ledger and re-entering category + date filters.

#### Tasks
- [x] **Filter Handoff & Return Pill (`src/types/navigation.ts`, `App.tsx`, `LedgerScreen.tsx`)**:
  - Added `LedgerDrilldownRequest` handoff (`category`, `yearMonth`/`year`/custom range, `sourceLabel`, `returnInsightsTab`) that opens `Ledger` pre-filtered (`typeFilter = 'all'` so expenses and linked refunds appear together) and displays a calm 1-tap **"Back to Insights"** return pill restoring the originating Insights sub-tab.
- [x] **Connected Insights Surfaces**:
  - **Pivot Matrix** (`InsightsScreen.tsx`): Click any non-zero `Category × Period` cell, Category Row Total, or Period Column Total.
  - **Recap Digest** (`RecapDigestView.tsx`): Click any anomaly card or Top 3 expense category row.
  - **Money Flow Sankey & Trends** (`MoneyFlowSankeyChart.tsx`, `CategoryDonutChart.tsx`, `InsightsScreen.tsx`): Pinned selection readout with **`View transactions →`** pill on Sankey/Donut + **`View transactions →`** action in Trends.
- [x] **Tests**:
  - Component tests in `tests/dashboard/drilldownPhase8.test.tsx` verifying drill-down navigation, exact Ledger filter prefill (including linked refunds), and 1-tap return.

#### Acceptance Criteria
- Clicking a category/period in Pivot, Recap, Sankey, or Trends opens the exact matching transactions in Ledger and returns cleanly in 1 tap.

---

### Phase 9 — Cross-App Craft, Privacy Audit & Ergonomics
**Status:** `DONE`

**Why:** Closing the remaining subtle privacy leaks, modal focus/stacking bugs, chart scrubbing inconsistencies, and desktop keyboard gaps elevates the entire app to a cohesive, rock-solid finish.

#### Tasks
- [x] **Privacy Mode Leak Sweep**:
  - Lock/mask remaining leaks in `CashAdvisorWidget` (Tune placeholder & inputs), `CategoriesWatchlistWidget` (budget input), and `InsightsScreen` Pivot `%` deltas.
- [x] **Modal & Drawer A11y / Motion Polish (`BottomSheetOrModal.tsx`, `AppSidebar.tsx`, `CustomizeDashboardDrawer.tsx`)**:
  - Add keyboard focus trap, top-of-stack `Escape` handling (preventing nested modals from closing together), `env(safe-area-inset-bottom)` sheet padding, and subtle enter/exit transitions (respecting `prefers-reduced-motion`).
- [x] **Home, Portfolio & Chart Polish**:
  - Make `LatestTransactionsWidget` rows tap-to-edit; add a 1-tap **"Today"** reset pill on the Home period stepper.
  - Wire missing `onEditHolding` in `App.tsx` -> `PortfolioScreen.tsx` and add a subtle visual affordance + last-updated month hint on inline manual ETF prices.
  - Unify `BalanceTrendWidget` and `PortfolioPerformanceChart` onto `useSvgChartScrub`.
  - Replace bare `"Loading view…"` text in `App.tsx` with subtle surface-matched loading skeletons.
- [x] **Keyboard, Table Ergonomics & `App.tsx` Cleanup**:
  - Fix the `/` lazy-load Ledger search focus race; add `1`–`6` tab switch, `P` privacy toggle, and `?` keyboard shortcuts cheat-sheet.
  - Fix Insights Pivot sticky `Category` column z-index/border; add sticky `<thead>` in `SnapshotsMatrixScreen`.
  - Boy-Scout extract cohesive modals/helpers (`ScreenSkeleton.tsx`, `KeyboardShortcutsModal.tsx`).
- [x] **Tests**:
  - Regression tests for privacy masking, stacked `Escape`, tap-to-edit / Today pill, and skeletons/shortcuts in `tests/dashboard/craftPhase9.test.tsx`.

#### Acceptance Criteria
- Zero known `privacyMask` leaks across all 6 screens, consistent touch scrubbing on every chart, and clean keyboard/focus behavior across all modals and tables.

---

### Phase 10 — Visual Polish, Chart Craft & Mobile Ergonomics
**Status:** `DONE`

**Why:** A full-app visual inspection across Desktop & Mobile (Light & Dark modes) surfaced high-impact polish opportunities: clipped Quick-Add Save actions, stacked Ledger badge icons, colliding mobile chart labels, inconsistent category colors across Donut vs. Trends/Sankey, stark white dark-mode buttons in Vault/Pivot, and mobile layout redundancies.

#### Tasks
- [x] **Quick-Add & Modal Polish (`QuickAddTransactionModal.tsx`, `BottomSheetOrModal.tsx`, `GuidedCheckInModal.tsx`, `CustomizeDashboardDrawer.tsx`)**:
  - Pin Quick-Add's Save / Save & another / Delete / Duplicate bar into `BottomSheetOrModal`'s sticky `footer` slot so primary actions are always visible without scrolling; replace noisy `"0.00 or 1.7+2"` placeholder with clean `"0.00"`.
  - Focus dialog container (`panelRef`) on open instead of the `×` close button so dialogs without inputs don't show an unsolicited focus ring on `×`.
  - Wrap `GuidedCheckInModal`'s live MoM delta in a calm `PillBadge` (`vs prev`); trim truncated widget descriptions in `CustomizeDashboardDrawer` (`types.ts`).
- [x] **Ledger Badges & Mobile Row Ergonomics (`LedgerScreen.tsx`, `LedgerRowActions.tsx`)**:
  - Pass Lucide icons via `PillBadge`'s `icon` prop so `excluded`, `refund`, `split`, and `split item` badges render cleanly on one line.
  - Collapse mobile `Edit` and `Duplicate` into the `•••` overflow menu (tapping the row already opens Edit), add a subtle right-edge fade cue on the horizontally scrollable mobile type filter strip, and lift desktop table action icons to `opacity-35 group-hover:opacity-100`.
- [x] **Chart Craft & Color Harmony (`CategoryDonutChart.tsx`, `CashflowBarChart.tsx`, `BalanceTrendWidget.tsx`, `PortfolioPerformanceChart.tsx`)**:
  - Unify `CategoryDonutChart` onto the shared semantic category palette (`getCategoryColor`) used by Trends, Recap, and Sankey.
  - Fix `CashflowBarChart` mobile X-axis label thinning (`slotW`-aware step) and render a visible dashed reference line + dot when `movingAvg12m` has a single point.
  - Add subtle horizontal reference gridlines and muted min/max Y-axis ticks (respecting `privacyMask`) to `BalanceTrendWidget` and `PortfolioPerformanceChart`.
- [x] **Vault, Pivot, Home, Snapshots & Mobile Chrome Polish (`VaultScreen.tsx`, `VaultPreferencesTab.tsx`, `InsightsScreen.tsx`, `SnapshotsMatrixScreen.tsx`, `HomeScreen.tsx`, `BalanceTrendWidget.tsx`, `LatestTransactionsWidget.tsx`, `AppSidebar.tsx`, `SegmentedControl.tsx`)**:
  - Replace stark `dark:bg-ink-dark` pure-white buttons in Vault & Pivot with Botanical Pine tokens; preserve case on `CHF` currency chip.
  - Fix mobile Pivot `From`/`To` date-range container overflow; add `whitespace-nowrap` to `SegmentedControl` tabs so multi-word tabs stay crisp on one line.
  - Fix `AppSidebar` compact mobile sync pill centering; remove redundant mobile `+ add transaction` button on Ledger, soften mobile Home CTA, and hide redundant Check-In banner on mobile Snapshots.
  - Fix empty Home `BalanceTrendWidget` duplicate `"Total Net Worth"` subtitle, clarify `LatestTransactionsWidget` fallback subtitle when the selected month is empty, and default `SnapshotsMatrixScreen` to `Rolling 6M` when the current month has 0 snapshots yet.
- [x] **PWA & Offline Typography Alignment (`vite.config.ts`)**:
  - Align `manifest.theme_color` / `background_color` to `#F7F6F2` and add Workbox `runtimeCaching` for Google Fonts so `Plus Jakarta Sans` stays crisp offline.

#### Acceptance Criteria
- Visual re-inspection across Desktop & Mobile (Light & Dark) confirms sticky Quick-Add Save CTA, single-line Ledger badges, zero colliding chart labels, unified Donut/Sankey/Trends category colors, and calm dark-mode Vault buttons.
- `npm run typecheck`, `npm test`, and `npm run build` pass cleanly.

---

## Icebox (Explicitly Parked — Do Not Build Unless Promoted)

Ideas intentionally kept out of active phases to protect Valora's minimalism:
- Portfolio target allocation `%` weights & buy-only rebalance calculator
- Fixed vs. Flexible expense category classification
- Bank CSV saved mapping profiles & keyword auto-categorization rules
- Multi-currency FX conversion for non-base accounts/holdings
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
- **Phase 6 — Daily Logging, Undo & Ledger Ergonomics** — Added global safe-area-aware `ToastHost.tsx` with 1-tap `Undo` for single/bulk Trash, bulk/inline category edits, and bulk exclude toggles plus save/import/pin confirmations; added Quick-Add **Save & another** multi-receipt logging; collapsed mobile Ledger row actions into a `•••` overflow menu; added `LedgerActiveFilterBar.tsx`, empty-state **Reset filters**, sticky day/`<thead>` headers, inline quick-category popover (`LedgerInlineCategoryPopover.tsx`), and extracted `LedgerTrashModal.tsx` (`LedgerScreen.tsx`: `1,948 -> 1,906` lines) with 6 new UI tests in `tests/dashboard/ledgerPhase6.test.tsx`.
- **Phase 7 — Vault Overhaul, Sync Clarity & Data Health** — Reorganized `VaultScreen.tsx` (`2,540 -> 2,015` lines) into 4 segmented tabs (**Sync & Backups | Data & Health | Preferences | Entities**) with a compact `VaultSyncStatusStrip.tsx`, extracted `VaultPreferencesTab.tsx`, `VaultEntitiesTab.tsx` (strict `privacyMask` + 1-click *Reveal to edit* on manual ETF prices), `VaultDataHealthCard.tsx`, and `SyncConflictModal.tsx` (human-readable titles, `privacyMask`, and `All This Device` / `All Google Drive` quick selectors); replaced the misleading `CheckCircle2` Pending icon in `AppSidebar.tsx` with `CloudUpload`; added pure `src/domain/dataHealth.ts` diagnostics (6 checks + inline Edit/Trash + Snapshots jump) and Guided Cleanup tools (**Purge Old Trash `> 30d`** and same-type **Merge Categories** with automatic local safety backups) with 6 new tests across `tests/domain/dataHealth.test.ts` and `tests/dashboard/vaultPhase7.test.tsx`.
- **Phase 8 — Interactive Cross-App Drill-Downs** — Added shared `LedgerDrilldownRequest` handoff (`src/types/navigation.ts`, `App.tsx`, `LedgerScreen.tsx`) with pre-filtered Ledger views (`typeFilter = 'all'` so expenses & linked refunds appear together) and a calm 1-tap **Back to Insights** return banner restoring the originating Insights sub-tab; connected 1-tap drill-downs on Pivot Matrix (`Category × Period` cells, Category Row Totals, and Period Column Totals) and Recap Digest (anomaly cards & Top 3 expense categories), plus pinned selection **`View transactions →`** pills on `MoneyFlowSankeyChart.tsx`, `CategoryDonutChart.tsx`, and Trends, verified by `tests/dashboard/drilldownPhase8.test.tsx`.
- **Phase 9 — Cross-App Craft, Privacy Audit & Ergonomics** — Closed remaining `privacyMask` leaks (`CashAdvisorWidget` Tune inputs, `CategoriesWatchlistWidget` budget input, `InsightsScreen` Pivot `%` deltas); upgraded `BottomSheetOrModal.tsx` with keyboard focus trap, stacked top-of-stack `Escape` (`hasOpenModal()`), `env(safe-area-inset-bottom)` padding, and `motion-safe` transitions; added tap-to-edit `LatestTransactionsWidget` rows, Home 1-tap **Today** period reset pill, `PortfolioScreen` `onEditHolding` wiring & inline manual price edit affordance, unified `useSvgChartScrub` on `PortfolioPerformanceChart`, `ScreenSkeleton.tsx`, `KeyboardShortcutsModal.tsx` (`1`–`6`, `N`, `/`, `P`, `?` + lazy-safe `/` focus handoff), sticky Pivot left-column border and `SnapshotsMatrixScreen` sticky `<thead>`, verified by `tests/dashboard/craftPhase9.test.tsx`.
- **10-Year Scale Performance, Bundle Modularization & Dark-Mode README Refresh** — Added idempotent composite SQLite indexes (`ensurePerformanceIndexes`), `PRAGMA optimize` + on-demand `VACUUM` & storage quota health (`VaultStorageHealthSection`), prepared-statement-cached `executeBatch`, O(M+N) CSV duplicate detection, SQL `count`/`getMonthlySummary` helpers, decoupled main-thread `@sqlite.org/sqlite-wasm` with Vite `manualChunks` + lazy `PortfolioScreen`/modals + hover/idle prefetching (`index.js` `1,007 kB -> 330 kB`), leading+trailing rAF chart scrubbing, `useDeferredValue` filtering, `React.memo` dashboard/chart wrappers, modular hooks/helpers extracted from `App.tsx`, `LedgerScreen.tsx`, `SnapshotsMatrixScreen.tsx`, and `InsightsScreen.tsx`, a 10-year 25k-row/120-snapshot stress benchmark (`tests/performance/tenYearStress.test.ts`), reusable dark-mode Playwright demo screenshot generator (`scripts/capture-readme-screenshots.py`), and a minimalist `README.md` refresh.
- **v1.0.0 Release Polish & CI Quality Gate** — Hardened OPFS browser storage persistence (`src/utils/storagePersistence.ts` + `navigator.storage.persist()` during storage init + live persistence status & request button in `VaultStorageHealthSection.tsx`); added native PWA app shortcuts (`add transaction`, `transactions`, `analytics`) in `vite.config.ts` with mount URL parsing and `history.replaceState` cleanup (`src/utils/pwaShortcuts.ts`, `tests/utils/pwaShortcuts.test.ts`); compressed all 6 README screenshots to crisp WebP (`1.73 MB -> 669 KB`) and updated `capture-readme-screenshots.py`; enforced full CI quality gate (`npx tsc --noEmit`, full Vitest suite, production build) before GitHub Pages deploy; tagged and published `v1.0.0`.
- **v1.1.0 SQLite Footprint Optimization & Versioned Backups** — Lowered SQLite `page_size` from `8192` to `4096` for fresh DBs and lossless in-place compaction on existing OPFS & IndexedDB DBs (`optimizeAndCompact` / `exportDatabaseBytes`), pruned 10 strictly redundant/unused indexes (`schema.sql.ts`, `ensurePerformanceIndexes`) cutting blank DB size by 60% (`400 KB -> 160 KB`) and 25k-row DB size by 41% (`7.14 MB -> 4.20 MB`); added single-source `APP_VERSION` (`src/utils/appVersion.ts`) and embedded `-v<version>` tags in local GFS, `pre-sync`, Drive GFS, and manual `.db` backup filenames while preserving legacy backup parsing/pruning.
- **Phase 10 — Visual Polish, Chart Craft & Mobile Ergonomics** — Pinned Quick-Add Save actions into `BottomSheetOrModal`'s sticky footer with cleaner `0.00` placeholder and container-level initial modal focus; fixed stacked Ledger `PillBadge` icons and collapsed mobile row actions into a single calm `•••` menu with horizontal scroll fade; unified `CategoryDonutChart` onto the shared semantic `getCategoryColor` palette; fixed `CashflowBarChart` mobile X-axis label thinning and single-point `12M Avg` reference line; added subtle horizontal reference gridlines and privacy-safe min/max ticks to `BalanceTrendWidget` and `PortfolioPerformanceChart`; harmonized Vault & Pivot dark-mode buttons to Botanical Pine, preserved `CHF` casing, fixed mobile Pivot date-range overflow, centered mobile compact sync icon, removed redundant mobile Ledger/Snapshots CTAs, smart-defaulted `SnapshotsMatrixScreen` to `Rolling 6M` on empty current month, and aligned PWA manifest `#F7F6F2` colors + Workbox Google Fonts caching.
