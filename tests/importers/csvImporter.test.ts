import { describe, expect, it } from 'vitest';
import {
  detectDelimiter,
  detectDuplicateTransaction,
  mapCsvRowsToTransactions,
  parseCsvDate,
  parseCsvNumber,
  parseCsvRows,
  suggestColumnMapping,
} from '../../src/importers/csvImporter';
import type { Transaction } from '../../src/types/models';

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'tx-1',
    date: '2026-11-15',
    type: 'withdrawal',
    amount: -42.5,
    category_id: null,
    primary_category: 'Food',
    secondary_category: 'Groceries',
    notes: 'Supermarket',
    parent_tx_id: null,
    refund_of_tx_id: null,
    exclude_from_stats: 0,
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

describe('csvImporter', () => {
  describe('detectDelimiter & parseCsvRows (RFC 4180)', () => {
    it('auto-detects comma, semicolon, and tab delimiters', () => {
      expect(detectDelimiter('Date,Amount,Notes\n2026-11-01,-10,Coffee')).toBe(',');
      expect(detectDelimiter('Date;Amount;Notes\n2026-11-01;-10,50;Coffee')).toBe(';');
      expect(detectDelimiter('Date\tAmount\tNotes\n2026-11-01\t-10\tCoffee')).toBe('\t');
    });

    it('parses quoted fields, escaped quotes (""), embedded delimiters, and newlines', () => {
      const csv =
        '\uFEFFDate,Amount,Notes\r\n' +
        '2026-11-01,"-1,234.56","Cafe ""Roma"",\nEspresso"\r\n' +
        '2026-11-02,500,"Salary, Nov"\r\n';
      const result = parseCsvRows(csv);
      expect(result.delimiter).toBe(',');
      expect(result.headers).toEqual(['Date', 'Amount', 'Notes']);
      expect(result.rows).toHaveLength(2);
      expect(result.rows[0]).toEqual([
        '2026-11-01',
        '-1,234.56',
        'Cafe "Roma",\nEspresso',
      ]);
      expect(result.rows[1]).toEqual(['2026-11-02', '500', 'Salary, Nov']);
    });
  });

  describe('parseCsvNumber', () => {
    it('parses European, US, currency, negative, and parenthesized numbers', () => {
      expect(parseCsvNumber('1.234,56')).toBeCloseTo(1234.56, 6);
      expect(parseCsvNumber('-1.234,56 €')).toBeCloseTo(-1234.56, 6);
      expect(parseCsvNumber('1,234.56')).toBeCloseTo(1234.56, 6);
      expect(parseCsvNumber('-$1,234.56')).toBeCloseTo(-1234.56, 6);
      expect(parseCsvNumber('(450.25)')).toBeCloseTo(-450.25, 6);
      expect(parseCsvNumber('0,75')).toBeCloseTo(0.75, 6);
      expect(parseCsvNumber('12,34')).toBeCloseTo(12.34, 6);
      expect(parseCsvNumber('abc')).toBeNull();
      expect(parseCsvNumber('')).toBeNull();
    });
  });

  describe('parseCsvDate', () => {
    it('parses ISO, DD/MM/YYYY, MM/DD/YYYY, and dot/dash formats', () => {
      expect(parseCsvDate('2026-11-30')).toBe('2026-11-30');
      expect(parseCsvDate('2026-11-30T14:22:00Z')).toBe('2026-11-30');
      expect(parseCsvDate('25/11/2026')).toBe('2026-11-25');
      expect(parseCsvDate('11/25/2026')).toBe('2026-11-25');
      expect(parseCsvDate('03/04/2026', 'DMY')).toBe('2026-04-03');
      expect(parseCsvDate('03/04/2026', 'MDY')).toBe('2026-03-04');
      expect(parseCsvDate('30.11.2026')).toBe('2026-11-30');
      expect(parseCsvDate('2026-02-30')).toBeNull(); // invalid calendar date
      expect(parseCsvDate('not-a-date')).toBeNull();
    });
  });

  describe('suggestColumnMapping & mapCsvRowsToTransactions & duplicates', () => {
    it('auto-maps columns, supports Debit/Credit, and flags ±1 day duplicates', () => {
      const existing: Transaction[] = [
        makeTx({ id: 'tx-exist', date: '2026-11-15', amount: -42.5, notes: 'Supermarket' }),
        makeTx({
          id: 'tx-deleted',
          date: '2026-11-10',
          amount: -15,
          notes: 'Deleted row',
          deleted_at_ms: 9999,
        }),
      ];

      const csv = [
        'Date;Debit;Credit;Category;Notes',
        '16/11/2026;42,50;;Food;Supermarket',
        '10/11/2026;15,00;;Food;Deleted row',
        '18/11/2026;;2.500,00;Income;Monthly Salary',
      ].join('\n');

      const parsed = parseCsvRows(csv);
      expect(parsed.delimiter).toBe(';');

      const mapping = suggestColumnMapping(parsed.headers);
      expect(mapping.amountMode).toBe('split_debit_credit');
      expect(mapping.dateCol).toBe(0);
      expect(mapping.debitCol).toBe(1);
      expect(mapping.creditCol).toBe(2);
      expect(mapping.categoryCol).toBe(3);
      expect(mapping.notesCol).toBe(4);

      const candidates = mapCsvRowsToTransactions(parsed.rows, mapping, existing);
      expect(candidates).toHaveLength(3);

      // Row 1: ±1 day match on existing non-deleted tx
      expect(candidates[0].isValid).toBe(true);
      expect(candidates[0].date).toBe('2026-11-16');
      expect(candidates[0].amount).toBe(-42.5);
      expect(candidates[0].type).toBe('withdrawal');
      expect(candidates[0].duplicateOf?.id).toBe('tx-exist');

      // Row 2: deleted tx must NOT trigger duplicate warning
      expect(candidates[1].isValid).toBe(true);
      expect(candidates[1].duplicateOf).toBeNull();

      // Row 3: Credit deposit
      expect(candidates[2].isValid).toBe(true);
      expect(candidates[2].amount).toBe(2500);
      expect(candidates[2].type).toBe('deposit');
      expect(candidates[2].duplicateOf).toBeNull();
    });

    it('does not match duplicates outside ±1 day or different amounts', () => {
      const existing = [makeTx({ date: '2026-11-15', amount: -42.5, notes: 'Supermarket' })];
      expect(
        detectDuplicateTransaction(
          { date: '2026-11-17', amount: -42.5, notes: 'Supermarket' },
          existing,
        ),
      ).toBeNull();
      expect(
        detectDuplicateTransaction(
          { date: '2026-11-15', amount: -43.0, notes: 'Supermarket' },
          existing,
        ),
      ).toBeNull();
    });

    it('parses ISO currency prefixes cleanly, does not match empty notes as duplicates, and strips neutralization on re-import', () => {
      expect(parseCsvNumber('CHF 12.50')).toBe(12.5);
      expect(parseCsvNumber('USD 1,200.50')).toBe(1200.5);
      expect(parseCsvNumber('EUR 1.234,56')).toBe(1234.56);
      expect(parseCsvNumber('EUR100')).toBe(100);
      expect(parseCsvNumber('100EUR')).toBe(100);
      expect(parseCsvNumber('USD1,250.50')).toBe(1250.5);
      expect(parseCsvNumber('12.50CHF')).toBe(12.5);
      expect(parseCsvNumber('EURO')).toBeNull();

      // Two empty notes on same day/amount should NOT be flagged as strong note duplicate
      const existingEmpty = [makeTx({ date: '2026-11-15', amount: -20, notes: '' })];
      expect(
        detectDuplicateTransaction({ date: '2026-11-15', amount: -20, notes: '' }, existingEmpty),
      ).toBeNull();

      // Re-importing neutralized formula cell strips leading '
      const parsed = parseCsvRows("date,amount,primary_category,notes\n2026-11-20,-10,food,'=SUM(A1)");
      const mapping = suggestColumnMapping(parsed.headers);
      const mapped = mapCsvRowsToTransactions(parsed.rows, mapping, []);
      expect(mapped[0].notes).toBe('=SUM(A1)');
    });

    it('infers column-wide MDY vs DMY date order in auto mode and emits warning on mixed unambiguous formats', () => {
      // US MDY bank export: row 1 is unambiguously MDY (01/15/2026), row 2 is ambiguous (01/05/2026)
      const usCsv = [
        'Date,Amount,Notes',
        '01/15/2026,-25.00,Coffee',
        '01/05/2026,-10.00,Tea',
      ].join('\n');
      const usParsed = parseCsvRows(usCsv);
      const usMapping = suggestColumnMapping(usParsed.headers);
      const usMapped = mapCsvRowsToTransactions(usParsed.rows, usMapping, []);
      expect(usMapped[0].date).toBe('2026-01-15');
      expect(usMapped[1].date).toBe('2026-01-05'); // NOT transposed to 2026-05-01!
      expect(usMapped[0].warnings).toBeUndefined();

      // Mixed unambiguous DMY (25/01/2026) + MDY (01/26/2026) emits warning
      const mixedCsv = [
        'Date,Amount,Notes',
        '25/01/2026,-15.00,Row A',
        '01/26/2026,-20.00,Row B',
        '03/04/2026,-5.00,Row C',
      ].join('\n');
      const mixedParsed = parseCsvRows(mixedCsv);
      const mixedMapping = suggestColumnMapping(mixedParsed.headers);
      const mixedMapped = mapCsvRowsToTransactions(mixedParsed.rows, mixedMapping, []);
      expect(mixedMapped.every((c) => (c.warnings?.length ?? 0) > 0)).toBe(true);
      expect(mixedMapped[0].warnings?.[0]).toMatch(/Mixed DMY and MDY/i);
    });

    it('parses currency-wrapped accounting negatives, Unicode minus/dashes, leading space before quotes, and avoids false header matches', () => {
      // Accounting negatives with currency symbols & Unicode minus/dashes
      expect(parseCsvNumber('$(123.45)')).toBeCloseTo(-123.45, 6);
      expect(parseCsvNumber('($123.45)')).toBeCloseTo(-123.45, 6);
      expect(parseCsvNumber('€ (1.234,56)')).toBeCloseTo(-1234.56, 6);
      expect(parseCsvNumber('USD (500.00)')).toBeCloseTo(-500, 6);
      expect(parseCsvNumber('(123.45 €)')).toBeCloseTo(-123.45, 6);
      expect(parseCsvNumber('\u221242.50')).toBeCloseTo(-42.5, 6); // Unicode minus
      expect(parseCsvNumber('\u201312,30 €')).toBeCloseTo(-12.3, 6); // En-dash
      expect(parseCsvNumber('\u201499.00')).toBeCloseTo(-99, 6); // Em-dash

      // Leading spaces before opening quotes
      const spacedCsv = 'Date, Amount, Notes\n2026-11-01, "-1,234.56",   "Coffee, ""Roma"""\n';
      const spacedParsed = parseCsvRows(spacedCsv);
      expect(spacedParsed.rows[0]).toEqual(['2026-11-01', '-1,234.56', 'Coffee, "Roma"']);

      // Tightened suggestColumnMapping regexes: avoid false positives on metadata/subtotal/subject/subscription
      const falseHeaders = ['Metadata', 'Subtotal', 'Subject', 'Subscription', 'Amount'];
      const falseMap = suggestColumnMapping(falseHeaders);
      expect(falseMap.dateCol).toBeNull();
      expect(falseMap.subcategoryCol).toBeNull();
      expect(falseMap.amountCol).toBe(4);

      // Legitimate headers still match
      const validHeaders = ['Data', 'Amount', 'Sub-category', 'Notes'];
      const validMap = suggestColumnMapping(validHeaders);
      expect(validMap.dateCol).toBe(0);
      expect(validMap.subcategoryCol).toBe(2);
    });
  });
});
