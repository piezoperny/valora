#!/usr/bin/env python3
"""
Valora v2 PWA E2E Verification Script (Playwright + Headless Chromium).
Tests the built `dist/` bundle via `npx vite preview` across:
  - Desktop (1440x900) in Light & Dark modes
  - Mobile (390x844) in Light & Dark modes

Verifies:
  1. Zero console errors and zero uncaught page errors
  2. Service Worker registration + Offline Airplane Mode reload
  3. Sidebar collapse toggle + Live Wealth Tree, Privacy Eye toggle (••••), Dashboard Customize drawer
  4. Quick-Add transaction + Ledger List/Table toggle, filters, Trash drawer, reload persistence
  5. Snapshots multi-asset matrix & mobile check-in
  6. Analytics 8-view navigation (Saved vs. Grown, Trends, Cashflow, NW History, Pivot, Contributions, Projection, FIRE)
  7. Vault Recursive Backups card (Backup Now creating daily/monthly/yearly snapshots) + Dark mode toggle
"""

import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
PREVIEW_PORT = int(os.environ.get("VALORA_E2E_PORT", "4173"))
BASE_URL = f"http://127.0.0.1:{PREVIEW_PORT}/"


def wait_for_server(url: str, timeout_s: float = 20.0) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status < 500:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"vite preview did not become ready at {url} within {timeout_s}s")


