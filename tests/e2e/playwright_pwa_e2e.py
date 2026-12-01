#!/usr/bin/env python3
"""
Valora PWA E2E Verification Script (Playwright + Headless Chromium).
Tests the built `dist/` bundle via `npx vite preview`:
  1. App boot + zero console/page errors
  2. Service Worker registration + Airplane Mode (offline) reload
  3. Ledger navigation + Quick-Add transaction + reload persistence
  4. Snapshots view rendering
  5. Insights view rendering
  6. Vault view + Theme toggle (Light/Dark) + .db export/import controls
"""

import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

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
        console_errors: list[str] = []
        page_errors: list[str] = []

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1280, "height": 800})
            page = context.new_page()

            page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            page.on("pageerror", lambda err: page_errors.append(str(err)))

            # 1. App Boot
            page.goto(BASE_URL, wait_until="networkidle")
            page.wait_for_timeout(500)
            body_text = page.locator("body").inner_text().strip()
            assert len(body_text) > 0, "App rendered an empty body"
            print("[PASS] 1. App boot rendered content")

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
            print("[PASS] 2a. Service Worker active")

            context.set_offline(True)
            page.reload(wait_until="domcontentloaded")
            page.wait_for_timeout(600)
            offline_text = page.locator("body").inner_text().strip()
            assert len(offline_text) > 0, "App failed to boot in offline Airplane Mode"
            context.set_offline(False)
            print("[PASS] 2b. Offline Airplane Mode reload succeeded")

            # 3. Ledger Navigation & Quick-Add Transaction
            ledger_nav = page.get_by_role("button", name="Ledger").or_(page.get_by_role("link", name="Ledger")).first
            ledger_nav.click()
            page.wait_for_timeout(300)

            add_btn = page.get_by_role("button", name="Add").or_(
                page.locator("button[aria-label*='Add' i], button:has-text('+')")
            ).first
            add_btn.click()
            page.wait_for_timeout(300)

            amount_input = page.locator("input[type='number'], input[inputmode='decimal']").first
            amount_input.fill("14.75")
            notes_input = page.locator("input[data-testid='tx-notes-input']").first
            if notes_input.count() > 0:
                notes_input.fill("Playwright E2E Espresso")

            save_btn = page.get_by_role("button", name="Save").or_(
                page.locator("button[type='submit']")
            ).first
            save_btn.click()
            page.wait_for_timeout(500)

            assert "14.75" in page.locator("body").inner_text(), "Added transaction amount not visible in Ledger"
            page.reload(wait_until="networkidle")
            page.get_by_role("button", name="Ledger").or_(page.get_by_role("link", name="Ledger")).first.click()
            page.wait_for_timeout(400)
            assert "14.75" in page.locator("body").inner_text(), "Transaction did not persist across reload"
            print("[PASS] 3. Ledger Quick-Add & reload persistence")

            # 4. Snapshots Navigation
            snap_nav = page.get_by_role("button", name="Snapshots").or_(page.get_by_role("link", name="Snapshots")).first
            snap_nav.click()
            page.wait_for_timeout(300)
            assert len(page.locator("body").inner_text().strip()) > 0
            print("[PASS] 4. Snapshots view rendered")

            # 5. Insights Navigation
            ins_nav = page.get_by_role("button", name="Insights").or_(page.get_by_role("link", name="Insights")).first
            ins_nav.click()
            page.wait_for_timeout(300)
            assert len(page.locator("body").inner_text().strip()) > 0
            print("[PASS] 5. Insights view rendered")

            # 6. Vault Navigation, Theme Toggle & .db Export/Import Controls
            vault_nav = page.get_by_role("button", name="Vault").or_(page.get_by_role("link", name="Vault")).first
            vault_nav.click()
            page.wait_for_timeout(300)

            dark_btn = page.get_by_role("tab", name="Dark").first
            assert dark_btn.count() > 0, "Dark theme tab control not found"
            dark_btn.click()
            page.wait_for_timeout(200)
            is_dark = page.evaluate("document.documentElement.classList.contains('dark')")
            assert is_dark, "Theme toggle to Dark did not add .dark class on <html>"
            print("[PASS] 6a. Theme toggle (Dark) verified")

            vault_text = page.locator("body").inner_text()
            assert "valora.db" in vault_text or "Export" in vault_text, "Vault export/import controls missing"
            print("[PASS] 6b. Vault .db export/import controls visible")

            # Assert zero console/page errors
            assert len(page_errors) == 0, f"Uncaught page errors: {page_errors}"
            assert len(console_errors) == 0, f"Console errors: {console_errors}"
            print("[PASS] 7. Zero console/page errors")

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
