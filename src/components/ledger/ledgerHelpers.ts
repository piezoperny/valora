export type ViewMode = 'list' | 'table';

export type TypeBadgeFilter =
  | 'all'
  | 'withdrawal'
  | 'deposit'
  | 'refund'
  | 'split'
  | 'excluded';

export interface SavedLedgerView {
  id: string;
  name: string;
  search: string;
  typeFilter: TypeBadgeFilter;
  selectedYear: string;
  selectedMonth: string;
  dateFrom: string;
  dateTo: string;
  selectedCategories: string[];
  viewMode: ViewMode;
}

export const LEDGER_PAGE_STEP = 100;

const WEEKDAY_FMT = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const MONTH_FMT = new Intl.DateTimeFormat('en-US', { month: 'short' });

export function toLocalIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseIsoDateLocal(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDayHeaderLabel(iso: string): string {
  const d = parseIsoDateLocal(iso);
  if (!d) return iso;
  const now = new Date();
  const todayIso = toLocalIso(now);
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const yesterdayIso = toLocalIso(yest);

  const weekday = WEEKDAY_FMT.format(d);
  const day = d.getDate();
  const month = MONTH_FMT.format(d);
  if (iso === todayIso) return `Today · ${weekday}, ${day} ${month}`;
  if (iso === yesterdayIso) return `Yesterday · ${weekday}, ${day} ${month}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${weekday}, ${day} ${month}`;
  }
  return `${weekday}, ${day} ${month} ${d.getFullYear()}`;
}

export function formatDatePill(iso: string): string {
  const d = parseIsoDateLocal(iso);
  if (!d) return iso;
  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_FMT.format(d);
  return `${day} ${month} ${d.getFullYear()}`;
}

export function parseSavedViews(raw: string | undefined): SavedLedgerView[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedLedgerView[]) : [];
  } catch {
    return [];
  }
}
