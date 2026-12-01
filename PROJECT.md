# Project: Valora — Offline-First Web + Android PWA & Google Drive SQLite

## Architecture
Valora is a 100% static, offline-first Personal Finance Progressive Web App (`React 19`, `TypeScript`, `Vite`, `Tailwind CSS v4`, `vite-plugin-pwa`, `@sqlite.org/sqlite-wasm`, `lucide-react`, `fflate`) hosted on GitHub Pages (`base: './'`).
- **Database**: Canonical SQLite 3 database (`valora.db`, `schema_version = 1`) persisted in-browser via `@sqlite.org/sqlite-wasm` using **`opfs-sahpool` VFS** inside a dedicated module Web Worker (zero COOP/COEP headers required on GitHub Pages, zero interference with Google OAuth/Picker), with an explicit **IndexedDB whole-image persistence fallback**.
- **Sync**: Client-side Google Identity Services (`initTokenClient`, `drive.file` scope) + Google Picker API + Drive REST v3 in-place `PATCH` by `fileId` + `ATTACH DATABASE` smart row-level merge (`id`, `updated_at_ms`, `deleted_at_ms`).
- **Migration**: Standalone zero-dependency Python 3 CLI (`scripts/migrate_mpnwt_to_sqlite.py`) + browser-side `fflate`/`DOMParser` importer (`src/importers/mpnwtExcelImporter.ts`) + formula-safe CSV exporter.
- **Analytics & UI**: Pure TS analytics engine (`src/domain/analytics.ts`) + Cozy Pastel Minimal × Trade Republic × M3 Expressive UI primitives + responsive mobile bottom-pill/FAB & desktop sidebar/Spreadsheet Year Matrix.
- **Security & Quotes**: Optional TwelveData/Finnhub API key (`localStorage` only), PBKDF2-SHA256 PIN + WebAuthn biometric lock, AES-256-GCM encrypted JSON backup.

