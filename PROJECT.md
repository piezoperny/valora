# Project: Valora v3 — Hydrogen Implementation Plan

## Architecture & Code Layout
- **Framework**: React 19 + TypeScript (strict) + Vite 8 + Tailwind CSS v4 + Vitest
- **Local Persistence**: `@sqlite.org/sqlite-wasm` (`SCHEMA_VERSION = 3`, 11 raw tables, zero derived columns, zero SQL `CHECK` constraints)
  - `src/types/models.ts` — v3 domain models (`Category`, `CategoryBudget`, `Transaction`, `Account`, `Holding`, `HoldingTrade`, `MonthlySnapshot`, `AccountSnapshot`, `HoldingSnapshot`, `FinancialSetting`)
  - `src/db/schema.sql.ts`, `src/db/migrations.ts`, `src/db/sqliteEngine.ts`, `src/db/repositories.ts`, `src/db/dbClient.ts`, `src/db/rpcTypes.ts`, `src/db/sqliteWorker.ts`
- **Cloud Sync**: Google Drive sync (`src/sync/sqliteRowMerger.ts`, `src/sync/driveClient.ts`, `src/sync/syncOrchestrator.ts`) with v1->v2->v3 remote DB auto-migration & dynamic `PRAGMA table_info` column intersection
- **Recursive GFS Backups**: `src/backup/localBackupStore.ts` (OPFS + IDB fallback), `src/backup/backupManager.ts` (30 daily, 24 monthly, unlimited yearly) + Drive mirroring (`Valora/backups/{daily,monthly,yearly}/`)
- **Pure Domain Engine (`src/domain/*`)**: `ledger.ts`, `wealth.ts`, `drivers.ts`, `paceAndWatchlist.ts`, `pivot.ts`, `analytics.ts`, `portfolio.ts` (hybrid cost-basis, TWR %, `computeSnapshotAfterTrade`, lifecycle retirement)
- **Importers & Exporters (`src/importers/*`)**: `csvImporter.ts`, `csvExporter.ts`
- **UI & Charts**:
  - `src/styles/index.css` — Botanical Pine (`#2D7A59`), warm canvas (`#FAF8F5` / `#111312`), strictly zero `uppercase` classes
  - `src/components/layout/AppSidebar.tsx` — Collapsible desktop sidebar (`264px`/`68px`) with 6 nav tabs (`home`, `ledger`, `portfolio`, `snapshots`, `insights`, `vault`), live wealth tree (filtering retired items), privacy eye, theme cycler, `+ Add transaction`
  - `src/components/dashboard/` — 8 MoneyMatter widgets (including scrollable Latest 50 transactions & synced watchlist) + `CustomizeDashboardDrawer.tsx`
  - `src/components/charts/` — `NetWorthScrubChart`, `CashflowBarChart`, `CategoryDonutChart`, `PortfolioColumnsChart`, `PortfolioPerformanceChart`, `CashflowTrendChart`, `SpendingPaceChart`, `FireRingGauge`, `Sparkline`, `NetWorthDriversChart`, `StackedNetWorthChart`, `InvestmentProjectionChart`
  - `src/components/forms/` — `QuickAddTransactionModal`, `ManageCategoriesModal`, `AddAccountModal`, `AddEtfModal`, `EditEtfPositionModal`, `RetireEntityModal`, `LogTradeModal`, `CsvImportModal`
  - `src/screens/` — `HomeScreen`, `LedgerScreen`, `PortfolioScreen`, `SnapshotsMatrixScreen`, `InsightsScreen`, `VaultScreen`
  - `src/App.tsx` — Root state, targeted `onMutate(changedTables)` reloads, one-time `localStorage` hydration, `holdingTrades` + `backupManager` wiring
- **Tests**: `tests/db/*`, `tests/sync/*`, `tests/backup/*`, `tests/domain/*`, `tests/dashboard/*`, `tests/importers/*`, `tests/e2e/playwright_pwa_e2e.py`

