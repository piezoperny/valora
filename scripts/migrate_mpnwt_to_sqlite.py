#!/usr/bin/env python3
"""Standalone Python 3 CLI to migrate mpnwt.xlsx into canonical valora.db (SQLite 3).

Uses ONLY Python 3 standard library modules.
Schema conforms 1:1 to valora_hydrogen_plan.md §2 (schema_version = 1).
Deterministic UUIDv5 IDs make repeated imports into the same database 100% idempotent.
"""

from __future__ import annotations

import datetime as dt
import os
import re
import sqlite3
import sys
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from typing import Dict, List, Optional, Tuple

VALORA_UUID_NAMESPACE = uuid.UUID("7f3c9e10-4b2a-4d8e-9a1b-6c5d4e3f2a10")

NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

MONTH_ABBRS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]

ACCOUNT_ALIASES: Dict[str, str] = {
    "Fideuram": "IT - Fideuram",
    "Directa": "IT - Directa",
    "BBVA": "IT - BBVA",
    "BG Saxo": "IT - BG Saxo",
    "Revolut": "IT - Revolut",
    "Cash OH": "Cash on hand",
}

ETF_ALIASES: Dict[str, str] = {
    "AMS:SWRD": "SWRD",
    "BIT:VWCE": "VWCE",
    "AMS:VWCE": "VWCE",
}

EXCHANGE_TO_QUOTE_TICKER: Dict[str, str] = {
    "AMS:SWRD": "SWRD.AS",
    "AMS:VWCE": "VWCE.AS",
    "BIT:VWCE": "VWCE.MI",
    "VWCE": "VWCE.AS",
    "SWRD": "SWRD.AS",
    "XEON": "XEON.DE",
}

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;

CREATE TABLE IF NOT EXISTS _sync_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    primary_name TEXT NOT NULL,
    secondary_name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
    icon_key TEXT NOT NULL DEFAULT 'category',
    color_hex TEXT NOT NULL DEFAULT '#9AA5B1',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL,
    UNIQUE(primary_name, secondary_name)
);

CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('withdrawal', 'deposit')),
    amount REAL NOT NULL,
    category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
    primary_category TEXT NOT NULL,
    secondary_category TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date) WHERE deleted_at_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_primary ON transactions(primary_category) WHERE deleted_at_ms IS NULL;

CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    group_type TEXT NOT NULL DEFAULT 'cash_liquidity'
        CHECK (group_type IN ('cash_liquidity', 'savings', 'cash_on_hand')),
    country_code TEXT NOT NULL DEFAULT '',
    currency TEXT NOT NULL DEFAULT 'EUR',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS etf_holdings (
    id TEXT PRIMARY KEY,
    symbol TEXT NOT NULL UNIQUE,
    quote_ticker TEXT NOT NULL,
    exchange_label TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    current_shares REAL NOT NULL DEFAULT 0.0,
    last_unit_price REAL NOT NULL DEFAULT 0.0,
    last_price_updated_at TEXT NOT NULL DEFAULT '',
    ytd_start_price REAL NOT NULL DEFAULT 0.0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS monthly_snapshots (
    id TEXT PRIMARY KEY,
    year_month TEXT NOT NULL UNIQUE,
    total_liquidity REAL NOT NULL DEFAULT 0.0,
    total_stocks REAL NOT NULL DEFAULT 0.0,
    total_net_worth REAL NOT NULL DEFAULT 0.0,
    override_income REAL DEFAULT NULL,
    override_expenses REAL DEFAULT NULL,
    notes TEXT NOT NULL DEFAULT '',
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS account_snapshots (
    id TEXT PRIMARY KEY,
    year_month TEXT NOT NULL REFERENCES monthly_snapshots(year_month) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    balance REAL NOT NULL DEFAULT 0.0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL,
    UNIQUE(year_month, account_id)
);

CREATE TABLE IF NOT EXISTS etf_snapshots (
    id TEXT PRIMARY KEY,
    year_month TEXT NOT NULL REFERENCES monthly_snapshots(year_month) ON DELETE CASCADE,
    holding_id TEXT NOT NULL REFERENCES etf_holdings(id) ON DELETE CASCADE,
    shares REAL NOT NULL DEFAULT 0.0,
    unit_price REAL NOT NULL DEFAULT 0.0,
    total_value REAL NOT NULL DEFAULT 0.0,
    updated_at_ms INTEGER NOT NULL,
    deleted_at_ms INTEGER DEFAULT NULL,
    UNIQUE(year_month, holding_id)
);

CREATE TABLE IF NOT EXISTS financial_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
"""


def det_uuid(key: str) -> str:
    return str(uuid.uuid5(VALORA_UUID_NAMESPACE, key))


def normalize_account_name(raw: str) -> str:
    cleaned = raw.strip()
    return ACCOUNT_ALIASES.get(cleaned, cleaned)


def normalize_etf_symbol(raw: str) -> str:
    cleaned = raw.strip()
    return ETF_ALIASES.get(cleaned, cleaned)


def parse_float(val: Optional[str]) -> Optional[float]:
    if val is None:
        return None
    s = val.strip()
    if not s or s == "-" or s.startswith("#"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def date_to_ms(iso_date: str) -> int:
    try:
        parsed = dt.datetime.strptime(iso_date, "%Y-%m-%d").replace(tzinfo=dt.timezone.utc)
        return int(parsed.timestamp() * 1000)
    except ValueError:
        return int(time.time() * 1000)


class XlsxReader:
    """Minimal stdlib-only XLSX XML reader."""

    def __init__(self, path: str) -> None:
        self.zf = zipfile.ZipFile(path, "r")
        self.shared_strings = self._load_shared_strings()
        self.sheet_paths = self._load_sheet_paths()

    def close(self) -> None:
        self.zf.close()

    def __enter__(self) -> "XlsxReader":
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def _load_shared_strings(self) -> List[str]:
        if "xl/sharedStrings.xml" not in self.zf.namelist():
            return []
        root = ET.fromstring(self.zf.read("xl/sharedStrings.xml"))
        return ["".join(si.itertext()) for si in root.findall(f"{{{NS_MAIN}}}si")]

    def _load_sheet_paths(self) -> Dict[str, str]:
        wb_root = ET.fromstring(self.zf.read("xl/workbook.xml"))
        rels_root = ET.fromstring(self.zf.read("xl/_rels/workbook.xml.rels"))
        rel_map: Dict[str, str] = {}
        for rel in rels_root:
            rid = rel.attrib.get("Id", "")
            target = rel.attrib.get("Target", "")
            if not target.startswith("xl/"):
                target = f"xl/{target.lstrip('/')}"
            rel_map[rid] = target

        sheets: Dict[str, str] = {}
        for sheet_el in wb_root.findall(f".//{{{NS_MAIN}}}sheet"):
            name = sheet_el.attrib.get("name", "")
            rid = sheet_el.attrib.get(f"{{{NS_REL}}}id", "")
            if rid in rel_map:
                sheets[name] = rel_map[rid]
        return sheets

    def read_sheet_rows(self, sheet_name: str) -> Dict[int, Dict[str, Tuple[Optional[str], Optional[str]]]]:
        """Returns {row_num: {col_letters: (value_str, formula_str)}}."""
        path = self.sheet_paths.get(sheet_name)
        if not path or path not in self.zf.namelist():
            return {}
        root = ET.fromstring(self.zf.read(path))
        rows: Dict[int, Dict[str, Tuple[Optional[str], Optional[str]]]] = {}
        col_re = re.compile(r"^([A-Z]+)")

        for row_el in root.findall(f".//{{{NS_MAIN}}}row"):
            r_attr = row_el.attrib.get("r")
            if not r_attr:
                continue
            r_num = int(r_attr)
            row_cells: Dict[str, Tuple[Optional[str], Optional[str]]] = {}
            for c_el in row_el.findall(f"{{{NS_MAIN}}}c"):
                ref = c_el.attrib.get("r", "")
                m = col_re.match(ref)
                if not m:
                    continue
                col = m.group(1)
                c_type = c_el.attrib.get("t", "n")
                v_el = c_el.find(f"{{{NS_MAIN}}}v")
                f_el = c_el.find(f"{{{NS_MAIN}}}f")
                f_text = f_el.text if f_el is not None else None

                val: Optional[str] = None
                if c_type == "s" and v_el is not None and v_el.text is not None:
                    idx = int(v_el.text)
                    val = self.shared_strings[idx] if 0 <= idx < len(self.shared_strings) else ""
                elif c_type == "inlineStr":
                    is_el = c_el.find(f"{{{NS_MAIN}}}is")
                    val = "".join(is_el.itertext()) if is_el is not None else ""
                elif v_el is not None:
                    val = v_el.text

                row_cells[col] = (val, f_text)
            if row_cells:
                rows[r_num] = row_cells
        return rows


def cell_val(rows: Dict[int, Dict[str, Tuple[Optional[str], Optional[str]]]], r: int, col: str) -> Optional[str]:
    return rows.get(r, {}).get(col, (None, None))[0]


def cell_formula(rows: Dict[int, Dict[str, Tuple[Optional[str], Optional[str]]]], r: int, col: str) -> Optional[str]:
    return rows.get(r, {}).get(col, (None, None))[1]


def migrate_mpnwt(xlsx_path: str, db_path: str) -> Dict[str, int]:
    now_ms = int(time.time() * 1000)

    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.executescript(SCHEMA_SQL)

    with XlsxReader(xlsx_path) as reader:
        # 1. Categories
        cat_rows = reader.read_sheet_rows("categories")
        cat_lookup: Dict[Tuple[str, str], str] = {}
        categories_count = 0

        for sort_idx, r_num in enumerate(sorted(cat_rows.keys())):
            primary = (cell_val(cat_rows, r_num, "A") or "").strip()
            secondary = (cell_val(cat_rows, r_num, "B") or "").strip()
            if not primary:
                continue
            cat_type = "income" if primary.lower() == "income" else "expense"
            cat_id = det_uuid(f"category:{primary}:{secondary}")
            cat_lookup[(primary.lower(), secondary.lower())] = cat_id

            conn.execute(
                """
                INSERT INTO categories (id, primary_name, secondary_name, type, sort_order, updated_at_ms)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    primary_name = excluded.primary_name,
                    secondary_name = excluded.secondary_name,
                    type = excluded.type,
                    sort_order = excluded.sort_order,
                    deleted_at_ms = NULL,
                    updated_at_ms = excluded.updated_at_ms
                """,
                (cat_id, primary, secondary, cat_type, sort_idx, now_ms),
            )
            categories_count += 1

        # 2. Transactions
        tx_rows = reader.read_sheet_rows("transactions")
        tx_count = 0
        for r_num in sorted(tx_rows.keys()):
            if r_num == 1:
                continue
            y_val = parse_float(cell_val(tx_rows, r_num, "A"))
            m_val = parse_float(cell_val(tx_rows, r_num, "B"))
            d_val = parse_float(cell_val(tx_rows, r_num, "C"))
            tx_kind = (cell_val(tx_rows, r_num, "D") or "").strip()
            amt_val = parse_float(cell_val(tx_rows, r_num, "E"))
            primary = (cell_val(tx_rows, r_num, "F") or "").strip()
            secondary = (cell_val(tx_rows, r_num, "G") or "").strip()
            notes = (cell_val(tx_rows, r_num, "H") or "").strip()

            if y_val is None or m_val is None or d_val is None or amt_val is None:
                continue

            year = 2000 + int(round(y_val)) if y_val < 100 else int(round(y_val))
            month = int(round(m_val))
            day = int(round(d_val))
            iso_date = f"{year:04d}-{month:02d}-{day:02d}"

            tx_type = "deposit" if (tx_kind.lower() == "deposit" or amt_val > 0) else "withdrawal"
            amount = abs(amt_val) if tx_type == "deposit" else -abs(amt_val)

            cat_id = cat_lookup.get((primary.lower(), secondary.lower()))
            tx_id = det_uuid(f"tx:{r_num}:{iso_date}:{tx_type}:{amount:.6f}:{primary}:{secondary}:{notes}")
            created_ms = date_to_ms(iso_date)

            conn.execute(
                """
                INSERT INTO transactions (
                    id, date, type, amount, category_id, primary_category,
                    secondary_category, notes, created_at_ms, updated_at_ms
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    date = excluded.date,
                    type = excluded.type,
                    amount = excluded.amount,
                    category_id = excluded.category_id,
                    primary_category = excluded.primary_category,
                    secondary_category = excluded.secondary_category,
                    notes = excluded.notes,
                    deleted_at_ms = NULL,
                    updated_at_ms = excluded.updated_at_ms
                """,
                (tx_id, iso_date, tx_type, amount, cat_id, primary, secondary, notes, created_ms, now_ms),
            )
            tx_count += 1

        # 3. Year Tabs: 2023, 2024, 2025, 2026 (skip empty 2027)
        accounts_seen: Dict[str, str] = {}
        account_order: List[str] = []
        etfs_meta: Dict[str, Dict[str, object]] = {}
        etf_order: List[str] = []

        month_cols = [(chr(ord("C") + i), i + 1) for i in range(12)]
        snapshots_count = 0

        # Track FIRE settings from 2023
        fire_monthly_target: Optional[float] = None
        fire_desired_wr: Optional[float] = None

        for year_int in (2023, 2024, 2025, 2026):
            sheet_name = str(year_int)
            rows = reader.read_sheet_rows(sheet_name)
            if not rows:
                continue

            # Identify section rows
            etf_rows: List[Tuple[int, str]] = []
            acct_rows: List[Tuple[int, str]] = []
            finance_rows: Dict[str, int] = {}
            income_row: Optional[int] = None
            expenses_row: Optional[int] = None

            section = ""
            for r_num in sorted(rows.keys()):
                label = (cell_val(rows, r_num, "A") or "").strip()
                if not label:
                    if section in ("etf", "cash"):
                        section = ""
                    continue
                if label == "Stocks / ETF":
                    section = "etf"
                    continue
                if label == "Cash - Liquidity":
                    section = "cash"
                    continue
                if label in ("NW", "NW Change", "Change %"):
                    section = ""
                    continue
                if label == "Finance":
                    section = "finance"
                    continue
                if label == "Simple Summary":
                    section = ""
                    continue
                if label == "Cash Flow":
                    section = "cashflow"
                    continue
                if label == "FIRE (IDEAL)":
                    section = "fire"
                    continue

                if section == "etf":
                    sym = normalize_etf_symbol(label)
                    etf_rows.append((r_num, sym))
                    if sym not in etfs_meta:
                        etfs_meta[sym] = {
                            "id": det_uuid(f"etf:{sym}"),
                            "symbol": sym,
                            "exchange_label": label,
                            "quote_ticker": EXCHANGE_TO_QUOTE_TICKER.get(label, EXCHANGE_TO_QUOTE_TICKER.get(sym, sym)),
                            "current_shares": 0.0,
                            "last_unit_price": 0.0,
                            "last_price_updated_at": "",
                            "ytd_start_price": 0.0,
                        }
                        etf_order.append(sym)
                elif section == "cash":
                    acct_name = normalize_account_name(label)
                    acct_rows.append((r_num, acct_name))
                    if acct_name not in accounts_seen:
                        accounts_seen[acct_name] = det_uuid(f"account:{acct_name}")
                        account_order.append(acct_name)
                elif section == "finance":
                    sym = normalize_etf_symbol(label)
                    finance_rows[sym] = r_num
                    if sym in etfs_meta:
                        etfs_meta[sym]["exchange_label"] = label
                        etfs_meta[sym]["quote_ticker"] = EXCHANGE_TO_QUOTE_TICKER.get(
                            label, EXCHANGE_TO_QUOTE_TICKER.get(sym, sym)
                        )
                        b_price = parse_float(cell_val(rows, r_num, "B"))
                        if b_price is not None:
                            etfs_meta[sym]["ytd_start_price"] = b_price
                elif section == "cashflow":
                    if label == "Income":
                        income_row = r_num
                    elif label == "Expenses":
                        expenses_row = r_num
                elif section == "fire":
                    if label == "Monthly Target Allowance":
                        val = parse_float(cell_val(rows, r_num, "C"))
                        if val is not None:
                            fire_monthly_target = val
                    elif label == "Desired WR":
                        val = parse_float(cell_val(rows, r_num, "C"))
                        if val is not None:
                            fire_desired_wr = val

            # Ensure all discovered accounts & etfs exist in DB before inserting snapshots
            for idx, acct_name in enumerate(account_order):
                acct_id = accounts_seen[acct_name]
                group_type = "cash_on_hand" if acct_name.lower() == "cash on hand" else "cash_liquidity"
                country_code = ""
                if acct_name.startswith("IT - "):
                    country_code = "IT"
                elif acct_name.startswith("ES - "):
                    country_code = "ES"
                conn.execute(
                    """
                    INSERT INTO accounts (id, name, group_type, country_code, currency, sort_order, updated_at_ms)
                    VALUES (?, ?, ?, ?, 'EUR', ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        group_type = excluded.group_type,
                        country_code = excluded.country_code,
                        sort_order = excluded.sort_order,
                        deleted_at_ms = NULL,
                        updated_at_ms = excluded.updated_at_ms
                    """,
                    (acct_id, acct_name, group_type, country_code, idx, now_ms),
                )

            for idx, sym in enumerate(etf_order):
                meta = etfs_meta[sym]
                conn.execute(
                    """
                    INSERT INTO etf_holdings (
                        id, symbol, quote_ticker, exchange_label, name,
                        current_shares, last_unit_price, last_price_updated_at, ytd_start_price,
                        sort_order, updated_at_ms
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        quote_ticker = excluded.quote_ticker,
                        exchange_label = excluded.exchange_label,
                        sort_order = excluded.sort_order,
                        deleted_at_ms = NULL,
                        updated_at_ms = excluded.updated_at_ms
                    """,
                    (
                        meta["id"], sym, meta["quote_ticker"], meta["exchange_label"], sym,
                        meta["current_shares"], meta["last_unit_price"],
                        meta["last_price_updated_at"], meta["ytd_start_price"],
                        idx, now_ms,
                    ),
                )

            # Columns to process: 2023!B as '2022-12', plus C..N as Jan..Dec
            cols_to_process: List[Tuple[str, str]] = []
            if year_int == 2023:
                cols_to_process.append(("B", "2022-12"))
            for col_letter, m_idx in month_cols:
                cols_to_process.append((col_letter, f"{year_int:04d}-{m_idx:02d}"))

            for col_letter, ym in cols_to_process:
                # Determine override_income / override_expenses for pre-ledger months
                override_inc: Optional[float] = None
                override_exp: Optional[float] = None
                if ym != "2022-12" and income_row is not None and expenses_row is not None:
                    inc_f = cell_formula(rows, income_row, col_letter) or ""
                    exp_f = cell_formula(rows, expenses_row, col_letter) or ""
                    if "SUMIFS" not in inc_f.upper() and "SUMIFS" not in exp_f.upper():
                        inc_v = parse_float(cell_val(rows, income_row, col_letter))
                        exp_v = parse_float(cell_val(rows, expenses_row, col_letter))
                        if inc_v is not None:
                            override_inc = abs(inc_v)
                        if exp_v is not None:
                            override_exp = abs(exp_v)

                # Upsert monthly_snapshot placeholder first (FK target)
                conn.execute(
                    """
                    INSERT INTO monthly_snapshots (
                        id, year_month, total_liquidity, total_stocks, total_net_worth,
                        override_income, override_expenses, notes, updated_at_ms
                    )
                    VALUES (?, ?, 0.0, 0.0, 0.0, ?, ?, '', ?)
                    ON CONFLICT(id) DO UPDATE SET
                        override_income = excluded.override_income,
                        override_expenses = excluded.override_expenses,
                        deleted_at_ms = NULL,
                        updated_at_ms = excluded.updated_at_ms
                    """,
                    (ym, ym, override_inc, override_exp, now_ms),
                )

                total_liquidity = 0.0
                for r_num, acct_name in acct_rows:
                    bal = parse_float(cell_val(rows, r_num, col_letter))
                    bal_val = bal if bal is not None else 0.0
                    total_liquidity += bal_val
                    acct_id = accounts_seen[acct_name]
                    snap_id = f"{ym}:{acct_id}"
                    conn.execute(
                        """
                        INSERT INTO account_snapshots (id, year_month, account_id, balance, updated_at_ms)
                        VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                            balance = excluded.balance,
                            deleted_at_ms = NULL,
                            updated_at_ms = excluded.updated_at_ms
                        """,
                        (snap_id, ym, acct_id, bal_val, now_ms),
                    )

                total_stocks = 0.0
                for r_num, sym in etf_rows:
                    tot = parse_float(cell_val(rows, r_num, col_letter))
                    tot_val = tot if tot is not None else 0.0
                    total_stocks += tot_val

                    fin_r = finance_rows.get(sym)
                    unit_price = parse_float(cell_val(rows, fin_r, col_letter)) if fin_r else None
                    price_val = unit_price if unit_price is not None else 0.0
                    shares_val = (tot_val / price_val) if (price_val > 0 and tot_val > 0) else 0.0

                    holding_id = str(etfs_meta[sym]["id"])
                    snap_id = f"{ym}:{holding_id}"
                    conn.execute(
                        """
                        INSERT INTO etf_snapshots (id, year_month, holding_id, shares, unit_price, total_value, updated_at_ms)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                            shares = excluded.shares,
                            unit_price = excluded.unit_price,
                            total_value = excluded.total_value,
                            deleted_at_ms = NULL,
                            updated_at_ms = excluded.updated_at_ms
                        """,
                        (snap_id, ym, holding_id, shares_val, price_val, tot_val, now_ms),
                    )

                    # Update latest ETF metadata
                    if price_val > 0:
                        etfs_meta[sym]["last_unit_price"] = price_val
                        etfs_meta[sym]["last_price_updated_at"] = ym
                    etfs_meta[sym]["current_shares"] = shares_val

                total_nw = total_liquidity + total_stocks
                conn.execute(
                    """
                    UPDATE monthly_snapshots
                    SET total_liquidity = ?, total_stocks = ?, total_net_worth = ?, updated_at_ms = ?
                    WHERE id = ?
                    """,
                    (total_liquidity, total_stocks, total_nw, now_ms, ym),
                )
                snapshots_count += 1

        # Finalize etf_holdings latest shares/prices
        for sym, meta in etfs_meta.items():
            conn.execute(
                """
                UPDATE etf_holdings
                SET current_shares = ?, last_unit_price = ?, last_price_updated_at = ?,
                    ytd_start_price = ?, updated_at_ms = ?
                WHERE id = ?
                """,
                (
                    meta["current_shares"],
                    meta["last_unit_price"],
                    meta["last_price_updated_at"],
                    meta["ytd_start_price"],
                    now_ms,
                    meta["id"],
                ),
            )

        # 4. Financial Settings
        settings = {
            "currency_symbol": "€",
            "fire_monthly_target_allowance": str(int(fire_monthly_target) if fire_monthly_target and fire_monthly_target.is_integer() else (fire_monthly_target or 1400)),
            "fire_desired_wr": str(fire_desired_wr if fire_desired_wr is not None else 0.03),
            "runway_burn_window_months": "18",
        }
        for k, v in settings.items():
            conn.execute(
                """
                INSERT INTO financial_settings (key, value, updated_at_ms)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at_ms = excluded.updated_at_ms
                """,
                (k, v, now_ms),
            )

        # 5. Sync Meta
        conn.execute(
            "INSERT OR IGNORE INTO _sync_meta (key, value) VALUES ('db_instance_id', ?)",
            (str(uuid.uuid4()),),
        )
        conn.execute(
            "INSERT INTO _sync_meta (key, value) VALUES ('local_dirty', '0') ON CONFLICT(key) DO UPDATE SET value = '0'"
        )

    conn.commit()
    conn.close()

    return {
        "categories": categories_count,
        "transactions": tx_count,
        "accounts": len(account_order),
        "etf_holdings": len(etf_order),
        "monthly_snapshots": snapshots_count,
    }


def main(argv: List[str]) -> int:
    if len(argv) != 3:
        print(f"Usage: {argv[0]} <input.xlsx> <output.db>", file=sys.stderr)
        return 1
    input_xlsx = argv[1]
    output_db = argv[2]
    if not os.path.isfile(input_xlsx):
        print(f"Error: input file not found: {input_xlsx}", file=sys.stderr)
        return 1
    stats = migrate_mpnwt(input_xlsx, output_db)
    print(
        f"Migrated {input_xlsx} -> {output_db}: "
        f"{stats['categories']} categories, {stats['transactions']} transactions, "
        f"{stats['accounts']} accounts, {stats['etf_holdings']} ETFs, "
        f"{stats['monthly_snapshots']} monthly snapshots."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
