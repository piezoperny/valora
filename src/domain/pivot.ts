/**
 * Pure TypeScript Configurable Pivot Table (`src/domain/pivot.ts`).
 *
 * Implements Hydrogen Plan §4.5:
 * - Rows: `'primary'` | `'primary_secondary'`
 * - Columns: `'month'` (`YYYY-MM`) | `'quarter'` (`YYYY-Q#`) | `'year'` (`YYYY`)
 * - Filters: date range, categories, and metric (`'expense' | 'income' | 'net'`)
 * - Optional period-over-period `%` delta
 * - Routed through `ledger.ts` (splits, refund linking, and stats exclusions)
 */

import type { Transaction } from '../types/models';
import { addMonthsToYearMonth } from './analytics';
import { normalizeLedger, type NormalizedLedger } from './ledger';

export type PivotRowMode = 'primary' | 'primary_secondary';
export type PivotColumnMode = 'month' | 'quarter' | 'year';
export type PivotMetric = 'expense' | 'income' | 'net';

export interface PivotDateRange {
  from?: string; // 'YYYY-MM-DD' or 'YYYY-MM'
  to?: string; // 'YYYY-MM-DD' or 'YYYY-MM'
}

export interface PivotConfig {
  rows?: PivotRowMode;
  columns?: PivotColumnMode;
  metric?: PivotMetric;
  dateRange?: PivotDateRange;
  categories?: readonly string[];
  includePeriodDelta?: boolean;
  ledger?: NormalizedLedger;
}

export interface PivotRow {
  rowKey: string;
  primaryCategory: string;
  secondaryCategory: string | null;
  cells: Record<string, number>;
  periodDeltaPct: Record<string, number | null>;
  total: number;
}

export interface PivotTableResult {
  rowMode: PivotRowMode;
  columnMode: PivotColumnMode;
  metric: PivotMetric;
  columns: string[];
  rows: PivotRow[];
  columnTotals: Record<string, number>;
  grandTotal: number;
}

function toColumnKey(yearMonth: string, mode: PivotColumnMode): string {
  if (mode === 'year') {
    return yearMonth.slice(0, 4);
  }
  if (mode === 'quarter') {
    const year = yearMonth.slice(0, 4);
    const rawM = Number(yearMonth.slice(5, 7));
    const clampedM = Number.isFinite(rawM)
      ? Math.min(12, Math.max(1, Math.trunc(rawM)))
      : 1;
    const q = Math.ceil(clampedM / 3);
    return `${year}-Q${q}`;
  }
  return yearMonth;
}

function isImmediateCalendarPredecessor(
  prevCol: string,
  currCol: string,
  mode: PivotColumnMode,
): boolean {
  if (mode === 'month') {
    if (!/^\d{4}-\d{2}$/.test(prevCol) || !/^\d{4}-\d{2}$/.test(currCol)) {
      return false;
    }
    return addMonthsToYearMonth(currCol, -1) === prevCol;
  }
  if (mode === 'quarter') {
    const prevMatch = /^(\d{4})-Q([1-4])$/.exec(prevCol);
    const currMatch = /^(\d{4})-Q([1-4])$/.exec(currCol);
    if (!prevMatch || !currMatch) return false;
    const prevIndex = Number(prevMatch[1]) * 4 + (Number(prevMatch[2]) - 1);
    const currIndex = Number(currMatch[1]) * 4 + (Number(currMatch[2]) - 1);
    return currIndex - prevIndex === 1;
  }
  const prevYear = /^(\d{4})$/.exec(prevCol);
  const currYear = /^(\d{4})$/.exec(currCol);
  if (!prevYear || !currYear) return false;
  return Number(currYear[1]) - Number(prevYear[1]) === 1;
}

function matchesDateRange(date: string, range?: PivotDateRange): boolean {
  if (!range) return true;
  if (range.from) {
    const from = range.from.trim();
    if (from && date.slice(0, from.length) < from) return false;
  }
  if (range.to) {
    const to = range.to.trim();
    if (to && date.slice(0, to.length) > to) return false;
  }
  return true;
}

/**
 * Builds a configurable Pivot Table from raw transactions via `normalizeLedger`.
 */