## Feature Inventory
Every Hydrogen Plan feature assigned a milestone (none unassigned).

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Schema v2 & Migration Engine | `SCHEMA_VERSION = 2` (10 raw tables, no `CHECK` constraints, no derived columns), `migrateV1ToV2` with `.v1.bak`, TS enum validation, `CategoryBudgetsRepo` | M1 | Hydrogen §1, §2.1, §2.2 |
| 2 | Engine & Sync Performance | 50ms debounced IDB persistence, freelist-gated `VACUUM`, `onMutate(changedTables)`, v1 remote DB auto-migration & `PRAGMA table_info` intersection | M1 | Hydrogen §2.2, §2.3 |
| 3 | Externalized Quote Cache | `src/market/quoteCache.ts` (`localStorage`), hydrate from `legacyLastUnitPrice`, zero `local_dirty` on quote refresh | M1 | Hydrogen §1.2, §2.3 |
| 4 | Recursive GFS Backups | `localBackupStore.ts` (OPFS/IDB), `backupManager.ts` (30d/24m/∞y), Drive `Valora/backups/{daily,monthly,yearly}` upload & prune | M1 | Hydrogen §3 |
| 5 | Pure Domain Engine | `ledger.ts` (splits/refunds/exclusions), `wealth.ts` (multi-asset/liabilities/credit util), `drivers.ts` (Saved vs Grown), `paceAndWatchlist.ts`, `pivot.ts`, upgraded `analytics.ts` (multi-tier FIRE + honest projection) & `portfolio.ts` | M2a | Hydrogen §4 |
| 6 | CSV Importer & Forms | `csvImporter.ts` (RFC 4180, EU/US numbers, dates, dupes), `csvExporter.ts`, `CsvImportModal.tsx`, upgraded `AddAccountModal`, `AddEtfModal`, `QuickAddTransactionModal` (splits/refunds/exclude) | M2b | Hydrogen §5.3, §5.4 |
| 7 | Multi-Asset Snapshots | `SnapshotsMatrixScreen.tsx` grouped collapsible sections (`Cash & Savings`, per-`portfolio_group` Holdings, `Assets`, `Liabilities` subtracted) | M2b | Hydrogen §5.4 |
| 8 | Sidebar Shell & Dashboard | `AppSidebar.tsx` (264px/68px, live wealth tree, privacy eye), `CustomizeDashboardDrawer.tsx`, 8 MoneyMatter widgets, 4 new charts, `HomeScreen.tsx` | M3a | Hydrogen §5.1, §5.2 |
| 9 | Power Ledger & Analytics | `LedgerScreen.tsx` (List/Table toggle, bulk edit, Saved Views, Trash drawer, CSV import), `InsightsScreen.tsx` (8-view rail + `NetWorthDriversChart`, `StackedNetWorthChart`, `InvestmentProjectionChart`) | M3b | Hydrogen §5.3, §5.5 |
| 10 | Integration, Vault UI & QA | `App.tsx` (v2 wiring, targeted reloads, `privacyMask`, `TabularAmount`), `VaultScreen.tsx` (Recursive Backups card + v2 payload), `playwright_pwa_e2e.py` (`1440x900` & `390x844` Light/Dark), full `tsc`/test/build | M4 | Hydrogen §3.3, §6 |

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Storage v2, Sync & GFS Backups | `src/types/models.ts`, `src/db/*`, `src/sync/*`, `src/market/*`, `src/backup/*`, `tests/db/*`, `tests/sync/*`, `tests/backup/*` | none | DONE |
| M2a | Pure Domain Analytics Engine | `src/domain/*`, `tests/domain/*` | M1 | DONE |
| M2b | CSV Importer, Multi-Asset Modals & Snapshots | `src/importers/*`, `src/components/forms/*`, `src/screens/SnapshotsMatrixScreen.tsx`, `tests/importers/*` | M1 | DONE |
| M3a | Sidebar Shell & MoneyMatter Dashboard | `src/components/layout/AppSidebar.tsx`, `src/components/dashboard/*`, `src/components/charts/{CashflowTrend,SpendingPace,FireRingGauge,Sparkline}*`, `src/screens/HomeScreen.tsx` | M2a, M2b | DONE |
| M3b | Power Ledger & Full Analytics Suite | `src/screens/LedgerScreen.tsx`, `src/components/charts/{NetWorthDrivers,StackedNetWorth,InvestmentProjection}*`, `src/screens/InsightsScreen.tsx` | M2a, M2b | DONE |
| M4 | Integration, Vault Backups UI & Final QA | `src/App.tsx`, `src/components/ui/TabularAmount.tsx`, `src/screens/VaultScreen.tsx`, `PROJECT.md`, `tests/e2e/playwright_pwa_e2e.py` | M3a, M3b | DONE |

---

# Project: Valora v3.1 — Portfolio Utile % & Snapshots Ergonomics

