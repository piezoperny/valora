import type { Transaction, TransactionType } from '../types/models';

export type CsvDelimiter = ',' | ';' | '\t';
export type CsvDatePreference = 'auto' | 'DMY' | 'MDY';

export interface CsvParseResult {
  delimiter: CsvDelimiter;
  headers: string[];
  rows: string[][];
}

export interface CsvColumnMapping {
  dateCol: number | null;
  amountMode: 'single' | 'split_debit_credit';
  amountCol: number | null;
  debitCol: number | null;
  creditCol: number | null;
  categoryCol: number | null;
  subcategoryCol: number | null;
  notesCol: number | null;
}

export interface CsvImportCandidate {
  rowIndex: number; // 1-based data row index
  rawRow: string[];
  date: string | null; // ISO YYYY-MM-DD
  amount: number | null; // signed: negative for withdrawal, positive for deposit
  type: TransactionType;
  primaryCategory: string;
  secondaryCategory: string;
  notes: string;
  errors: string[];
  warnings?: string[];
  isValid: boolean;
  duplicateOf: Transaction | null;
}

const DELIMITERS: readonly CsvDelimiter[] = [',', ';', '\t'];

/**
 * Strips UTF-8 BOM if present and normalizes line endings to `\n`.
 */
function normalizeCsvText(raw: string): string {
  const withoutBom = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  return withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Counts delimiter occurrences on the first few non-empty lines outside quoted fields
 * to auto-detect `,`, `;`, or `\t`.
 */
export function detectDelimiter(rawText: string): CsvDelimiter {
  const text = normalizeCsvText(rawText);
  const sampleLines: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < text.length && sampleLines.length < 10; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if (ch === '\n' && !inQuotes) {
      if (current.trim().length > 0) {
        sampleLines.push(current);
      }
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0 && sampleLines.length < 10) {
    sampleLines.push(current);
  }

  if (sampleLines.length === 0) return ',';

  let bestDelimiter: CsvDelimiter = ',';
  let bestScore = -1;

  for (const delim of DELIMITERS) {
    const counts = sampleLines.map((line) => {
      let count = 0;
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') {
          if (quoted && line[i + 1] === '"') {
            i++;
          } else {
            quoted = !quoted;
          }
        } else if (c === delim && !quoted) {
          count++;
        }
      }
      return count;
    });

    const first = counts[0];
    if (first === 0) continue;
    const consistent = counts.every((c) => c === first);
    const total = counts.reduce((a, b) => a + b, 0);
    const score = (consistent ? 1000 : 0) + total;
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delim;
    }
  }

  return bestDelimiter;
}

/**
 * RFC 4180 CSV/TSV parser supporting quoted fields, escaped quotes (`""`),
 * embedded newlines inside quotes, and auto-detected delimiter.
 */
export function parseCsvRows(
  rawText: string,
  explicitDelimiter?: CsvDelimiter,
): CsvParseResult {
  const text = normalizeCsvText(rawText);
  const delimiter = explicitDelimiter ?? detectDelimiter(text);

  if (text.trim().length === 0) {
    return { delimiter, headers: [], rows: [] };
  }

  const allRows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStartedQuoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"' && field.trim().length === 0 && !fieldStartedQuoted) {
        field = '';
        inQuotes = true;
        fieldStartedQuoted = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
        fieldStartedQuoted = false;
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some((cell) => cell.length > 0)) {
          allRows.push(row);
        }
        row = [];
        field = '';
        fieldStartedQuoted = false;
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      allRows.push(row);
    }
  }

  if (allRows.length === 0) {
    return { delimiter, headers: [], rows: [] };
  }

  const headers = allRows[0];
  const rows = allRows.slice(1).map((r) => {
    if (r.length === headers.length) return r;
    if (r.length < headers.length) {
      return [...r, ...Array<string>(headers.length - r.length).fill('')];
    }
    return r.slice(0, headers.length);
  });

  return { delimiter, headers, rows };
}

/**
 * Parses numbers in European (`1.234,56`) and US (`1,234.56`) formats,
 * supporting currency symbols, whitespace thousands separators, negative signs,
 * Unicode minus/dashes, and accounting parentheses `(123.45)` / `$(123.45)`.
 */
