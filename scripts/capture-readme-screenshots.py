#!/usr/bin/env python3
"""
Captures crisp, high-DPI (2x) dark-mode screenshots of Valora for README.md,
seeded exclusively with realistic demo data from tests/fixtures/realisticDataset.ts.

Usage:
    npm run build
    python3 scripts/capture-readme-screenshots.py
"""
from __future__ import annotations

import io
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "docs" / "screenshots"
PORT = 4179
BASE_URL = f"http://127.0.0.1:{PORT}/"


def save_optimized_webp(page, filename: str) -> None:
    """Capture viewport as PNG in memory and save as crisp, high-efficiency WebP."""
    png_bytes = page.screenshot(type="png", full_page=False)
    img = Image.open(io.BytesIO(png_bytes))

    lossy_buf = io.BytesIO()
    img.save(lossy_buf, format="WEBP", quality=88, method=6)

    lossless_buf = io.BytesIO()
    img.save(lossless_buf, format="WEBP", lossless=True, method=6)

    best = (
        lossless_buf.getvalue()
        if len(lossless_buf.getvalue()) <= len(lossy_buf.getvalue())
        else lossy_buf.getvalue()
    )
    out_path = OUT_DIR / filename
    out_path.write_bytes(best)
    print(f"Saved docs/screenshots/{filename} ({len(best) / 1024:.1f} KB)")


def wait_for_server(url: str, timeout_s: float = 20.0) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Preview server at {url} did not become ready in time")


def generate_demo_db(db_path: Path) -> None:
    subprocess.run(
        ["node", str(ROOT / "scripts" / "generate-demo-db.mjs"), str(db_path)],
        cwd=str(ROOT),
        check=True,
    )


