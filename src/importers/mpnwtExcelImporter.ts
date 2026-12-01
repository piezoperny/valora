import { strFromU8, unzipSync } from 'fflate';
import type {
  Account,
  AccountSnapshot,
  Category,
  EtfHolding,
  EtfSnapshot,
  FinancialSetting,
  MonthlySnapshot,
  Transaction,
} from '../types/models';

export const VALORA_UUID_NAMESPACE = '7f3c9e10-4b2a-4d8e-9a1b-6c5d4e3f2a10';

const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const ACCOUNT_ALIASES: Record<string, string> = {
  Fideuram: 'IT - Fideuram',
  Directa: 'IT - Directa',
  BBVA: 'IT - BBVA',
  'BG Saxo': 'IT - BG Saxo',
  Revolut: 'IT - Revolut',
  'Cash OH': 'Cash on hand',
};

const ETF_ALIASES: Record<string, string> = {
  'AMS:SWRD': 'SWRD',
  'BIT:VWCE': 'VWCE',
  'AMS:VWCE': 'VWCE',
};

const EXCHANGE_TO_QUOTE_TICKER: Record<string, string> = {
  'AMS:SWRD': 'SWRD.AS',
  'AMS:VWCE': 'VWCE.AS',
  'BIT:VWCE': 'VWCE.MI',
  VWCE: 'VWCE.AS',
  SWRD: 'SWRD.AS',
  XEON: 'XEON.DE',
};

export interface MpnwtImportPayload {
  categories: Category[];
  transactions: Transaction[];
  accounts: Account[];
  etfHoldings: EtfHolding[];
  monthlySnapshots: MonthlySnapshot[];
  accountSnapshots: AccountSnapshot[];
  etfSnapshots: EtfSnapshot[];
  financialSettings: FinancialSetting[];
}

interface CellData {
  value: string | null;
  formula: string | null;
}

type SheetRows = Map<number, Map<string, CellData>>;

function parseUuidBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '');
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function sha1(data: Uint8Array): Uint8Array {
  const len = data.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);
  const rotl = (n: number, s: number) => ((n << s) | (n >>> (32 - s))) >>> 0;

  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j++) {
      w[j] = view.getUint32(i + j * 4, false);
    }
    for (let j = 16; j < 80; j++) {
      w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let j = 0; j < 80; j++) {
      let f: number;
      let k: number;
      if (j < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (j < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (j < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = (rotl(a, 5) + f + e + k + w[j]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

/**
 * Deterministic RFC 4122 UUIDv5 (SHA-1) matching Python's `uuid.uuid5`.
 */
export function uuidv5(name: string, namespace: string = VALORA_UUID_NAMESPACE): string {
  const nsBytes = parseUuidBytes(namespace);
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(nsBytes.length + nameBytes.length);
  input.set(nsBytes, 0);
  input.set(nameBytes, nsBytes.length);

  const hash = sha1(input);
  const bytes = hash.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function normalizeAccountName(raw: string): string {
  const cleaned = raw.trim();
  return ACCOUNT_ALIASES[cleaned] ?? cleaned;
}

function normalizeEtfSymbol(raw: string): string {
  const cleaned = raw.trim();
  return ETF_ALIASES[cleaned] ?? cleaned;
}

function parseFloatCell(val: string | null): number | null {
  if (val === null) return null;
  const s = val.trim();
  if (!s || s === '-' || s.startsWith('#')) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function dateToMs(isoDate: string): number {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : Date.now();
}

function parseXml(xmlText: string): Document {
  const parser = new DOMParser();
  return parser.parseFromString(xmlText, 'application/xml');
}

function readSharedStrings(files: Record<string, Uint8Array>): string[] {
  const raw = files['xl/sharedStrings.xml'];
  if (!raw) return [];
  const doc = parseXml(strFromU8(raw));
  const sis = doc.getElementsByTagName('si');
  const out: string[] = [];
  for (let i = 0; i < sis.length; i++) {
    out.push(sis[i].textContent ?? '');
  }
  return out;
}

function readSheetPaths(files: Record<string, Uint8Array>): Map<string, string> {
  const wbRaw = files['xl/workbook.xml'];
  const relsRaw = files['xl/_rels/workbook.xml.rels'];
  if (!wbRaw || !relsRaw) {
    throw new Error('Invalid XLSX archive: missing xl/workbook.xml or xl/_rels/workbook.xml.rels');
  }

  const relDoc = parseXml(strFromU8(relsRaw));
  const relMap = new Map<string, string>();
  const relEls = relDoc.getElementsByTagName('Relationship');
  for (let i = 0; i < relEls.length; i++) {
    const rel = relEls[i];
    const id = rel.getAttribute('Id') ?? '';
    let target = rel.getAttribute('Target') ?? '';
    if (!target.startsWith('xl/')) {
      target = `xl/${target.replace(/^\/+/, '')}`;
    }
    relMap.set(id, target);
  }

  const wbDoc = parseXml(strFromU8(wbRaw));
  const sheetMap = new Map<string, string>();
  const sheetEls = wbDoc.getElementsByTagName('sheet');
  for (let i = 0; i < sheetEls.length; i++) {
    const el = sheetEls[i];
    const name = el.getAttribute('name') ?? '';
    const rid = el.getAttributeNS(NS_REL, 'id') || el.getAttribute('r:id') || '';
    const target = relMap.get(rid);
    if (name && target) {
      sheetMap.set(name, target);
    }
  }
  return sheetMap;
}

function readSheetRows(
  files: Record<string, Uint8Array>,
  sheetPaths: Map<string, string>,
  sharedStrings: string[],
  sheetName: string,
): SheetRows {
  const path = sheetPaths.get(sheetName);
  const rows: SheetRows = new Map();
  if (!path || !files[path]) return rows;

  const doc = parseXml(strFromU8(files[path]));
  const rowEls = doc.getElementsByTagName('row');
  for (let i = 0; i < rowEls.length; i++) {
    const rowEl = rowEls[i];
    const rAttr = rowEl.getAttribute('r');
    if (!rAttr) continue;
    const rNum = parseInt(rAttr, 10);
    const rowCells = new Map<string, CellData>();

    const cellEls = rowEl.getElementsByTagName('c');
    for (let j = 0; j < cellEls.length; j++) {
      const cEl = cellEls[j];
      const ref = cEl.getAttribute('r') ?? '';
      const match = /^([A-Z]+)/.exec(ref);
      if (!match) continue;
      const col = match[1];
      const cType = cEl.getAttribute('t') ?? 'n';

      const vEl = cEl.getElementsByTagName('v')[0] ?? null;
      const fEl = cEl.getElementsByTagName('f')[0] ?? null;
      const formula = fEl?.textContent ?? null;

      let value: string | null = null;
      if (cType === 's' && vEl?.textContent != null) {
        const idx = parseInt(vEl.textContent, 10);
        value = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
      } else if (cType === 'inlineStr') {
        const isEl = cEl.getElementsByTagName('is')[0] ?? null;
        value = isEl?.textContent ?? '';
      } else if (vEl?.textContent != null) {
        value = vEl.textContent;
      }

      rowCells.set(col, { value, formula });
    }

    if (rowCells.size > 0) {
      rows.set(rNum, rowCells);
    }
  }
  return rows;
}

function getCellValue(rows: SheetRows, r: number, col: string): string | null {
  return rows.get(r)?.get(col)?.value ?? null;
}

function getCellFormula(rows: SheetRows, r: number, col: string): string | null {
  return rows.get(r)?.get(col)?.formula ?? null;
}

export function parseMpnwtXlsx(xlsxBytes: Uint8Array, nowMs: number = Date.now()): MpnwtImportPayload {
  const files = unzipSync(xlsxBytes);
  const sharedStrings = readSharedStrings(files);
  const sheetPaths = readSheetPaths(files);

  // 1. Categories
  const catRows = readSheetRows(files, sheetPaths, sharedStrings, 'categories');
  const catLookup = new Map<string, string>();
  const categories: Category[] = [];
  const sortedCatNums = Array.from(catRows.keys()).sort((a, b) => a - b);

  sortedCatNums.forEach((rNum, sortIdx) => {
    const primary = (getCellValue(catRows, rNum, 'A') ?? '').trim();
    const secondary = (getCellValue(catRows, rNum, 'B') ?? '').trim();
    if (!primary) return;
    const type = primary.toLowerCase() === 'income' ? 'income' : 'expense';
    const id = uuidv5(`category:${primary}:${secondary}`);
    catLookup.set(`${primary.toLowerCase()}\u0000${secondary.toLowerCase()}`, id);
    categories.push({
      id,
      primary_name: primary,
      secondary_name: secondary,
      type,
      icon_key: 'category',
      color_hex: '#9AA5B1',
      sort_order: sortIdx,
      is_archived: 0,
      updated_at_ms: nowMs,
      deleted_at_ms: null,
    });
  });

  // 2. Transactions
  const txRows = readSheetRows(files, sheetPaths, sharedStrings, 'transactions');
  const transactions: Transaction[] = [];
  const sortedTxNums = Array.from(txRows.keys()).sort((a, b) => a - b);

  for (const rNum of sortedTxNums) {
    if (rNum === 1) continue;
    const yVal = parseFloatCell(getCellValue(txRows, rNum, 'A'));
    const mVal = parseFloatCell(getCellValue(txRows, rNum, 'B'));
    const dVal = parseFloatCell(getCellValue(txRows, rNum, 'C'));
    const txKind = (getCellValue(txRows, rNum, 'D') ?? '').trim();
    const amtVal = parseFloatCell(getCellValue(txRows, rNum, 'E'));
    const primary = (getCellValue(txRows, rNum, 'F') ?? '').trim();
    const secondary = (getCellValue(txRows, rNum, 'G') ?? '').trim();
    const notes = (getCellValue(txRows, rNum, 'H') ?? '').trim();

    if (yVal === null || mVal === null || dVal === null || amtVal === null) continue;

    const year = yVal < 100 ? 2000 + Math.round(yVal) : Math.round(yVal);
    const month = Math.round(mVal);
    const day = Math.round(dVal);
    const isoDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const type = txKind.toLowerCase() === 'deposit' || amtVal > 0 ? 'deposit' : 'withdrawal';
    const amount = type === 'deposit' ? Math.abs(amtVal) : -Math.abs(amtVal);
    const categoryId = catLookup.get(`${primary.toLowerCase()}\u0000${secondary.toLowerCase()}`) ?? null;
    const id = uuidv5(`tx:${rNum}:${isoDate}:${type}:${amount.toFixed(6)}:${primary}:${secondary}:${notes}`);

    transactions.push({
      id,
      date: isoDate,
      type,
      amount,
      category_id: categoryId,
      primary_category: primary,
      secondary_category: secondary,
      notes,
      created_at_ms: dateToMs(isoDate),
      updated_at_ms: nowMs,
      deleted_at_ms: null,
    });
  }

  // 3. Year Tabs: 2023, 2024, 2025, 2026 (skip empty 2027)
  const accountsMap = new Map<string, Account>();
  const etfsMap = new Map<string, EtfHolding>();
  const monthlySnapshots: MonthlySnapshot[] = [];
  const accountSnapshots: AccountSnapshot[] = [];
  const etfSnapshots: EtfSnapshot[] = [];

  let fireMonthlyTarget: number | null = null;
  let fireDesiredWr: number | null = null;

  const monthCols = Array.from({ length: 12 }, (_, i) => ({
    col: String.fromCharCode(67 + i), // 'C'..'N'
    month: i + 1,
  }));

  for (const yearInt of [2023, 2024, 2025, 2026]) {
    const rows = readSheetRows(files, sheetPaths, sharedStrings, String(yearInt));
    if (rows.size === 0) continue;

    const etfRows: Array<{ rNum: number; sym: string }> = [];
    const acctRows: Array<{ rNum: number; name: string }> = [];
    const financeRows = new Map<string, number>();
    let incomeRow: number | null = null;
    let expensesRow: number | null = null;
    let section = '';

    const sortedRowNums = Array.from(rows.keys()).sort((a, b) => a - b);
    for (const rNum of sortedRowNums) {
      const label = (getCellValue(rows, rNum, 'A') ?? '').trim();
      if (!label) {
        if (section === 'etf' || section === 'cash') section = '';
        continue;
      }
      if (label === 'Stocks / ETF') {
        section = 'etf';
        continue;
      }
      if (label === 'Cash - Liquidity') {
        section = 'cash';
        continue;
      }
      if (label === 'NW' || label === 'NW Change' || label === 'Change %' || label === 'Simple Summary') {
        section = '';
        continue;
      }
      if (label === 'Finance') {
        section = 'finance';
        continue;
      }
      if (label === 'Cash Flow') {
        section = 'cashflow';
        continue;
      }
      if (label === 'FIRE (IDEAL)') {
        section = 'fire';
        continue;
      }

      if (section === 'etf') {
        const sym = normalizeEtfSymbol(label);
        etfRows.push({ rNum, sym });
        if (!etfsMap.has(sym)) {
          etfsMap.set(sym, {
            id: uuidv5(`etf:${sym}`),
            symbol: sym,
            quote_ticker: EXCHANGE_TO_QUOTE_TICKER[label] ?? EXCHANGE_TO_QUOTE_TICKER[sym] ?? sym,
            exchange_label: label,
            name: sym,
            current_shares: 0,
            last_unit_price: 0,
            last_price_updated_at: '',
            ytd_start_price: 0,
            sort_order: etfsMap.size,
            is_archived: 0,
            updated_at_ms: nowMs,
            deleted_at_ms: null,
          });
        }
      } else if (section === 'cash') {
        const name = normalizeAccountName(label);
        acctRows.push({ rNum, name });
        if (!accountsMap.has(name)) {
          const groupType = name.toLowerCase() === 'cash on hand' ? 'cash_on_hand' : 'cash_liquidity';
          const countryCode = name.startsWith('IT - ') ? 'IT' : name.startsWith('ES - ') ? 'ES' : '';
          accountsMap.set(name, {
            id: uuidv5(`account:${name}`),
            name,
            group_type: groupType,
            country_code: countryCode,
            currency: 'EUR',
            sort_order: accountsMap.size,
            is_archived: 0,
            updated_at_ms: nowMs,
            deleted_at_ms: null,
          });
        }
      } else if (section === 'finance') {
        const sym = normalizeEtfSymbol(label);
        financeRows.set(sym, rNum);
        const holding = etfsMap.get(sym);
        if (holding) {
          holding.exchange_label = label;
          holding.quote_ticker = EXCHANGE_TO_QUOTE_TICKER[label] ?? EXCHANGE_TO_QUOTE_TICKER[sym] ?? sym;
          const bPrice = parseFloatCell(getCellValue(rows, rNum, 'B'));
          if (bPrice !== null) {
            holding.ytd_start_price = bPrice;
          }
        }
      } else if (section === 'cashflow') {
        if (label === 'Income') incomeRow = rNum;
        else if (label === 'Expenses') expensesRow = rNum;
      } else if (section === 'fire') {
        if (label === 'Monthly Target Allowance') {
          const v = parseFloatCell(getCellValue(rows, rNum, 'C'));
          if (v !== null) fireMonthlyTarget = v;
        } else if (label === 'Desired WR') {
          const v = parseFloatCell(getCellValue(rows, rNum, 'C'));
          if (v !== null) fireDesiredWr = v;
        }
      }
    }

    const colsToProcess: Array<{ col: string; ym: string }> = [];
    if (yearInt === 2023) {
      colsToProcess.push({ col: 'B', ym: '2022-12' });
    }
    for (const { col, month } of monthCols) {
      colsToProcess.push({ col, ym: `${yearInt}-${String(month).padStart(2, '0')}` });
    }

    for (const { col, ym } of colsToProcess) {
      let overrideIncome: number | null = null;
      let overrideExpenses: number | null = null;
      if (ym !== '2022-12' && incomeRow !== null && expensesRow !== null) {
        const incF = (getCellFormula(rows, incomeRow, col) ?? '').toUpperCase();
        const expF = (getCellFormula(rows, expensesRow, col) ?? '').toUpperCase();
        if (!incF.includes('SUMIFS') && !expF.includes('SUMIFS')) {
          const incV = parseFloatCell(getCellValue(rows, incomeRow, col));
          const expV = parseFloatCell(getCellValue(rows, expensesRow, col));
          if (incV !== null) overrideIncome = Math.abs(incV);
          if (expV !== null) overrideExpenses = Math.abs(expV);
        }
      }

      let totalLiquidity = 0;
      for (const { rNum, name } of acctRows) {
        const bal = parseFloatCell(getCellValue(rows, rNum, col)) ?? 0;
        totalLiquidity += bal;
        const account = accountsMap.get(name)!;
        accountSnapshots.push({
          id: `${ym}:${account.id}`,
          year_month: ym,
          account_id: account.id,
          balance: bal,
          updated_at_ms: nowMs,
          deleted_at_ms: null,
        });
      }

      let totalStocks = 0;
      for (const { rNum, sym } of etfRows) {
        const totalValue = parseFloatCell(getCellValue(rows, rNum, col)) ?? 0;
        totalStocks += totalValue;
        const finRow = financeRows.get(sym);
        const unitPrice = (finRow !== undefined ? parseFloatCell(getCellValue(rows, finRow, col)) : null) ?? 0;
        const shares = unitPrice > 0 && totalValue > 0 ? totalValue / unitPrice : 0;

        const holding = etfsMap.get(sym)!;
        etfSnapshots.push({
          id: `${ym}:${holding.id}`,
          year_month: ym,
          holding_id: holding.id,
          shares,
          unit_price: unitPrice,
          total_value: totalValue,
          updated_at_ms: nowMs,
          deleted_at_ms: null,
        });

        if (unitPrice > 0) {
          holding.last_unit_price = unitPrice;
          holding.last_price_updated_at = ym;
        }
        holding.current_shares = shares;
      }

      monthlySnapshots.push({
        id: ym,
        year_month: ym,
        total_liquidity: totalLiquidity,
        total_stocks: totalStocks,
        total_net_worth: totalLiquidity + totalStocks,
        override_income: overrideIncome,
        override_expenses: overrideExpenses,
        notes: '',
        updated_at_ms: nowMs,
        deleted_at_ms: null,
      });
    }
  }

  // 4. Financial Settings
  const financialSettings: FinancialSetting[] = [
    { key: 'currency_symbol', value: '€', updated_at_ms: nowMs },
    {
      key: 'fire_monthly_target_allowance',
      value: String(fireMonthlyTarget ?? 1400),
      updated_at_ms: nowMs,
    },
    {
      key: 'fire_desired_wr',
      value: String(fireDesiredWr ?? 0.03),
      updated_at_ms: nowMs,
    },
    { key: 'runway_burn_window_months', value: '18', updated_at_ms: nowMs },
  ];

  return {
    categories,
    transactions,
    accounts: Array.from(accountsMap.values()),
    etfHoldings: Array.from(etfsMap.values()),
    monthlySnapshots,
    accountSnapshots,
    etfSnapshots,
    financialSettings,
  };
}
