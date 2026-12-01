# TEST_READY — Valora Opaque-Box E2E Test Suite

## 1. Test Runner Commands

```bash
# 1. TypeScript typecheck
npm run typecheck

# 2. Full Vitest E2E Suite (Tiers 1–4)
npx vitest run tests/e2e

# 3. Full Unit + Integration + E2E Suite
npm test

# 4. Playwright Headless Chromium PWA E2E (requires built dist/)
npm run build && python3 tests/e2e/playwright_pwa_e2e.py
```

---

## 2. Coverage Summary

| Tier | File | Test Count | Focus |
|---|---|---:|---|
| **Tier 1** | `tests/e2e/tier1_features.e2e.test.ts` | 25 | Feature coverage (`>= 5` tests per major feature area: M1 SQLite/Repos, M2 Migrator/CSV, M3 Analytics/FIRE, M4 Sync/Row Merge, M6 Security/Quotes/PWA) |
| **Tier 2** | `tests/e2e/tier2_boundaries.e2e.test.ts` | 25 | Boundary & corner cases (`>= 5` tests per feature area: corrupt `.db` rollback, SQL/CSV formula injection, empty/zero/negative analytics, conflict edge cases, tampered AES-GCM) |
| **Tier 3** | `tests/e2e/tier3_pairwise.e2e.test.ts` | 6 | Cross-feature pairwise combinations (Migrator×Analytics, Repos×Analytics, Repos×CSV, Migrator×Merger, Security×DB, Quotes×Holdings×Snapshots) |
| **Tier 4** | `tests/e2e/tier4_scenarios.e2e.test.ts` | 5 | End-to-end real-world workloads (`mpnwt.xlsx` CLI->Analytics, multi-device offline merge+conflict, export/corrupt-rollback/restore, PIN+AES-256 backup, browser `.xlsx`->quotes->CSV->recap) |
| **Tier 4 (PWA)** | `tests/e2e/playwright_pwa_e2e.py` | 1 script (7 checks) | Built `dist/` via `vite preview`: app boot, SW registration, Airplane Mode offline reload, Ledger Quick-Add persistence, Snapshots, Insights, Vault theme toggle & `.db` controls, zero console errors |

**Total Vitest E2E Tests**: `61` tests across 4 files + `1` Playwright Chromium PWA E2E script.

---

## 3. Feature Checklist (Derived from `PROJECT.md § Feature Inventory`)

- [x] **M1 (Features 2, 3)**: Schema v1 (9 tables, 44 categories), `TransactionsRepo` / `AccountsRepo` / `HoldingsRepo` / `SnapshotsRepo`, soft deletes, `local_dirty='1'`, `monthly_snapshots` recomputation, `.db` export/import & `.bak` rollback
- [x] **M2 (Features 4, 5)**: Python CLI `scripts/migrate_mpnwt_to_sqlite.py` & browser `mpnwtExcelImporter.ts` against `/home/antigravity/mpnwt.xlsx` (44 categories, 699 txs, `2022-12`..`2026-12`, `2026-12` NW `€33,980.25`, deterministic UUIDv5, pre-ledger overrides, `FIRE (IDEAL)`), formula-safe `csvExporter.ts`
- [x] **M3 (Feature 6)**: `src/domain/analytics.ts` (NW timeline, MoM/YoY, 12M moving avg, 18M non-zero burn `€1,625.53`, 1Y no-income runway, Expenses Breakdown `YYYY-MM`/`YYYY`/`ALL`, Monthly Category Recap Matrix, FIRE `€560,000` FU number & safe allowances)
- [x] **M4 (Features 8, 9)**: `sqliteRowMerger.ts` (one-sided, multi-device non-conflicting, tombstone propagation, same-row `RowConflict` detection & `local`/`remote`/`both` resolution) + `syncOrchestrator.ts` (`NEEDS_RECONNECT`)
- [x] **M6 (Feature 11)**: PBKDF2-SHA256 `pinLock.ts`, AES-256-GCM `encryptedBackup.ts`, `quoteFetcher.ts` (TwelveData/Finnhub), credential isolation in `valora.db`, Workbox `.wasm` precache & `manifest.webmanifest`
- [x] **M5 + M6 UI/PWA (Features 10, 11)**: `playwright_pwa_e2e.py` covering `dist/` boot, offline SW, Ledger, Snapshots, Insights, Vault, Dark theme toggle, and zero console/page errors

---

## 4. Note on Parallel Workstream Status
Because `M_E2E` was authored in parallel with `M1`–`M6`, tests dynamically load `src/*` modules at Vitest runtime via `tests/e2e/_helpers.ts` (`loadSrcModule`). Until `M1`–`M6` complete their respective modules, unimplemented module tests fail with `Module not implemented yet: src/<module>.ts`; once `M1`–`M6` land, `M_FINAL` runs `npx vitest run tests/e2e` and `python3 tests/e2e/playwright_pwa_e2e.py` for 100% E2E verification.