def seed_browser_via_vault_import(page, db_path: Path) -> None:
    page.goto(BASE_URL, wait_until="networkidle")
    page.wait_for_selector('[data-testid="home-screen"]', timeout=20000)

    # Navigate to Vault -> Data & Health and load the demo SQLite file
    page.click('[data-testid="nav-vault"]')
    page.wait_for_selector('[data-testid="vault-screen"]', timeout=15000)

    # Switch to Data & Health tab where Load valora.db lives
    data_tab = page.locator("button", has_text="Data & Health").first
    data_tab.click()
    page.wait_for_timeout(300)

    file_input = page.locator('input[type="file"][accept=".db,.sqlite,.sqlite3"]')
    file_input.set_input_files(str(db_path))

    # Wait for import to complete and UI to settle
    page.wait_for_timeout(1800)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if not (ROOT / "dist" / "index.html").exists():
        print("dist/ not found — running npm run build first...")
        subprocess.run(["npm", "run", "build"], cwd=str(ROOT), check=True)

    with tempfile.TemporaryDirectory() as tmpdir:
        demo_db = Path(tmpdir) / "valora-demo.db"
        generate_demo_db(demo_db)

        preview_proc = subprocess.Popen(
            ["npx", "vite", "preview", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"],
            cwd=str(ROOT),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            wait_for_server(BASE_URL)
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                context = browser.new_context(
                    viewport={"width": 1440, "height": 900},
                    device_scale_factor=2,
                    color_scheme="dark",
                )
                context.add_init_script(
                    """
                    try {
                      localStorage.setItem('valora_theme', 'dark');
                      localStorage.setItem('valora_privacy_mask_v1', '0');
                      localStorage.setItem('valora_sidebar_collapsed_v1', '0');
                    } catch {}
                    """
                )
                page = context.new_page()

                # 0. First-time setup screenshots (fresh, empty local valora.db)
                page.goto(BASE_URL, wait_until="networkidle")
                page.wait_for_selector('[data-testid="home-screen"]', timeout=20000)
                page.wait_for_timeout(500)
                save_optimized_webp(page, "setup-fresh-dashboard.webp")

                page.click('[data-testid="nav-vault"]')
                page.wait_for_selector('[data-testid="vault-screen"]', timeout=15000)
                page.wait_for_timeout(400)
                manual_keys_btn = page.locator("button", has_text="Manual Keys").first
                if manual_keys_btn.is_visible():
                    manual_keys_btn.click()
                    page.wait_for_timeout(300)
                save_optimized_webp(page, "setup-gdrive-manual-keys.webp")

                data_tab_fresh = page.locator("button", has_text="Data & Health").first
                data_tab_fresh.click()
                page.wait_for_timeout(500)
                dropzone = page.locator('[data-testid="db-dropzone"]').first
                if dropzone.count() > 0:
                    dropzone.scroll_into_view_if_needed()
                    page.wait_for_timeout(300)
                save_optimized_webp(page, "setup-vault-data-health.webp")

                # 1. Seed DB with realistic demo dataset
                seed_browser_via_vault_import(page, demo_db)

                # 2. Dashboard (Desktop 1440x900) — step back 1 month to full completed month (Nov 2026)
                page.click('[data-testid="nav-home"]')
                page.wait_for_selector('[data-testid="home-screen"]', timeout=15000)
                page.wait_for_timeout(400)
                prev_btn = page.locator('button[aria-label="Previous period"]').first
                if prev_btn.is_visible():
                    prev_btn.click()
                    page.wait_for_timeout(500)
                save_optimized_webp(page, "dashboard-desktop.webp")

                # 3. Transactions Ledger (Desktop) + CSV Import modal
                page.click('[data-testid="nav-ledger"]')
                page.wait_for_selector('[data-testid="ledger-screen"]', timeout=15000)
                page.wait_for_timeout(600)
                save_optimized_webp(page, "transactions-ledger.webp")

                csv_btn = page.locator('[data-testid="ledger-import-csv-btn"]').first
                if csv_btn.is_visible():
                    csv_btn.click()
                    page.wait_for_timeout(500)
                    save_optimized_webp(page, "setup-csv-import.webp")
                    page.keyboard.press("Escape")
                    page.wait_for_timeout(300)

                # 3b. Snapshots Matrix (Desktop)
                page.click('[data-testid="nav-snapshots"]')
                page.wait_for_selector('[data-testid="snapshots-screen"]', timeout=15000)
                page.wait_for_timeout(600)
                save_optimized_webp(page, "setup-snapshots-matrix.webp")

                # 4. Portfolio View (Desktop)
                page.click('[data-testid="nav-portfolio"]')
                page.wait_for_selector('button:has-text("Holdings")', timeout=15000)
                page.wait_for_timeout(800)
                save_optimized_webp(page, "portfolio.webp")

                # 5. Analytics — Money Flow Sankey (Desktop, Full Year 2026)
                page.click('[data-testid="nav-insights"]')
                page.wait_for_selector('[data-testid="insights-screen"]', timeout=15000)
                page.wait_for_timeout(400)
                cashflow_tab = page.locator('[data-testid="insights-screen"] button', has_text="Cash").first
                cashflow_tab.click()
                page.wait_for_selector('[data-testid="insights-view-cashflow"]', timeout=15000)
                page.wait_for_timeout(400)
                # Switch Money Flow period dropdown to Full Year (year:2026)
                period_select = page.locator('[data-testid="money-flow-period-select"]')
                if period_select.is_visible():
                    period_select.select_option("2026")
                    page.wait_for_timeout(500)
                sankey_el = page.locator('[data-testid="money-flow-sankey"]').first
                if sankey_el.count() > 0:
                    sankey_el.scroll_into_view_if_needed()
                    page.wait_for_timeout(400)
                save_optimized_webp(page, "analytics-sankey.webp")

                # 6. Vault & Sync (Desktop)
                page.click('[data-testid="nav-vault"]')
                page.wait_for_selector('[data-testid="vault-screen"]', timeout=15000)
                sync_tab = page.locator("button", has_text="Sync & Backups").first
                if sync_tab.is_visible():
                    sync_tab.click()
                page.wait_for_timeout(600)
                save_optimized_webp(page, "vault-sync.webp")

                # 7. Dashboard (Mobile 390x844 @ 2x) — step to Nov 2026 for full-month cash flow
                page.set_viewport_size({"width": 390, "height": 844})
                page.click('[data-testid="mobile-nav-home"]')
                page.wait_for_selector('[data-testid="home-screen"]', timeout=15000)
                page.wait_for_timeout(400)
                prev_btn_m = page.locator('button[aria-label="Previous period"]').first
                if prev_btn_m.is_visible():
                    prev_btn_m.click()
                    page.wait_for_timeout(500)
                save_optimized_webp(page, "dashboard-mobile.webp")

                browser.close()
        finally:
            preview_proc.terminate()
            try:
                preview_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                preview_proc.kill()


if __name__ == "__main__":
    main()