export function parseCsvNumber(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;

  // Normalize Unicode minus / en-dash / em-dash to ASCII hyphen-minus
  s = s.replace(/[\u2212\u2013\u2014]/g, '-');

  // Strip currency tokens/symbols and spaces/NBSP BEFORE checking accounting parentheses
  s = s
    .replace(/(?<![A-Za-z])(?:EUR|USD|GBP|CHF|JPY|CAD|AUD)(?![A-Za-z])/gi, '')
    .replace(/[€$£¥\s\u00A0]/g, '');
  if (!s) return null;

  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (!s) return null;

  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1);
  }

  if (!s) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  let normalized = s;

  if (lastComma !== -1 && lastDot !== -1) {
    // Both present: whichever comes last is the decimal separator
    if (lastComma > lastDot) {
      // European: 1.234,56
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US: 1,234.56
      normalized = s.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    // Only comma(s)
    const parts = s.split(',');
    if (parts.length > 2) {
      // Multiple commas -> thousands separators (e.g. 1,234,567)
      normalized = parts.join('');
    } else {
      const frac = parts[1] ?? '';
      if (frac.length === 3 && parts[0].length >= 1 && parts[0].length <= 3 && parts[0] !== '0') {
        normalized = parts.join('');
      } else {
        normalized = `${parts[0]}.${frac}`;
      }
    }
  } else if (lastDot !== -1) {
    const parts = s.split('.');
    if (parts.length > 2) {
      // Multiple dots -> European thousands separators (e.g. 1.234.567)
      normalized = parts.join('');
    } else {
      normalized = s;
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num)) return null;
  return negative ? -Math.abs(num) : num;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const DMY_OR_MDY_DATE_RE = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})(?:\s.*)?$/;

/**
 * Scans all raw date cells in a CSV column to infer unambiguous MDY vs DMY ordering
 * before parsing ambiguous rows (both components <= 12).
 */
export function inferCsvDatePreference(rawDates: readonly string[]): {
  preference: CsvDatePreference;
  mixedFormats: boolean;
} {
  let dmyCount = 0;
  let mdyCount = 0;

  for (const raw of rawDates) {
    const s = raw.trim();
    if (!s) continue;
    const match = DMY_OR_MDY_DATE_RE.exec(s);
    if (!match) continue;
    const first = Number(match[1]);
    const second = Number(match[2]);
    if (first > 12 && second <= 12) {
      dmyCount++;
    } else if (second > 12 && first <= 12) {
      mdyCount++;
    }
  }

  if (dmyCount > 0 && mdyCount > 0) {
    return {
      preference: mdyCount > dmyCount ? 'MDY' : 'DMY',
      mixedFormats: true,
    };
  }
  if (mdyCount > 0) {
    return { preference: 'MDY', mixedFormats: false };
  }
  if (dmyCount > 0) {
    return { preference: 'DMY', mixedFormats: false };
  }
  return { preference: 'auto', mixedFormats: false };
}

/**
 * Parses `YYYY-MM-DD`, `YYYY/MM/DD`, `DD/MM/YYYY`, `MM/DD/YYYY`, `DD-MM-YYYY`,
 * `DD.MM.YYYY`, and ISO timestamps into canonical `YYYY-MM-DD`.
 */
export function parseCsvDate(
  raw: string,
  preference: CsvDatePreference = 'auto',
): string | null {
  const s = raw.trim();
  if (!s) return null;

  // ISO date or timestamp: YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return isValidCalendarDate(year, month, day) ? formatIsoDate(year, month, day) : null;
  }

  // Slash, dash, or dot separated with 4-digit year at end: A/B/YYYY
  const dmyOrMdyMatch = DMY_OR_MDY_DATE_RE.exec(s);
  if (dmyOrMdyMatch) {
    const first = Number(dmyOrMdyMatch[1]);
    const second = Number(dmyOrMdyMatch[2]);
    const year = Number(dmyOrMdyMatch[3]);
    const sep = s.includes('.') ? '.' : s.includes('-') ? '-' : '/';

    if (first > 12 && second <= 12) {
      // Unambiguously DD/MM/YYYY
      return isValidCalendarDate(year, second, first)
        ? formatIsoDate(year, second, first)
        : null;
    }
    if (second > 12 && first <= 12) {
      // Unambiguously MM/DD/YYYY
      return isValidCalendarDate(year, first, second)
        ? formatIsoDate(year, first, second)
        : null;
    }

    // Ambiguous (both <= 12)
    if (preference === 'MDY') {
      return isValidCalendarDate(year, first, second)
        ? formatIsoDate(year, first, second)
        : null;
    }
    if (preference === 'DMY' || sep === '.' || sep === '-') {
      return isValidCalendarDate(year, second, first)
        ? formatIsoDate(year, second, first)
        : null;
    }
    // Default 'auto' prefers DMY (European standard) when ambiguous
    return isValidCalendarDate(year, second, first)
      ? formatIsoDate(year, second, first)
      : null;
  }

  return null;
}

/**
 * Auto-suggests column indices from CSV headers.
 */
