# TEST_INFRA — Valora Opaque-Box E2E Test Infrastructure

## 1. Purpose & Methodology
This test infrastructure defines the **requirement-driven, opaque-box E2E test suite** for **Valora** (`M_E2E`), derived directly from:
- `.agents/teamwork/ORIGINAL_REQUEST.md`
- `PROJECT.md` (§ Architecture, § Feature Inventory, § Interface Contracts)
- `valora_hydrogen_plan.md` (§ 2 Canonical SQLite Schema Contract, § 3 Sync Architecture, § 4 Workstreams, § 5 Definition of Done)
- Reference workbook ground truth: `/home/antigravity/mpnwt.xlsx` (44 categories, 699 transactions, `2022-12`..`2026-12` snapshots, `2026-12` Net Worth `€33,980.25`, `FIRE (IDEAL)` `1400` / `0.03` / `560000`, `over time` 18M burn `€1,625.53`).

All tests are **opaque-box**: they interact exclusively through public CLI entrypoints (`scripts/migrate_mpnwt_to_sqlite.py`), public TypeScript module interfaces (`src/db/`, `src/importers/`, `src/domain/`, `src/sync/`, `src/security/`, `src/market/`), canonical SQLite schema contracts (`@sqlite.org/sqlite-wasm` / `sqlite3`), and the built PWA UI (`vite preview` + Playwright headless Chromium).

---

## 2. Test Suite Layout
| File | Runner | Scope |
|---|---|---|
| `tests/e2e/_helpers.ts` | Vitest | Shared opaque-box loaders, SQLite-WASM schema/fixture helpers, scratch dir management |
| `tests/e2e/tier1_features.e2e.test.ts` | Vitest (`node` / `jsdom`) | **Tier 1**: Feature Coverage (`>= 5` tests per major feature area) |
| `tests/e2e/tier2_boundaries.e2e.test.ts` | Vitest (`node` / `jsdom`) | **Tier 2**: Boundary & Corner Cases (`>= 5` tests per feature area) |
| `tests/e2e/tier3_pairwise.e2e.test.ts` | Vitest (`node`) | **Tier 3**: Cross-Feature Pairwise Combinations |
| `tests/e2e/tier4_scenarios.e2e.test.ts` | Vitest (`node`) | **Tier 4**: Real-World End-to-End Workloads |
| `tests/e2e/playwright_pwa_e2e.py` | Python 3 + Playwright | **Tier 4 (Browser PWA)**: Built `dist/` boot, Airplane Mode offline SW, Ledger/Snapshots/Insights/Vault UI, zero console errors |

---

## 3. Four-Tier Coverage Matrix

### Tier 1 — Feature Coverage (`>= 5` tests per major feature area)
1. **SQLite-WASM Engine, Schema & CRUD Repositories (M1: Features 2, 3)** — 5+ tests
   - Canonical schema v1 (`user_version = 1`, `foreign_keys = ON`, 9 tables, 44 seeded categories)
   - `TransactionsRepo` CRUD + soft delete (`deleted_at_ms`) + `_sync_meta.local_dirty = '1'`
   - `AccountsRepo` & `HoldingsRepo` CRUD + `updated_at_ms` stamping
   - `SnapshotsRepo` upsert + automatic `monthly_snapshots` recomputation (`total_liquidity`, `total_stocks`, `total_net_worth`)
   - `exportDatabaseBytes()` (`SQLite format 3\0`, `PRAGMA quick_check == 'ok'`) + `importDatabaseBytes()` roundtrip
2. **`mpnwt.xlsx` CLI & Browser Migrator + CSV Exporter (M2: Features 4, 5)** — 5+ tests
   - Python CLI (`scripts/migrate_mpnwt_to_sqlite.py`) on `/home/antigravity/mpnwt.xlsx` -> 44 categories, 699 transactions, `2022-12`..`2026-12`, `2026-12` NW `€33,980.25`
   - Deterministic UUIDv5 idempotency across repeated CLI runs
   - Browser `mpnwtExcelImporter.ts` (`fflate` + `DOMParser`) produces matching counts and `2026-12` NW
   - Pre-ledger `override_income` / `override_expenses` (`2023-01`..`2024-04`) and `FIRE (IDEAL)` (`1400`, `0.03`) persisted
   - `csvExporter.ts` exports non-deleted transactions in valid CSV format
3. **Financial Analytics Engine (M3: Feature 6)** — 5+ tests
   - Net Worth timeline (`income`, `expenses`, `savings`, `savings_rate_pct`, MoM `€`/`%`, YoY `€`/`%`)
   - Runway & Burn Rate (`movingAvg12m`, `avgBurn18m`, runway months, 12M no-income projection)
   - Expenses Breakdown (`YYYY-MM`, `YYYY`, `ALL` primary + secondary aggregation)
   - Monthly Category Recap Matrix (`Category × Month` 2D grid)
   - FIRE Calculator (`fuNumber = 560000`, `fiProgressPct`, `monthsLeft`, `fireDate`, `currentSafeAllowance`)