export function buildPivotTable(
  transactions: readonly Transaction[],
  config: PivotConfig = {},
): PivotTableResult {
  const rowMode: PivotRowMode = config.rows ?? 'primary';
  const columnMode: PivotColumnMode = config.columns ?? 'month';
  const metric: PivotMetric = config.metric ?? 'expense';
  const includePeriodDelta = config.includePeriodDelta ?? false;
  const ledger = config.ledger ?? normalizeLedger(transactions);

  const categoryFilterSet =
    config.categories && config.categories.length > 0
      ? new Set(config.categories.map((c) => c.trim().toLowerCase()))
      : null;

  const columnSet = new Set<string>();
  const rowMap = new Map<
    string,
    {
      primaryCategory: string;
      secondaryCategory: string | null;
      cells: Map<string, number>;
      total: number;
    }
  >();

  for (let i = 0; i < ledger.leafEntries.length; i++) {
    const entry = ledger.leafEntries[i];
    if (!matchesDateRange(entry.tx.date, config.dateRange)) continue;

    if (metric === 'expense' && entry.kind !== 'expense') continue;
    if (metric === 'income' && entry.kind !== 'income') continue;

    const rawPrimary = entry.tx.primary_category.trim() || 'uncategorized';
    const primaryKey = rawPrimary.toLowerCase();
    if (categoryFilterSet && !categoryFilterSet.has(primaryKey)) continue;

    const signedValue =
      metric === 'net'
        ? entry.kind === 'income'
          ? entry.netAmount
          : -entry.netAmount
        : entry.netAmount;

    if (signedValue === 0 && entry.netAmount === 0) continue;

    const rawSecondary = entry.tx.secondary_category.trim();
    const rowKey =
      rowMode === 'primary_secondary'
        ? `${primaryKey}::${rawSecondary.toLowerCase()}`
        : primaryKey;

    const colKey = toColumnKey(entry.yearMonth, columnMode);
    columnSet.add(colKey);

    let rowBucket = rowMap.get(rowKey);
    if (!rowBucket) {
      rowBucket = {
        primaryCategory: rawPrimary,
        secondaryCategory:
          rowMode === 'primary_secondary' ? rawSecondary || '' : null,
        cells: new Map(),
        total: 0,
      };
      rowMap.set(rowKey, rowBucket);
    }

    rowBucket.cells.set(colKey, (rowBucket.cells.get(colKey) ?? 0) + signedValue);
    rowBucket.total += signedValue;
  }

  const columns = Array.from(columnSet).sort((a, b) => a.localeCompare(b));
  const columnTotals: Record<string, number> = {};
  for (const col of columns) {
    columnTotals[col] = 0;
  }

  let grandTotal = 0;
  const rows: PivotRow[] = [];

  for (const [rowKey, bucket] of rowMap.entries()) {
    const cells: Record<string, number> = {};
    const periodDeltaPct: Record<string, number | null> = {};

    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      const val = bucket.cells.get(col) ?? 0;
      cells[col] = val;
      columnTotals[col] += val;

      if (includePeriodDelta) {
        if (
          c === 0 ||
          !isImmediateCalendarPredecessor(columns[c - 1], col, columnMode)
        ) {
          periodDeltaPct[col] = null;
        } else {
          const prevVal = cells[columns[c - 1]];
          periodDeltaPct[col] =
            prevVal !== 0 ? ((val - prevVal) / Math.abs(prevVal)) * 100 : null;
        }
      }
    }

    grandTotal += bucket.total;
    rows.push({
      rowKey,
      primaryCategory: bucket.primaryCategory,
      secondaryCategory: bucket.secondaryCategory,
      cells,
      periodDeltaPct,
      total: bucket.total,
    });
  }

  rows.sort(
    (a, b) =>
      Math.abs(b.total) - Math.abs(a.total) ||
      a.primaryCategory.localeCompare(b.primaryCategory) ||
      (a.secondaryCategory ?? '').localeCompare(b.secondaryCategory ?? ''),
  );

  return {
    rowMode,
    columnMode,
    metric,
    columns,
    rows,
    columnTotals,
    grandTotal,
  };
}