export function suggestColumnMapping(headers: readonly string[]): CsvColumnMapping {
  const norm = headers.map((h) => h.trim().toLowerCase());

  const findCol = (patterns: RegExp[]): number | null => {
    for (const pat of patterns) {
      const idx = norm.findIndex((h) => pat.test(h));
      if (idx !== -1) return idx;
    }
    return null;
  };

  const dateCol = findCol([/^date$/, /transaction\s*date/, /booking\s*date/, /\bdata\b/, /fecha/, /date/]);
  const amountCol = findCol([/^amount$/, /^value$/, /^total$/, /importo/, /importe/, /betrag/, /amount/]);
  const debitCol = findCol([/^debit$/, /outflow/, /withdrawal/, /expense/, /addebito/, /debit/]);
  const creditCol = findCol([/^credit$/, /inflow/, /deposit/, /income/, /accredito/, /credit/]);
  const categoryCol = findCol([/^primary_category$/, /^category$/, /categoria/, /category/]);
  const subcategoryCol = findCol([
    /^secondary_category$/,
    /^subcategory$/,
    /sub_category/,
    /\bsub[-_\s]?(cat|category)?\b/,
  ]);
  const notesCol = findCol([/^notes$/, /^description$/, /^memo$/, /^merchant$/, /^payee$/, /descrizione/, /concept/, /note/]);

  const useSplit = amountCol === null && (debitCol !== null || creditCol !== null);

  return {
    dateCol,
    amountMode: useSplit ? 'split_debit_credit' : 'single',
    amountCol,
    debitCol,
    creditCol,
    categoryCol,
    subcategoryCol,
    notesCol,
  };
}

