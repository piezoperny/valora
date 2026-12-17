export type DashboardPeriodMode = 'month' | 'year' | 'all';

export interface DashboardPeriod {
  mode: DashboardPeriodMode;
  yearMonth: string; // 'YYYY-MM'
  year: string; // 'YYYY'
}

export type DashboardWidgetId =
  | 'balance_trend'
  | 'latest_transactions'
  | 'cash_flow'
  | 'expenses_structure'
  | 'categories_watchlist'
  | 'spending_pace'
  | 'cash_advisor'
  | 'credit_utilization';

export interface DashboardWidgetConfig {
  id: DashboardWidgetId;
  label: string;
  description: string;
  visible: boolean;
  colSpan: 'full' | 'half';
}

export const DASHBOARD_LAYOUT_STORAGE_KEY = 'valora_dashboard_layout_v1';

export const DEFAULT_DASHBOARD_LAYOUT: readonly DashboardWidgetConfig[] = [
  {
    id: 'balance_trend',
    label: 'Balance trend',
    description: 'Net worth & asset bucket history with 12M projection',
    visible: true,
    colSpan: 'full',
  },
  {
    id: 'cash_flow',
    label: 'Cash flow',
    description: 'Income, expenses, savings rate & previous periods trend',
    visible: true,
    colSpan: 'half',
  },
  {
    id: 'expenses_structure',
    label: 'Expenses structure',
    description: 'Interactive category donut & breakdown list',
    visible: true,
    colSpan: 'half',
  },
  {
    id: 'latest_transactions',
    label: 'Latest transactions',
    description: 'Recent cashflow activity with split & refund badges',
    visible: true,
    colSpan: 'half',
  },
  {
    id: 'categories_watchlist',
    label: 'Categories watchlist',
    description: 'Pinned categories with sparklines & monthly budgets',
    visible: true,
    colSpan: 'half',
  },
  {
    id: 'spending_pace',
    label: 'Spending pace',
    description: 'Cumulative month spend vs 3-month average curve',
    visible: true,
    colSpan: 'half',
  },
  {
    id: 'cash_advisor',
    label: 'Cash & invest advisor',
    description: 'Liquid cash runway vs target emergency fund & investable surplus',
    visible: true,
    colSpan: 'half',
  },
  {
    id: 'credit_utilization',
    label: 'Credit utilization & liabilities',
    description: 'Credit card limits & loan balances',
    visible: true,
    colSpan: 'full',
  },
];

export function parseDashboardLayout(raw?: string): DashboardWidgetConfig[] {
  try {
    if (!raw) return DEFAULT_DASHBOARD_LAYOUT.map((w) => ({ ...w }));
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return DEFAULT_DASHBOARD_LAYOUT.map((w) => ({ ...w }));
    }

    const defaultMap = new Map(
      DEFAULT_DASHBOARD_LAYOUT.map((w) => [w.id, w]),
    );
    const seen = new Set<DashboardWidgetId>();
    const result: DashboardWidgetConfig[] = [];

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const id = (item as { id?: unknown }).id as DashboardWidgetId;
      const def = defaultMap.get(id);
      if (!def || seen.has(id)) continue;
      seen.add(id);
      result.push({
        ...def,
        visible:
          typeof (item as { visible?: unknown }).visible === 'boolean'
            ? ((item as { visible: boolean }).visible)
            : def.visible,
      });
    }

    for (const def of DEFAULT_DASHBOARD_LAYOUT) {
      if (!seen.has(def.id)) {
        result.push({ ...def });
      }
    }
    return result;
  } catch {
    return DEFAULT_DASHBOARD_LAYOUT.map((w) => ({ ...w }));
  }
}

export function readDashboardLayout(): DashboardWidgetConfig[] {
  try {
    return parseDashboardLayout(
      localStorage.getItem(DASHBOARD_LAYOUT_STORAGE_KEY) ?? undefined,
    );
  } catch {
    return DEFAULT_DASHBOARD_LAYOUT.map((w) => ({ ...w }));
  }
}

export function serializeDashboardLayout(
  layout: readonly DashboardWidgetConfig[],
): string {
  const payload = layout.map((w) => ({ id: w.id, visible: w.visible }));
  return JSON.stringify(payload);
}

export function saveDashboardLayout(layout: readonly DashboardWidgetConfig[]): void {
  try {
    localStorage.setItem(
      DASHBOARD_LAYOUT_STORAGE_KEY,
      serializeDashboardLayout(layout),
    );
  } catch {
    // ignore storage errors
  }
}

export function formatPctDelta(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}