## Code Layout & Strict File Ownership
| Workstream | Owned Paths |
|---|---|
| **M0 (Wave 0)** | `package.json`, `vite.config.ts`, `tsconfig.json`, `vitest.config.ts`, `index.html`, `.gitignore`, `LICENSE`, `src/types/models.ts`, `src/styles/index.css` (and removal of legacy Gradle files + `.github/workflows/android-ci.yml` after `legacy-android` branch push) |
| **M1 (WS1)** | `src/db/**`, `tests/db/**` |
| **M2 (WS2)** | `scripts/**`, `src/importers/**`, `tests/importers/**` |
| **M3 (WS3)** | `src/domain/**`, `src/components/ui/**`, `src/components/charts/**`, `src/styles/**`, `tests/domain/**` |
| **M4 (WS4)** | `src/sync/**`, `tests/sync/**` |
| **M5 (WS5)** | `src/screens/HomeScreen.tsx`, `src/screens/LedgerScreen.tsx`, `src/screens/SnapshotsMatrixScreen.tsx`, `src/screens/InsightsScreen.tsx`, `src/components/forms/**`, `src/App.tsx` |
| **M6 (WS6)** | `src/screens/VaultScreen.tsx`, `src/security/**`, `src/market/**`, `public/**`, `.github/workflows/deploy-pwa.yml`, `README.md`, `GDRIVE_SETUP.md`, `tests/security/**`, `tests/market/**` |
| **M_E2E (E2E Track)** | `TEST_INFRA.md`, `TEST_READY.md`, `tests/e2e/**` |

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Repo Archive & PWA Scaffold | Push `legacy-android` from `HEAD`, clean `main`, Vite + React 19 + TS + Tailwind v4 + `vite-plugin-pwa` + `src/types/models.ts` | M0 | `valora_hydrogen_plan.md` §4 W0, Survey 1 & 3 |
| 2 | SQLite-WASM Engine & Schema | `schema.sql.ts` (9 tables + 44 seeded categories), `sqliteWorker.ts` (`opfs-sahpool` + IDB fallback), `dbClient.ts`, export/import integrity + `.bak` rollback | M1 | `valora_hydrogen_plan.md` §2, §4 WS1, Survey 3 |
| 3 | Typed CRUD Repositories | `TransactionsRepo`, `SnapshotsRepo`, `AccountsRepo`, `HoldingsRepo`, `CategoriesRepo`, `SettingsRepo` with `updated_at_ms`, `deleted_at_ms`, auto-recompute `monthly_snapshots`, `local_dirty='1'` | M1 | `valora_hydrogen_plan.md` §4 WS1 |
| 4 | Python `mpnwt.xlsx` CLI Migrator | `scripts/migrate_mpnwt_to_sqlite.py` (stdlib only, deterministic UUIDv5, 44 categories, 699 txs, `2022-12`..`2026-12` snapshots, `2026-12` NW `€33,980.25`, pre-ledger `override_income`/`override_expenses`, `FIRE (IDEAL)`) | M2 | `valora_hydrogen_plan.md` §4 WS2, Survey 2 |
| 5 | Browser `.xlsx` Importer & CSV Exporter | `src/importers/mpnwtExcelImporter.ts` (`fflate` + `DOMParser`) + `src/importers/csvExporter.ts` (formula-injection safe) | M2 | `valora_hydrogen_plan.md` §4 WS2, Survey 2 |
| 6 | Financial Analytics Engine | `src/domain/analytics.ts`: NW timeline, MoM/YoY, 12M moving avg, 18M non-zero burn, 1Y no-income runway, Expenses Breakdown (`YYYY-MM`/`YYYY`/`ALL`), Monthly Category Recap Matrix, FIRE calculator | M3 | `valora_hydrogen_plan.md` §4 WS3, Survey 2 |
| 7 | Design System & Charts | Cozy Pastel Minimal × Trade Republic × M3 Expressive UI primitives (`Card`, `PillBadge`, `SegmentedControl`, `FilterChip`, `BottomSheetOrModal`, `TabularAmount`) & SVG charts (`NetWorthScrubChart`, `CategoryDonutChart`, `CashflowBarChart`) | M3 | `valora_hydrogen_plan.md` §4 WS3 |
| 8 | Google Drive Auth, Picker & Client | `googleAuth.ts` (`initTokenClient`, `drive.file`), `googlePicker.ts`, `driveClient.ts` (in-place `PATCH` by `fileId` + `transactions.csv` mirror) | M4 | `valora_hydrogen_plan.md` §3, §4 WS4 |
| 9 | Smart Row-Level SQLite Merge & Sync Orchestrator | `sqliteRowMerger.ts` (`ATTACH` merge on `id`/`updated_at_ms`/`deleted_at_ms` + `RowConflict` emission) + `syncOrchestrator.ts` (5s debounce, focus sync, `NEEDS_RECONNECT`) | M4 | `valora_hydrogen_plan.md` §3, §4 WS4, Survey 3 |
| 10 | App Shell & Core Screens | Responsive mobile bottom pill + FAB / desktop rail + shortcuts (`N`, `/`), `HomeScreen`, `LedgerScreen` + Quick-Add, `SnapshotsMatrixScreen` (Desktop Year Matrix + Mobile Check-In), `InsightsScreen` | M5 | `valora_hydrogen_plan.md` §4 WS5 |
| 11 | Vault, Live Quotes, Security, PWA & CI/CD | `quoteFetcher.ts` (TwelveData/Finnhub + manual override), PBKDF2 PIN + WebAuthn, AES-256-GCM JSON backup, `VaultScreen.tsx`, PWA icons/manifest/Workbox WASM precache, `deploy-pwa.yml`, `README.md`, `GDRIVE_SETUP.md` | M6 | `valora_hydrogen_plan.md` §4 WS6, Survey 1 & 3 |
| 12 | Opaque-Box E2E Suite & Final Verification | E2E test suite (`Tiers 1-4` + `TEST_READY.md`) + Final Milestone Phase 1 (100% E2E pass), Phase 2 (Tier 5 adversarial hardening), and DoD verification | M_E2E, M_FINAL | `valora_hydrogen_plan.md` §5, Survey 3 |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M0 | Wave 0: Repo Archive & PWA Scaffold | Archive `legacy-android`, clean `main`, Vite + React 19 + TS + Tailwind v4 + `vite-plugin-pwa` + `src/types/models.ts` | none | DONE (`784202f`) |
| M1 | WS1: SQLite-WASM Worker & Repos | `src/db/**`, `tests/db/**` | M0 | DONE |
| M2 | WS2: `mpnwt.xlsx` Migrator & CSV | `scripts/**`, `src/importers/**`, `tests/importers/**` | M0 | DONE |
| M3 | WS3: Analytics & Design System | `src/domain/**`, `src/components/ui/**`, `src/components/charts/**`, `src/styles/**`, `tests/domain/**` | M0 | DONE |
| M4 | WS4: Google Drive Sync & Row Merge | `src/sync/**`, `tests/sync/**` | M1 | DONE |
| M5 | WS5: App Shell & Core Screens | `src/screens/{Home,Ledger,SnapshotsMatrix,Insights}Screen.tsx`, `src/components/forms/**`, `src/App.tsx` | M1, M3 | DONE |
| M6 | WS6: Vault, Quotes, Security, PWA & CI | `src/screens/VaultScreen.tsx`, `src/security/**`, `src/market/**`, `public/**`, `.github/workflows/deploy-pwa.yml`, docs | M2, M4 | DONE |
| M_E2E | E2E Testing Track | Requirement-driven opaque-box test suite (`TEST_INFRA.md`, `tests/e2e/**`, `TEST_READY.md`) | M0 | DONE (`TEST_READY.md`) |
| M_FINAL | Final Integration & DoD Verification | Phase 1 (Tiers 1-4 E2E pass), Phase 2 (Tier 5 adversarial hardening), DoD checklist (build, tests, `mpnwt.xlsx` CLI check, PWA bundle, clean git) | M5, M6, M_E2E | DONE |