function isoDateToEpochDay(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function normalizeNotes(notes: string): string {
  return notes.trim().toLowerCase().replace(/\s+/g, ' ');
}

interface IndexedExistingTx {
  tx: Transaction;
  day: number;
  normNotes: string;
}

function buildExistingTxIndex(
  existing: readonly Transaction[],
): Map<number, IndexedExistingTx[]> {
  const byCents = new Map<number, IndexedExistingTx[]>();
  for (const tx of existing) {
    if (tx.deleted_at_ms !== null) continue;
    const cents = Math.round(tx.amount * 100);
    const entry: IndexedExistingTx = {
      tx,
      day: isoDateToEpochDay(tx.date),
      normNotes: normalizeNotes(tx.notes),
    };
    let bucket = byCents.get(cents);
    if (!bucket) {
      bucket = [];
      byCents.set(cents, bucket);
    }
    bucket.push(entry);
  }
  return byCents;
}

function detectDuplicateFromIndex(
  candidate: { date: string; amount: number; notes: string },
  byCents: ReadonlyMap<number, IndexedExistingTx[]>,
): Transaction | null {
  const candDay = isoDateToEpochDay(candidate.date);
  const candNotes = normalizeNotes(candidate.notes);
  const baseCents = Math.round(candidate.amount * 100);

  for (let delta = -1; delta <= 1; delta++) {
    const bucket = byCents.get(baseCents + delta);
    if (!bucket) continue;
    for (const entry of bucket) {
      if (Math.abs(entry.tx.amount - candidate.amount) >= 0.01) continue;
      if (Math.abs(entry.day - candDay) > 1) continue;
      if (candNotes.length > 0 && candNotes === entry.normNotes) {
        return entry.tx;
      }
      if (
        candNotes.length >= 3 &&
        entry.normNotes.length >= 3 &&
        (entry.normNotes.includes(candNotes) || candNotes.includes(entry.normNotes))
      ) {
        return entry.tx;
      }
    }
  }

  return null;
}

/**
 * Flags a candidate row as a duplicate if an existing non-deleted transaction
 * matches on `date` (±1 day), `amount` (within 0.01), and `notes`.
 */
export function detectDuplicateTransaction(
  candidate: { date: string; amount: number; notes: string },
  existing: readonly Transaction[],
): Transaction | null {
  const candDay = isoDateToEpochDay(candidate.date);
  const candNotes = normalizeNotes(candidate.notes);

  for (const tx of existing) {
    if (tx.deleted_at_ms !== null) continue;
    if (Math.abs(tx.amount - candidate.amount) >= 0.01) continue;

    const txDay = isoDateToEpochDay(tx.date);
    if (Math.abs(txDay - candDay) > 1) continue;

    const txNotes = normalizeNotes(tx.notes);
    if (candNotes.length > 0 && candNotes === txNotes) {
      return tx;
    }
    if (
      candNotes.length >= 3 &&
      txNotes.length >= 3 &&
      (txNotes.includes(candNotes) || candNotes.includes(txNotes))
    ) {
      return tx;
    }
  }

  return null;
}

export interface MapCsvRowsOptions {
  datePreference?: CsvDatePreference;
  defaultExpenseCategory?: string;
  defaultIncomeCategory?: string;
  defaultSubcategory?: string;
}

/**
 * Maps parsed CSV rows into validated `CsvImportCandidate` items with O(M + N)
 * cents-indexed duplicate detection.
 */
export function mapCsvRowsToTransactions(
  rows: readonly string[][],
  mapping: CsvColumnMapping,
  existingTransactions: readonly Transaction[],
  options: MapCsvRowsOptions = {},
): CsvImportCandidate[] {
  const {
    datePreference = 'auto',
    defaultExpenseCategory = 'Uncategorized',
    defaultIncomeCategory = 'Income',
    defaultSubcategory = 'General',
  } = options;

  let effectiveDatePreference: CsvDatePreference = datePreference;
  let mixedDateFormats = false;
  if (datePreference === 'auto' && mapping.dateCol !== null) {
    const inferred = inferCsvDatePreference(rows.map((r) => r[mapping.dateCol!] ?? ''));
    effectiveDatePreference = inferred.preference;
    mixedDateFormats = inferred.mixedFormats;
  }

  const existingIndex =
    rows.length > 0 && existingTransactions.length > 0
      ? buildExistingTxIndex(existingTransactions)
      : null;

  return rows.map((rawRow, idx) => {
    const errors: string[] = [];
    const warnings: string[] = [];

    const rawDate = mapping.dateCol !== null ? (rawRow[mapping.dateCol] ?? '') : '';
    const parsedDate = parseCsvDate(rawDate, effectiveDatePreference);
    if (!parsedDate) {
      errors.push(rawDate ? `Invalid date "${rawDate}"` : 'Missing date');
    } else if (mixedDateFormats) {
      warnings.push(
        'Mixed DMY and MDY date formats detected in CSV; please select an explicit date format.',
      );
    }

    let parsedAmount: number | null = null;
    if (mapping.amountMode === 'single') {
      const rawAmt = mapping.amountCol !== null ? (rawRow[mapping.amountCol] ?? '') : '';
      parsedAmount = parseCsvNumber(rawAmt);
      if (parsedAmount === null || parsedAmount === 0) {
        errors.push(rawAmt ? `Invalid amount "${rawAmt}"` : 'Missing amount');
      }
    } else {
      const rawDebit = mapping.debitCol !== null ? (rawRow[mapping.debitCol] ?? '') : '';
      const rawCredit = mapping.creditCol !== null ? (rawRow[mapping.creditCol] ?? '') : '';
      const debitVal = rawDebit ? parseCsvNumber(rawDebit) : 0;
      const creditVal = rawCredit ? parseCsvNumber(rawCredit) : 0;

      if (rawDebit && debitVal === null) {
        errors.push(`Invalid debit "${rawDebit}"`);
      } else if (rawCredit && creditVal === null) {
        errors.push(`Invalid credit "${rawCredit}"`);
      } else {
        const d = Math.abs(debitVal ?? 0);
        const c = Math.abs(creditVal ?? 0);
        if (d === 0 && c === 0) {
          errors.push('Missing debit/credit amount');
        } else {
          parsedAmount = c - d;
          if (parsedAmount === 0) {
            errors.push('Net amount is zero');
          }
        }
      }
    }

    const type: TransactionType =
      parsedAmount !== null && parsedAmount > 0 ? 'deposit' : 'withdrawal';

    const stripNeutralization = (v: string) => v.replace(/^'(?=[=+\-@\t\r])/, '');
    const rawCat =
      mapping.categoryCol !== null
        ? stripNeutralization((rawRow[mapping.categoryCol] ?? '').trim())
        : '';
    const rawSub =
      mapping.subcategoryCol !== null
        ? stripNeutralization((rawRow[mapping.subcategoryCol] ?? '').trim())
        : '';
    const notes =
      mapping.notesCol !== null
        ? stripNeutralization((rawRow[mapping.notesCol] ?? '').trim())
        : '';

    const primaryCategory =
      rawCat || (type === 'deposit' ? defaultIncomeCategory : defaultExpenseCategory);
    const secondaryCategory = rawSub || defaultSubcategory;

    const isValid = errors.length === 0 && parsedDate !== null && parsedAmount !== null;

    const duplicateOf =
      isValid && parsedDate !== null && parsedAmount !== null && existingIndex !== null
        ? detectDuplicateFromIndex(
            { date: parsedDate, amount: parsedAmount, notes },
            existingIndex,
          )
        : null;

    return {
      rowIndex: idx + 1,
      rawRow,
      date: parsedDate,
      amount: parsedAmount,
      type,
      primaryCategory,
      secondaryCategory,
      notes,
      errors,
      ...(warnings.length > 0 ? { warnings } : {}),
      isValid,
      duplicateOf,
    };
  });
}
