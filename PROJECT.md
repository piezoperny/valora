# Project: Valora — Design & Implementation Plan

## Architecture & Code Layout
- **Framework**: React 19 + TypeScript (strict) + Vite 8 + Tailwind CSS v4 + Vitest
- **Local Persistence**: `@sqlite.org/sqlite-wasm` (`src/db/schema.sql.ts`, `src/db/repositories.ts`, `src/db/dbClient.ts`)
- **Cloud Sync**: Google Drive sync (`src/sync/syncOrchestrator.ts`)
- **Market Quotes**: TwelveData / Finnhub fetcher (`src/market/quoteFetcher.ts`)
- **UI & Charts**:
  - `src/styles/index.css` — Tailwind v4 `@theme` design tokens
  - `src/components/ui/` — `ValoraLogo`, `PillBadge`, `CategoryIcon`, `FilterChip`, `BottomSheetOrModal`, `SegmentedControl`, `Card`, `TabularAmount`
  - `src/components/charts/` — `NetWorthScrubChart`, `CashflowBarChart`, `CategoryDonutChart`, `PortfolioColumnsChart`
  - `src/components/forms/` — `QuickAddTransactionModal`, `ManageCategoriesModal`, `AddAccountModal`, `AddEtfModal`
  - `src/screens/` — `HomeScreen`, `LedgerScreen`, `SnapshotsMatrixScreen`, `InsightsScreen`, `VaultScreen`
  - `src/App.tsx` — Root state, navigation, modals, sync status pill, quote refresh orchestration
- **Assets**: `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png`, `index.html`
- **Tests**: `tests/` (Vitest unit/integration tests + `tests/e2e/playwright_pwa_e2e.py`)

## Feature Inventory
Every Survey feature assigned a milestone (none unassigned).

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | WS1: 60s sync debounce | Update `DEFAULT_DEBOUNCE_MS` from `5000` to `60_000` in `syncOrchestrator.ts`, preserve immediate `visibilitychange`/`online`/`syncNow` triggers | M1 | ORIGINAL_REQUEST.md |
| 2 | WS1: Sync pending indicator & test | `SyncStatusPill` pending/unsaved indicator during 60s window (`App.tsx`), `VaultScreen` 1-min copy, `driveSync.test.ts` debounce test | M1 (test), M2b (Vault), M3 (App) | ORIGINAL_REQUEST.md |
| 3 | WS2: Botanical Pine palette tokens | Update `--color-sage-mint` (`#2D7A59`), add pine tokens, replace all `#4CAF82` & mint tints across CSS, `PillBadge`, charts, `CategoryIcon`, `schema.sql.ts` | M1 | ORIGINAL_REQUEST.md |
| 4 | WS2: Custom V-leaf logo & PWA icons | Create `ValoraLogo` + lowercase `ValoraWordmark`, update `public/icon.svg`, regenerate `icon-192.png` & `icon-512.png`, update `index.html`, wire in `App.tsx` | M1 (component/assets), M3 (App.tsx) | ORIGINAL_REQUEST.md |
| 5 | WS2: Zero capslock (`uppercase` removal) | Remove all `uppercase` CSS classes and all-caps UI labels (`AVG` -> `Avg`, `ALL` -> `All`) across `HomeScreen`, `CategoryDonutChart`, `SnapshotsMatrixScreen`, `VaultScreen`, `InsightsScreen`, `NetWorthScrubChart` | M1 (charts), M2a (Snapshots), M2b (Home/Vault/Insights) | ORIGINAL_REQUEST.md |
| 6 | WS3: Category palette, icons & helpers | Export `CATEGORY_COLOR_PALETTE`, `CATEGORY_ICON_OPTIONS`, `pickNextCategoryColor`, `suggestIconKeyForName`, update `getCategoryIcon` & `getCategoryColor` in `CategoryIcon.tsx`, `FilterChip` `accentColor` | M1 | ORIGINAL_REQUEST.md |
| 7 | WS3: `ManageCategoriesModal` | Create `ManageCategoriesModal.tsx` with Expense/Income toggle, grouped list, create primary/subcategory, palette/icon pickers, archive/unarchive | M2a | ORIGINAL_REQUEST.md |
| 8 | WS3: `QuickAddTransactionModal` inline creation | Add `+ New` primary tile & `+ New` subcategory chip (without nested `<form>`), plus prominent creator when `primaryList.length === 0` | M2a | ORIGINAL_REQUEST.md |
| 9 | WS3: `LedgerScreen` icons, pills & CTA | Colored icon tiles on rows, tinted secondary pills, color-coded category `FilterChip`s, `Categories` header button, empty state `+ Add first transaction` CTA | M2a | ORIGINAL_REQUEST.md |
| 10 | WS4: Snapshots Matrix affordances & empty DB | Recessed editable cell wells + hover pencil + `+` affordance, flat computed summary rows + legend, sentence-case headers, inline `+ Add your first ETF` / `+ Add your first account` empty states (desktop + mobile) | M2a | ORIGINAL_REQUEST.md |
| 11 | WS4: Home empty-DB onboarding | Add `+ Add ETF` / `+ Add Account` buttons in empty cards on `HomeScreen.tsx` wired via `App.tsx` | M2b (Home), M3 (App) | ORIGINAL_REQUEST.md |
| 12 | WS5: `PortfolioColumnsChart` | Create stacked/grouped monthly Cash vs. ETFs column chart (`12M` / `24M` / `All`) with interactive tooltip in `src/components/charts/PortfolioColumnsChart.tsx` | M1 | ORIGINAL_REQUEST.md |
| 13 | WS5: Insights 4th "Portfolio" tab | Add `'portfolio'` tab to `InsightsScreen.tsx` with KPI strip, `PortfolioColumnsChart`, Per-ETF Breakdown Card, Cash Accounts Breakdown Card; wire props from `App.tsx` | M2b (Insights), M3 (App) | ORIGINAL_REQUEST.md |
| 14 | WS6: Per-ETF quote status & errors | Return `BatchQuoteResult` from `handleRefreshQuotes` in `App.tsx`; render per-ETF updated badges & inline error details in `HomeScreen.tsx` and `VaultScreen.tsx` | M2b (Home/Vault), M3 (App) | ORIGINAL_REQUEST.md |
| 15 | Verification Plan | Run `npm test`, `npx tsc --noEmit`, `npm run build`, zero `uppercase` check, and visual/interactive QA across all 5 screens | M4 | ORIGINAL_REQUEST.md |

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Foundation, Rebrand, Sync & Primitives | `npm ci`, WS1 (`syncOrchestrator.ts`, `driveSync.test.ts`), WS2 (CSS tokens, `ValoraLogo.tsx`, `PillBadge.tsx`, charts, `schema.sql.ts`, `public/icon*`, `index.html`), WS3 (`CategoryIcon.tsx`, `FilterChip.tsx`, unit tests), WS5 (`PortfolioColumnsChart.tsx`, `charts/index.ts`) | none | DONE |
| M2a | Category Modals, Ledger & Snapshots Matrix | `ManageCategoriesModal.tsx`, `forms/index.ts`, `QuickAddTransactionModal.tsx`, `LedgerScreen.tsx`, `SnapshotsMatrixScreen.tsx` | M1 | DONE |
| M2b | Insights Portfolio, Home & Vault | `InsightsScreen.tsx`, `HomeScreen.tsx`, `VaultScreen.tsx` | M1 | DONE |
| M3 | App.tsx Integration & Unit Tests | `src/App.tsx` (logo, nav tints, `SyncStatusPill`, `ManageCategoriesModal`, `onCreateCategory`, `HomeScreen` empty-DB callbacks, `InsightsScreen` props, `handleRefreshQuotes` returning `BatchQuoteResult`), plus portfolio aggregation unit tests | M2a, M2b | DONE |
| M4 | Final Verification & Visual/Interactive QA | Full `npm test`, `npx tsc --noEmit`, `npm run build`, zero `uppercase` & `#4CAF82` grep checks, headless Chrome/Playwright visual & interactive QA across all 5 screens (desktop + mobile) | M3 | DONE |