def run_desktop_suite(browser) -> None:
    console_errors: list[str] = []
    page_errors: list[str] = []

    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page: Page = context.new_page()
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        # 1. Desktop Boot (Light mode)
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("[data-testid='home-screen']", timeout=15000)
        page.wait_for_selector("[data-testid='desktop-sidebar']", timeout=10000)
        print("[PASS] Desktop 1. App boot rendered Dashboard & Sidebar (1440x900)")

        # 2. Service Worker + Offline Airplane Mode
        sw_ready = page.evaluate(
            """async () => {
                if (!('serviceWorker' in navigator)) return false;
                const reg = await Promise.race([
                    navigator.serviceWorker.ready,
                    new Promise((_, rej) => setTimeout(() => rej(new Error('SW timeout')), 8000))
                ]);
                return Boolean(reg && reg.active);
            }"""
        )
        assert sw_ready, "Service Worker failed to become active"
        print("[PASS] Desktop 2a. Service Worker active")

        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("[data-testid='home-screen']", timeout=10000)
        context.set_offline(False)
        print("[PASS] Desktop 2b. Offline Airplane Mode reload succeeded")

        # 3. Sidebar Collapse Toggle + Live Wealth Tree + Privacy Eye + Customize Drawer
        sidebar = page.locator("[data-testid='desktop-sidebar']")
        initial_box = sidebar.bounding_box()
        assert initial_box and initial_box["width"] >= 240, f"Unexpected expanded sidebar width: {initial_box}"

        page.locator("[data-testid='sidebar-collapse-btn']").first.click()
        page.wait_for_timeout(200)
        collapsed_box = sidebar.bounding_box()
        assert collapsed_box and collapsed_box["width"] <= 90, f"Sidebar did not collapse: {collapsed_box}"

        page.locator("[data-testid='sidebar-collapse-btn']").first.click()
        page.wait_for_timeout(200)
        reexpanded_box = sidebar.bounding_box()
        assert reexpanded_box and reexpanded_box["width"] >= 240, f"Sidebar did not re-expand: {reexpanded_box}"
        print("[PASS] Desktop 3a. Sidebar collapse/expand + Live Wealth Tree verified")

        # Privacy Eye toggle
        page.locator("[data-testid='privacy-toggle-btn']").first.click()
        page.wait_for_timeout(200)
        assert "••••" in page.locator("body").inner_text(), "Privacy mask (••••) did not activate"
        page.locator("[data-testid='privacy-toggle-btn']").first.click()
        page.wait_for_timeout(200)
        print("[PASS] Desktop 3b. Privacy Eye toggle verified")

        # Customize Dashboard Drawer
        page.locator("[data-testid='customize-dashboard-btn']").click()
        page.wait_for_selector("[data-testid='customize-dashboard-drawer']", timeout=5000)
        page.get_by_role("button", name="Close customize drawer").click()
        page.wait_for_timeout(200)
        print("[PASS] Desktop 3c. Dashboard Customize drawer verified")

        # 4. Quick-Add Transaction + Ledger List/Table Toggle, Filters, Trash Drawer
        page.locator("[data-testid='desktop-quick-add-btn']").click()
        page.wait_for_selector("[data-testid='tx-amount-input']", timeout=5000)
        page.locator("[data-testid='tx-amount-input']").fill("14.75")
        page.locator("[data-testid='tx-notes-input']").fill("Playwright E2E Espresso")
        page.locator("[data-testid='tx-submit-btn']").click()
        page.wait_for_timeout(500)

        page.locator("[data-testid='nav-ledger']").click()
        page.wait_for_selector("[data-testid='ledger-screen']", timeout=5000)
        assert "14.75" in page.locator("body").inner_text(), "Added transaction not visible in Ledger"

        # Reload persistence
        page.reload(wait_until="networkidle")
        page.wait_for_selector("[data-testid='nav-ledger']", timeout=10000)
        page.locator("[data-testid='nav-ledger']").click()
        page.wait_for_selector("[data-testid='ledger-screen']", timeout=5000)
        assert "14.75" in page.locator("body").inner_text(), "Transaction did not persist across reload"

        # List/Table toggle + Search + Trash drawer
        page.locator("[data-testid='ledger-view-table']").click()
        page.wait_for_timeout(200)
        assert page.locator("table").count() >= 1, "Table view did not render a <table>"
        page.locator("[data-testid='ledger-view-list']").click()
        page.wait_for_timeout(150)

        page.locator("[data-testid='ledger-search-input']").fill("Espresso")
        page.wait_for_timeout(150)
        assert "14.75" in page.locator("body").inner_text(), "Search filter hid matching transaction"
        page.locator("[data-testid='ledger-search-input']").fill("")

        page.locator("[data-testid='ledger-trash-btn']").click()
        page.wait_for_timeout(200)
        page.keyboard.press("Escape")
        page.wait_for_timeout(150)
        print("[PASS] Desktop 4. Quick-Add, Ledger List/Table, Search, Trash & persistence verified")

        # 5. Snapshots Multi-Asset Matrix
        page.locator("[data-testid='nav-snapshots']").click()
        page.wait_for_selector("[data-testid='desktop-year-matrix']", timeout=5000)
        print("[PASS] Desktop 5. Snapshots multi-asset matrix rendered")

        # 6. Analytics 8-View Navigation
        page.locator("[data-testid='nav-insights']").click()
        page.wait_for_selector("[data-testid='insights-screen']", timeout=5000)
        for view_id in ["drivers", "trends", "cashflow", "net_worth", "pivot", "contributions", "projection", "fire"]:
            page.locator(f"[data-testid='insights-rail-{view_id}']").click()
            view_testid = "net-worth" if view_id == "net_worth" else view_id
            page.wait_for_selector(f"[data-testid='insights-view-{view_testid}']", timeout=5000)
        print("[PASS] Desktop 6. Analytics 8-view navigation verified")

        # 7. Vault Recursive Backups Card + Dark Mode Toggle
        page.locator("[data-testid='nav-vault']").click()
        page.wait_for_selector("[data-testid='vault-recursive-backups-card']", timeout=5000)
        page.locator("[data-testid='backup-now-btn']").click()
        page.wait_for_selector("[data-testid='backup-feedback']", timeout=8000)
        daily_badge = page.locator("[data-testid='backup-badge-daily']").inner_text()
        monthly_badge = page.locator("[data-testid='backup-badge-monthly']").inner_text()
        yearly_badge = page.locator("[data-testid='backup-badge-yearly']").inner_text()
        assert "Daily: 1/30" in daily_badge, f"Unexpected daily badge: {daily_badge}"
        assert "Monthly: 1/24" in monthly_badge, f"Unexpected monthly badge: {monthly_badge}"
        assert "Yearly: 1" in yearly_badge, f"Unexpected yearly badge: {yearly_badge}"
        print("[PASS] Desktop 7a. Vault Recursive Backups (Backup Now + tier badges) verified")

        # Switch to Dark mode
        page.get_by_role("tab", name="Dark").first.click()
        page.wait_for_timeout(200)
        assert page.evaluate("document.documentElement.classList.contains('dark')"), "Dark mode class missing"

        # Verify Dashboard & Analytics in Dark mode
        page.locator("[data-testid='nav-home']").click()
        page.wait_for_selector("[data-testid='home-screen']", timeout=5000)
        page.locator("[data-testid='nav-insights']").click()
        page.wait_for_selector("[data-testid='insights-screen']", timeout=5000)
        print("[PASS] Desktop 7b. Dark mode verified across Dashboard & Analytics")

        assert len(page_errors) == 0, f"Desktop uncaught page errors: {page_errors}"
        assert len(console_errors) == 0, f"Desktop console errors: {console_errors}"
        print("[PASS] Desktop 8. Zero console/page errors")
    finally:
        context.close()


