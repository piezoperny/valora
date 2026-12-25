import { getEffectiveActiveFromYm, parseLifecycleMeta } from '../../domain/wealth';
import { LIABILITY_GROUP_TYPES, type Account } from '../../types/models';

export type MatrixViewMode = 'CURRENT_1M' | 'ROLLING_6M' | 'FULL_YEAR';

export const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export const CASH_SAVINGS_GROUPS = new Set([
  'cash_liquidity',
  'savings',
  'cash_on_hand',
]);

export const OTHER_ASSET_GROUPS = new Set([
  'real_estate',
  'vehicle',
  'venture',
  'pension',
]);

export const CURRENCY_CODE_BY_SYMBOL: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
  CHF: 'CHF',
};

export function getCurrentYearMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatShareQty(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return String(Number(n.toFixed(6)));
}

export function isLiabilityAccount(acc: Account): boolean {
  return acc.is_liability === 1 || LIABILITY_GROUP_TYPES.has(acc.group_type);
}

export function isActiveInCol(
  metadataJson: string,
  colYm: string,
  inferredStartYm: string | null,
): boolean {
  const { retiredAfterYm } = parseLifecycleMeta(metadataJson);
  const start = getEffectiveActiveFromYm(metadataJson, inferredStartYm);
  if (start && colYm < start) return false;
  if (retiredAfterYm && colYm > retiredAfterYm) return false;
  return true;
}