## Interface Contracts

### `CategoryIcon.tsx` (`src/components/ui/CategoryIcon.tsx`)
- `CATEGORY_COLOR_PALETTE: readonly string[]` (~16-20 muted botanical/mineral hexes anchored around `#2D7A59`)
- `CATEGORY_ICON_OPTIONS: ReadonlyArray<{ key: string; label: string; icon: LucideIcon }>`
- `getCategoryIcon(primaryName: string, iconKey?: string | null): LucideIcon`
- `getCategoryColor(primaryName: string, storedHex?: string | null): string`
- `pickNextCategoryColor(existingCategories: readonly Category[], primaryName?: string): string`
- `suggestIconKeyForName(name: string): string`

### `FilterChip.tsx` (`src/components/ui/FilterChip.tsx`)
- Optional `accentColor?: string` prop on `FilterChipProps` to tint border/background when `selected` is true.

### `ValoraLogo.tsx` (`src/components/ui/ValoraLogo.tsx`)
- `ValoraLogo({ className?: string; size?: number })`
- `ValoraWordmark({ className?: string })` (renders lowercase `valora`)

### `ManageCategoriesModal.tsx` (`src/components/forms/ManageCategoriesModal.tsx`)
- Props: `open: boolean`, `onClose: () => void`, `categories: readonly Category[]`, `onCreateCategory: (input: CreateCategoryInput) => Promise<Category | void>`, `onToggleArchiveCategory: (category: Category) => Promise<void>`

### `QuickAddTransactionModal.tsx` (`src/components/forms/QuickAddTransactionModal.tsx`)
- Add optional `onCreateCategory?: (input: CreateCategoryInput) => Promise<Category | void>`

### `LedgerScreen.tsx` (`src/screens/LedgerScreen.tsx`)
- Add optional `onManageCategories?: () => void`

### `HomeScreen.tsx` (`src/screens/HomeScreen.tsx`)
- Update `onRefreshQuotes?: () => Promise<BatchQuoteResult> | BatchQuoteResult | void`
- Add optional `onAddAccount?: () => void`, `onAddEtf?: () => void` (or navigation-to-modal callbacks)

### `VaultScreen.tsx` (`src/screens/VaultScreen.tsx`)
- Update `onRefreshQuotes: () => Promise<BatchQuoteResult>`

### `InsightsScreen.tsx` (`src/screens/InsightsScreen.tsx`)
- Add optional props (defaulting to `[]`): `accounts?: readonly Account[]`, `holdings?: readonly EtfHolding[]`, `accountSnapshots?: readonly AccountSnapshot[]`, `etfSnapshots?: readonly EtfSnapshot[]`

### `PortfolioColumnsChart.tsx` (`src/components/charts/PortfolioColumnsChart.tsx`)
- Props: `timeline: readonly NetWorthTimelinePoint[]`, `currency: string`, `privacyMask?: boolean`