## v3.1 Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Bug-Free Modified Dietz TWR & Range Rebasing | Dust clamping (`< 1e-6` -> `0`), trade-derived shares without `snap.shares` injection, Modified Dietz sub-period math, zero-price guard, `cumTwr` rebased to `0%` at `sliced[0]` | M1 | v3.1 Plan §1.1, §3.1 |
| 2 | Trade-Derived Shares & Effective Opening Month | `getHoldingSharesAtMonth` (`src/domain/portfolio.ts`) & `getEffectiveActiveFromYm` / `isEntityActiveInYear` (`src/domain/wealth.ts`) | M1 | v3.1 Plan §1.3, §1.4, §3.1 |
| 3 | BG Saxo-Inspired `Return %` Chart | Plot `twrPct`, `PAD_LEFT = 42`, nice `%` Y-axis ticks & gridlines, `0%` baseline, `useId()` SVG `<clipPath>` Pine/Coral stroke & gradient shading, cursor scrubbing & `twrPct` KPI header | M2a | v3.1 Plan §1.2, §3.2 |
| 4 | Snapshots Empty `+` Cell Fix & Soft-Delete | Initialize `+` cell to `''` (no `'0'`), blur/Escape no-op when empty, clearing existing cell calls `softDeleteAccountSnapshot` via `App.tsx` | M2b | v3.1 Plan §1.4, §3.3 |
| 5 | Snapshots Half-Year Columns (`H1`/`H2`/`Full Year`) | `SegmentedControl` defaulting to `H2`/`H1` for current year (`Prior Dec`/`Jun` + 6 months + `Avg`) | M2b | v3.1 Plan §1.4, §3.3 |
| 6 | Every-Row Lifecycle, Auto-Hide & Read-Only Trade Shares | `<Archive>` button + `—` cells on account rows & mobile cards, past-year `effectiveActiveFromYm` auto-hide + `Show hidden / retired (N)` chip, read-only shares for trade-tracked holdings | M2b | v3.1 Plan §1.3, §1.4, §3.3 |
| 7 | Integration QA & Playwright E2E Verification | Full `tsc`, `vitest`, `vite build`, and expanded `playwright_pwa_e2e.py` (`1440x900` & `390x844`, Light & Dark) | M3 | v3.1 Plan §2 |

## v3.1 Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Fixed Modified Dietz TWR & Trade-Derived Shares Domain Engine | `src/domain/portfolio.ts`, `src/domain/wealth.ts`, `tests/domain/portfolio.test.ts`, `tests/domain/wealth.test.ts` | none | DONE |
| M2a | BG Saxo-Inspired `PortfolioPerformanceChart` | `src/components/charts/PortfolioPerformanceChart.tsx` | M1 | DONE |
| M2b | Snapshots Matrix Overhaul | `src/screens/SnapshotsMatrixScreen.tsx`, `src/components/forms/RetireEntityModal.tsx`, `src/db/repositories.ts`, `src/db/dbClient.ts`, `src/App.tsx`, tests | M1 | DONE |
| M3 | Integration QA & Playwright E2E Verification | `tests/e2e/playwright_pwa_e2e.py`, `PROJECT.md` | M2a, M2b | DONE |


---

# Project: Valora v4 — Reliability, Analytics Polish & Apple-Satin Brand Refresh (Hydrogen Plan)

