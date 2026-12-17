---
description: Valora architecture invariants, UX/privacy rules, and living ROADMAP.md workflow for Antigravity.
---

# Valora — Agent Instructions & Guardrails (`AGENTS.md`)

Antigravity loads this file automatically on every session in this repository. Follow these rules so development never loses track across conversations.

---

## 1. Session Workflow ("Never Lose Track")

1. **Read [`ROADMAP.md`](./ROADMAP.md) first** before planning or implementing any feature, refactor, or UX change.
2. **Validate scope against Non-Goals**: If an ad-hoc idea conflicts with Valora's minimalism or re-introduces banned scope (below), flag the trade-off to the user before writing code.
3. **Boy-Scout Modularization**: Several legacy files exceed 1,400–2,700 lines (`SnapshotsMatrixScreen.tsx`, `VaultScreen.tsx`, `App.tsx`, `LedgerScreen.tsx`, `InsightsScreen.tsx`, `QuickAddTransactionModal.tsx`). **Never make these monoliths larger.** Whenever a task modifies one of them, extract the new or touched UI/state into focused subcomponents or hooks (`< 500` lines per new module).
4. **Keep [`ROADMAP.md`](./ROADMAP.md) & [`README.md`](./README.md) in sync**: Before finishing any roadmap task or phase:
   - Check off completed `[x]` tasks in `ROADMAP.md`.
   - Update the phase **Status** (`NEXT` -> `IN PROGRESS` -> `DONE`) and promote the next phase to `NEXT`.
   - Append a concise 1–2 line summary under **Completed Milestones** in `ROADMAP.md`.
   - Update `README.md` if user-facing features changed.

---

## 2. Explicit Product Bans (Do Not Re-Introduce)

- **No FIRE simulators, retirement calculators, or multi-decade compound projections** (deliberately removed).
- **No external live-quote APIs** (no TwelveData, Finnhub, Yahoo Finance, API keys, or background ticker fetchers). ETF/holding valuations use explicit **manual unit prices** and monthly snapshots.
- **No silent background transaction insertion** (recurring expenses use user-triggered 1-tap templates/presets, never hidden cron mutations).
- **No backend servers, cloud accounts, or telemetry** — Valora is 100% offline-first client-side (`@sqlite.org/sqlite-wasm` + user-owned Google Drive).

---

## 3. Codebase Map

- **Tech Stack**: React 19 + TypeScript (strict) + Vite 8 + Tailwind CSS v4 + Vitest + `@sqlite.org/sqlite-wasm` + `vite-plugin-pwa`.
- **Persistence (`src/db/*`)**:
  - `schema.sql.ts` (`SCHEMA_VERSION = 4`, 11 tables: `_sync_meta`, `categories`, `category_budgets`, `transactions`, `accounts`, `holdings`, `holding_trades`, `monthly_snapshots`, `account_snapshots`, `holding_snapshots`, `financial_settings`).
  - `sqliteWorker.ts` / `sqliteEngine.ts` (`opfs-sahpool` primary storage with IndexedDB + `.bak` fallback), `repositories.ts`, `dbClient.ts`, `migrations.ts`.
- **Sync & Backups (`src/sync/*`, `src/backup/*`)**:
  - Google Drive client (`drive.file` + Picker, in-place `PATCH` preserving Drive revision history, KeePass `setupBundle.ts`).
  - `sqliteRowMerger.ts`: row-level `ATTACH DATABASE` LWW merge (`updated_at_ms`, tombstones via `deleted_at_ms`, FK topological ordering, dynamic `PRAGMA table_info` column intersection).
  - `backupManager.ts` & `localBackupStore.ts`: recursive GFS backups (`30` daily, `24` monthly, `∞` yearly) + rolling `3`-slot `pre-sync` backup tier.
- **Pure Domain Engine (`src/domain/*`)**:
  - `ledger.ts` (`normalizeLedger` — splits, refunds, exclusions; must stay `< 10ms` on 10k rows), `wealth.ts`, `cashAdvisor.ts` (`€500`-rounded emergency runway vs. investable cash verdict), `portfolio.ts` (hybrid snapshot + trade shares, range-rebased Modified Dietz TWR %), `drivers.ts` (Saved vs. Grown), `paceAndWatchlist.ts`, `pivot.ts`, `analytics.ts`, `amountExpression.ts`.
- **UI & Screens**:
  - `src/styles/index.css` — Tailwind v4 theme tokens.
  - `src/components/ui/*` — `Card`, `TabularAmount`, `SegmentedControl`, `PillBadge`, `FilterChip`, `BottomSheetOrModal`, `DatePickerField`, `CategoryIcon`, `ValoraLogo`, `PwaUpdateBanner`.
  - `src/screens/*` — `HomeScreen`, `LedgerScreen`, `PortfolioScreen`, `SnapshotsMatrixScreen`, `InsightsScreen`, `VaultScreen`.

---

## 4. Non-Negotiable Technical & UX Invariants

### SQLite & Sync Safety
- **Zero SQL `CHECK` constraints and zero derived columns** in SQLite tables; validate enums and compute derived metrics in TypeScript (`src/domain/*`).
- **Soft-delete & LWW**: Every synced entity uses `updated_at_ms` and `deleted_at_ms` (with partial unique indexes `WHERE deleted_at_ms IS NULL` so deleted names/symbols can be reused).
- **Backward-compatible sync**: Prefer storing new user configs, presets, or entity flags in `financial_settings` (`key`/`value` JSON) or `metadata_json` rather than altering SQLite columns. Never drop or rename an existing synced column without preserving multi-device `sqliteRowMerger` compatibility across older Drive `.db` files.

### Pure Domain Math
- Keep **all** financial calculations, aggregations, and edge-case guards in pure TypeScript modules under `src/domain/*` — never inline non-trivial math inside React components.
- Every new or changed domain module requires deterministic unit tests under `tests/domain/*` (and must preserve invariants on `tests/fixtures/realisticDataset.ts`).

### Design, Typography & Privacy Mode
- **Palette & Surfaces**: Botanical Pine (`#2D7A59` light / `#4EB889` `--color-pine-text` dark), coral (`#E57373`), slate-blue (`#6089A8`), warm light surfaces (`#FAF8F5` / `#FFFFFF` / `#F3EFEA`), 3-tier charcoal dark surfaces (`#111312` / `#1A1D1B` / `#232724`).
- **Zero `uppercase`**: Never use Tailwind `uppercase` utility classes or all-caps labels anywhere in the UI (use sentence case with medium/semibold weight).
- **Tabular numbers**: Render all currency values, shares, and percentages with `TabularAmount` or `tabular-nums`.
- **Strict `privacyMask`**: Every monetary value, sensitive percentage, chart axis/tooltip, and inline editor must honor `privacyMask` (locking inline/batch balance edits behind *Reveal to edit* when masked).
- **Responsive parity**: Every feature must work cleanly on both Desktop (`>= 1024px` sidebar/table ergonomics + keyboard navigation) and Mobile/Android (`< 1024px` bottom tab bar, touch-friendly bottom sheets, zero horizontal overflow).

---

## 5. Definition of Done (Verification Gate)

Run all three commands from the repository root and fix any warnings/failures before declaring a task done:

```bash
npm run typecheck
npm test
npm run build
```