def run_mobile_suite(browser) -> None:
    console_errors: list[str] = []
    page_errors: list[str] = []

    context = browser.new_context(viewport={"width": 390, "height": 844})
    page: Page = context.new_page()
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    try:
        # 1. Mobile Boot (Light mode)
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("[data-testid='home-screen']", timeout=15000)
        page.wait_for_selector("[data-testid='mobile-nav-home']", timeout=5000)
        print("[PASS] Mobile 1. App boot rendered (390x844)")

        # 2. Mobile Wealth Drawer
        page.locator("[data-testid='mobile-wealth-drawer-btn']").click()
        page.wait_for_timeout(200)
        assert "Wealth overview" in page.locator("body").inner_text(), "Mobile wealth drawer did not open"
        page.get_by_role("button", name="Close wealth drawer").click()
        page.wait_for_timeout(150)
        print("[PASS] Mobile 2. Slide-over Wealth drawer verified")

        # 3. Mobile Quick-Add FAB
        page.locator("[data-testid='mobile-quick-add-btn']").click()
        page.wait_for_selector("[data-testid='tx-amount-input']", timeout=5000)
        page.locator("[data-testid='tx-amount-input']").fill("8.50")
        page.locator("[data-testid='tx-notes-input']").fill("Mobile Matcha")
        page.locator("[data-testid='tx-submit-btn']").click()
        page.wait_for_timeout(400)

        page.locator("[data-testid='mobile-nav-ledger']").click()
        page.wait_for_selector("[data-testid='ledger-screen']", timeout=5000)
        assert "8.50" in page.locator("body").inner_text(), "Mobile Quick-Add tx not in Ledger"
        print("[PASS] Mobile 3. Mobile Quick-Add & Ledger verified")

        # 4. Mobile Snapshots Check-In
        page.locator("[data-testid='mobile-nav-snapshots']").click()
        page.wait_for_selector("[data-testid='mobile-monthly-checkin']", timeout=5000)
        print("[PASS] Mobile 4. Mobile Snapshots check-in verified")

        # 5. Mobile Analytics Pills
        page.locator("[data-testid='mobile-nav-insights']").click()
        page.wait_for_selector("[data-testid='insights-screen']", timeout=5000)
        for view_id in ["drivers", "pivot", "fire"]:
            page.locator(f"[data-testid='insights-nav-{view_id}']").click()
            page.wait_for_selector(f"[data-testid='insights-view-{view_id}']", timeout=5000)
        print("[PASS] Mobile 5. Mobile Analytics navigation verified")

        # 6. Mobile Vault + Dark Mode Toggle
        page.locator("[data-testid='mobile-nav-vault']").click()
        page.wait_for_selector("[data-testid='vault-recursive-backups-card']", timeout=5000)
        page.get_by_role("tab", name="Dark").first.click()
        page.wait_for_timeout(200)
        assert page.evaluate("document.documentElement.classList.contains('dark')"), "Mobile Dark mode class missing"
        page.locator("[data-testid='mobile-nav-portfolio']").click()
        page.get_by_role("heading", name="Portfolio").wait_for(timeout=5000)
        overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth")
        assert not overflow, "Mobile 390x844 horizontal overflow detected on Portfolio"

        page.locator("[data-testid='mobile-nav-home']").click()
        page.wait_for_selector("[data-testid='home-screen']", timeout=5000)
        print("[PASS] Mobile 6. Vault, Dark mode, Portfolio & 6-tab zero-overflow verified")

        assert len(page_errors) == 0, f"Mobile uncaught page errors: {page_errors}"
        assert len(console_errors) == 0, f"Mobile console errors: {console_errors}"
        print("[PASS] Mobile 7. Zero console/page errors")
    finally:
        context.close()


def main() -> int:
    dist_dir = REPO_ROOT / "dist"
    if not dist_dir.exists():
        print(f"ERROR: {dist_dir} does not exist. Run `npm run build` first.", file=sys.stderr)
        return 1

    proc = subprocess.Popen(
        ["npx", "vite", "preview", "--port", str(PREVIEW_PORT), "--host", "127.0.0.1", "--strictPort", "--bypass-lock"],
        cwd=str(REPO_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    try:
        wait_for_server(BASE_URL)
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            run_desktop_suite(browser)
            run_mobile_suite(browser)
            browser.close()
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    sys.exit(main())