4. **Google Drive Sync & Smart Row-Level Merge (M4: Features 8, 9)** — 5+ tests
   - One-sided offline insert merge
   - Non-conflicting two-sided multi-device merge (transactions + snapshots)
   - Soft-delete tombstone propagation (`deleted_at_ms`)
   - Same-row conflict detection (`RowConflict` emitted when same `id` diverges after `last_synced_at_ms`)
   - Conflict resolution (`local`, `remote`, `both`) + `monthly_snapshots` recomputation
5. **Security, Live Quotes & PWA Integrity (M6: Feature 11)** — 5+ tests
   - PBKDF2-SHA256 PIN hash & verify (unique salts, valid/invalid PIN)
   - AES-256-GCM encrypted JSON backup export & decrypt roundtrip
   - Live ETF Quote Fetcher (TwelveData / Finnhub parsing + manual override)
   - Credential isolation (no API keys, OAuth tokens, or PIN hashes stored in `valora.db`)
   - Built `dist/` Workbox precache manifest includes `.wasm` binary and `manifest.webmanifest`

### Tier 2 — Boundary & Corner Cases (`>= 5` tests per feature area)
1. **SQLite Engine & Schema Boundaries** — 5+ tests
   - Corrupt/non-SQLite bytes rejected by `importDatabaseBytes()` with `.bak` rollback preserving prior state
   - Truncated SQLite header / missing required tables rejected
   - `CHECK` constraint enforcement on `transactions.type` and `categories.type`
   - Empty database export/import roundtrip
   - Unicode, emoji, and SQL-injection payloads in `notes` / `primary_category`
2. **Migrator & CSV Exporter Boundaries** — 5+ tests
   - CSV formula injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r` prefixes)
   - Empty `secondary_category` (153 rows) & unmapped `('vacation', 'flights')` -> `category_id = NULL`
   - Empty `2027` tab does not create zero-NW `2027-01`..`2027-12` snapshots
   - Missing / corrupt `.xlsx` fails gracefully
   - `2022-12` baseline (`Fideuram = 2875.96`) consistency
3. **Analytics Engine Boundaries** — 5+ tests
   - Empty dataset (0 transactions, 0 snapshots) -> zeroed metrics, no `NaN`
   - Zero expenses -> no division-by-zero crash in runway
   - Negative/zero savings -> `monthsLeft` / `fireDate` handled gracefully (`null` / unreachable)
   - Partial window (`< 12` months for 12M moving avg, `< 18` months for 18M burn)
   - Pre-ledger `override_income` / `override_expenses` precedence over empty ledger months
4. **Sync & Row-Level Merge Boundaries** — 5+ tests
   - Identical edits on both devices (`updated_at_ms` differs, payload equal) -> zero spurious conflicts
   - `'both'` resolution creates distinct UUID for duplicated transaction
   - Corrupt remote `.db` bytes abort merge cleanly without mutating local DB
   - Initial merge (`last_synced_at_ms = 0`) preserves rows from both independent DBs
   - Offline / HTTP `401` token expiry -> transitions to `NEEDS_RECONNECT` / `OFFLINE` while preserving `local_dirty = '1'`
5. **Security & Quotes Boundaries** — 5+ tests
   - Wrong passphrase on AES-256-GCM decrypt throws cleanly
   - Tampered ciphertext / IV rejected by GCM auth tag
   - Network offline / HTTP 429 / empty API key in `quoteFetcher` handled gracefully
   - Empty/short PIN & whitespace passphrase edge cases
   - Unicode & special characters in encrypted JSON backup

### Tier 3 — Cross-Feature Pairwise Combinations
- Migrator (`mpnwt.xlsx`) × Analytics Engine (`2026-12` NW, 18M burn, FIRE)
- CRUD Repos × Analytics Engine (mutation -> snapshot recompute -> analytics update)
- CRUD Repos × CSV Exporter (soft-delete exclusion + formula neutralization)
- Migrator × Row-Level Merger (independent deterministic UUIDv5 imports merge with 0 conflicts)
- Security (AES-256-GCM) × DB Backup/Restore
- Live Quotes × HoldingsRepo × Snapshots recomputation

### Tier 4 — Real-World Application Scenarios (`>= 5` E2E workloads)
1. **CLI `mpnwt.xlsx` Migration → SQLite Integrity → Full Analytics & FIRE Verification**
2. **Multi-Device Offline Edit → Smart Row-Level Merge → Conflict Resolution → Recomputed Snapshots**
3. **Database Export → Corrupt Import Rollback → Valid Restore Lifecycle**
4. **Security Lockdown & Encrypted Backup Lifecycle (PBKDF2 PIN + AES-256-GCM + Credential Isolation)**
5. **Playwright Headless Chromium PWA E2E (`tests/e2e/playwright_pwa_e2e.py`)**: `vite preview` over `dist/`, Service Worker offline Airplane Mode, Ledger Quick-Add, Snapshots Check-In, Insights charts, Vault `.db` export/import & theme toggle, zero console errors.

---

## 4. Execution Commands
```bash
# Typecheck
npm run typecheck

# Run Vitest E2E suite (Tiers 1–4)
npx vitest run tests/e2e

# Run Playwright PWA E2E (requires built dist/)
npm run build && python3 tests/e2e/playwright_pwa_e2e.py
```
