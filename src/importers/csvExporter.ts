import type { Transaction } from '../types/models';

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;
const CSV_NEEDS_QUOTES_RE = /[",\n\r]/;

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection) on a string cell
 * by prefixing a leading `'`, then applies RFC 4180 CSV escaping.
 *
 * Trigger characters: `=`, `+`, `-`, `@`, `\t`, `\r`.
 */
export function neutralizeCsvCell(raw: string): string {
  const safe = FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;
  if (CSV_NEEDS_QUOTES_RE.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Formats a finite numeric value for CSV without prefixing `-` on legitimate
 * negative numbers (e.g. `-53.52`), while still neutralizing non-finite values.
 */
function formatCsvNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(value);
}

/**
 * Exports active (non-soft-deleted) transactions to a formula-safe RFC 4180 CSV string.
 * Text fields (`date`, `type`, `primary_category`, `secondary_category`, `notes`, `id`)
 * are passed through `neutralizeCsvCell` to prevent spreadsheet formula injection.
 * Numeric `amount` values are formatted as finite numbers so negative withdrawals
 * remain valid numeric values in spreadsheets.
 */
export function exportTransactionsToCsv(transactions: Transaction[]): string {
  const header = ['date', 'type', 'amount', 'primary_category', 'secondary_category', 'notes', 'id'].join(',');
  const lines = [header];

  for (const tx of transactions) {
    if (tx.deleted_at_ms !== null) continue;
    const row = [
      neutralizeCsvCell(tx.date),
      neutralizeCsvCell(tx.type),
      formatCsvNumber(tx.amount),
      neutralizeCsvCell(tx.primary_category),
      neutralizeCsvCell(tx.secondary_category),
      neutralizeCsvCell(tx.notes),
      neutralizeCsvCell(tx.id),
    ];
    lines.push(row.join(','));
  }

  return `${lines.join('\r\n')}\r\n`;
}