## Interface Contracts
- **Schema (`valora.db`)**: Immutable contract in `valora_hydrogen_plan.md` §2 (`schema_version = 1`, 9 tables: `_sync_meta`, `categories`, `transactions`, `accounts`, `etf_holdings`, `monthly_snapshots`, `account_snapshots`, `etf_snapshots`, `financial_settings`).
- **Types (`src/types/models.ts`)**: 1:1 TypeScript interfaces matching §2 SQLite schema. `transactions.amount` is negative for `'withdrawal'` and positive for `'deposit'`; `monthly_snapshots.override_expenses` is positive magnitude if overridden.
- **SQLite Worker (`src/db/dbClient.ts`)**: Exposes async RPC for `init()`, `query()`, `execute()`, `transaction()`, `exportDatabaseBytes()`, `importDatabaseBytes(bytes)`, `mergeRemoteDatabaseBytes(remoteBytes, resolver)` (or exposes `getPoolUtil`/raw DB access for `sqliteRowMerger.ts`), and typed repository methods.
- **Analytics (`src/domain/analytics.ts`)**: Pure functions taking `Transaction[]`, `Category[]`, `MonthlySnapshot[]`, `AccountSnapshot[]`, `EtfSnapshot[]`, `EtfHolding[]`, `Account[]`, `Record<string, string>` (settings) and returning computed timelines, breakdowns, recap matrices, runway projections, and FIRE metrics.
- **Sync (`src/sync/syncOrchestrator.ts`)**: Exposes `getSyncState()`, `subscribeSyncState()`, `connectDrive()`, `pickDriveFile()`, `syncNow()`, `scheduleDebouncedSync()`, `resolveConflicts()`.