## v4 Feature Inventory
Every Hydrogen v4 Plan feature assigned a milestone (none unassigned).

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | SQLite Engine, Worker & Repositories Fixes | `SnapshotsRepo.upsertMonthly` null vs undefined & notes preservation, `split_parent` soft-delete/restore cascade, worker request serialization & read-only flush skip, `reorder` mutating prefix, `initPromise`/`idbWriteQueue` recovery, `AccountsRepo.update` `is_liability` sync, schema v4 partial unique indexes for soft-deleted name/symbol reuse | M1 | Hydrogen v4 §1.1 |
| 2 | Pure Domain Engine Fixes | Unified `computeEffectiveSharesSeries` hybrid snapshot+trade math + `activeAtYearMonth` bounds, `includeArchived: true` in `buildNetWorthTimeline`, sold/missing-snapshot handling in `computeNetWorthDrivers`, `computeFireMetrics` 12M pace & `estimateMonthsToTarget` continuity, `computeSpendingPace` divisor, `evaluateAmountExpression` US thousands separator | M1 | Hydrogen v4 §1.2 |
| 3 | Sync, Backup, Security & CSV Hardening | `sqliteRowMerger` FK topo-sort/defer + secondary UNIQUE LWW + clock-skew insert safety, `SyncOrchestrator` `localMutationSeq` + mutex + internal merge debounce suppression + full-table `treatAsCleanPull` + 403/5xx/429 classification, `BackupManager` retry/`force:true`/OPFS `createWritable` check, Google OAuth direct revoke fallback + strict WebAuthn assertion verification, CSV currency regex/empty-notes/split_parent round-trip fixes | M1 | Hydrogen v4 §1.3 |
| 4 | Apple-Satin Logo & Samsung One UI Adaptive PWA Icons | Redesign `public/icon.svg` + opaque full-bleed `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (slightly darker pine background than approved mockup, 62–64% safe zone), `vite.config.ts` & `index.html` manifest/theme-color updates, `ValoraLogo.tsx` `tile`/`mark` variants with `useId()` | M2a | Hydrogen v4 §2a.1, User Request |
| 5 | Dark-Mode Tokens, UI Primitives & Sidebar | `color-scheme: light/dark`, `#4EB889` dark pine text token, `prefers-reduced-motion` & `:focus-visible`, `TabularAmount` NaN/sign/M-suffix fixes, `FilterChip` nested button fix, `BottomSheetOrModal` scroll lock & close button, `PwaUpdateBanner` pine tokens & cleanup, `Card` dark hover, `AppSidebar` ARIA/drawer/scroll-lock/`+N more` | M2a | Hydrogen v4 §2a.2 |
| 6 | Dashboard Widgets & Interactive Charts Polish | Fixes in `LatestTransactionsWidget`, `NetWorthScrubChart`, `PortfolioPerformanceChart`, `ExpensesStructureWidget`, `FireRingGauge`, `CustomizeDashboardDrawer`; mobile touch inspection, responsive aspect ratios, `useId()` gradients, x-axis tick collision suppression, dark-mode contrast & edge-case polish across all charts/widgets | M2b | Hydrogen v4 §2b.1, §2b.2 |
| 7 | Screens & Forms Bugfixes, UX & Performance | `VaultScreen` manual price save + `holdingTrades` in `.enc.json` + GFS restore confirm + modal error + `currency_code` sync + soft-delete filter; `SnapshotsMatrixScreen` `privacyMask` + mobile check-in entity/total parity + KPI strip + keyboard a11y; `InsightsScreen` All-Time income + future-snapshot filter + FIRE sync + tab-gated `useMemo`; `PortfolioScreen` & `LedgerScreen` fixes; `QuickAddTransactionModal`, `LogTradeModal`, `AddEtfModal`, `EditEtfPositionModal`, `CsvImportModal`, `ManageCategoriesModal` fixes | M2c | Hydrogen v4 §2c.1 |
| 8 | Root App Integration, ErrorBoundary & Full QA | React `ErrorBoundary`, `App.tsx` wiring (`privacyMask`, `onUpdateHoldingPrice`, `holdingTrades`), `handleLogTrade` date-move sync, fresh DB read in `handleUpdateHoldingPrice`, atomic `handleSaveBatchCheckIn`, sequenced `reloadChangedTables`, `conflictChoices` key & busy state, global shortcut & unlock error guards, `<ValoraLogo variant="tile" />` lock screen, full `typecheck`/`test`/`build` + Playwright E2E (`1440x900` & `390x844` Light/Dark) | M3 | Hydrogen v4 §3 |

## v4 Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Data Engine, Domain Math, Sync, Backup & Security | `src/types/models.ts`, `src/db/*`, `src/domain/*`, `src/sync/*`, `src/backup/*`, `src/security/*`, `src/importers/*`, `tests/{db,domain,sync,backup,security,importers}/*` | none | DONE (22 test files, 152 tests passed) |
| M2a | Apple-Satin Logo, Samsung One UI PWA Icons, Tokens & UI | `public/icon*`, `public/apple-touch-icon.png`, `index.html`, `vite.config.ts`, `src/styles/index.css`, `src/components/ui/*`, `src/components/layout/AppSidebar.tsx`, `tests/ui/*` | M1 | DONE |
| M2b | Dashboard Widgets & Interactive Charts Polish | `src/components/charts/*`, `src/components/dashboard/*`, `tests/dashboard/*` | M1 | DONE |
| M2c | Screens & Forms Bugfixes, UX & Performance | `src/components/forms/*`, `src/screens/*` | M1 | DONE |
| M3 | Root App Integration, ErrorBoundary & Full QA | `src/main.tsx`, `src/App.tsx`, `tests/e2e/playwright_pwa_e2e.py`, `PROJECT.md` | M2a, M2b, M2c | DONE |

## v4 Interface Contracts
- `ValoraLogo` (M2a -> M2a `AppSidebar`, M3 `App.tsx`): `variant?: 'tile' | 'mark'` (default `'tile'`).
- `SnapshotsMatrixScreenProps` (M2c -> M3 `App.tsx`): add `privacyMask?: boolean`.
- `VaultScreenProps` (M2c -> M3 `App.tsx`): add `holdingTrades: HoldingTrade[]` and `onUpdateHoldingPrice?: (holdingId: string, yearMonth: string, unitPrice: number) => Promise<void>`.
- `NetWorthScrubChart` (M2b): add `privacyMask?: boolean`.
- `HOLDING_TRADE_TYPES` (M1 `src/types/models.ts` -> M1 `src/domain/portfolio.ts`, M2c `LogTradeModal`): support `'buy' | 'sell' | 'split'` if needed by `computeEffectiveSharesSeries`.
