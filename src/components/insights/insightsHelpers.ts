import { addMonthsToYearMonth } from '../../domain/analytics';
import type {
  PivotColumnMode,
  PivotMetric,
  PivotRowMode,
} from '../../domain/pivot';
import type { InsightsSubTab } from '../../types/navigation';

export type AnalyticsViewId = InsightsSubTab;

export interface SavedPivotView {
  id: string;
  name: string;
  rowMode: PivotRowMode;
  columnMode: PivotColumnMode;
  metric: PivotMetric;
  dateFrom: string;
  dateTo: string;
  selectedCategories: string[];
  showDelta: boolean;
}

export function parseSavedPivotViews(raw: string | undefined): SavedPivotView[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedPivotView[]) : [];
  } catch {
    return [];
  }
}

export function maskText(currency: string): string {
  return `${currency}••••`;
}

export function buildContinuousYearMonths(startYm: string, endYm: string): string[] {
  if (
    !/^\d{4}-\d{2}$/.test(startYm) ||
    !/^\d{4}-\d{2}$/.test(endYm) ||
    startYm > endYm
  ) {
    return [];
  }
  const result: string[] = [];
  let cur = startYm;
  for (let guard = 0; guard < 600 && cur <= endYm; guard++) {
    result.push(cur);
    const next = addMonthsToYearMonth(cur, 1);
    if (next === cur) break;
    cur = next;
  }
  return result;
}
