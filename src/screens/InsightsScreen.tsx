import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownUp,
  ArrowRight,
  Bookmark,
  Download,
  PieChart,
  Sparkles,
  X,
} from 'lucide-react';
import {
  addMonthsToYearMonth,
  buildNetWorthTimeline,
  computeExpensesBreakdown,
  filterEffectiveTimeline,
  getCurrentYearMonth,
  parseAnalyticsSettings,
} from '../domain/analytics';
import { normalizeLedger } from '../domain/ledger';
import {
  buildPivotTable,
  type PivotColumnMode,
  type PivotMetric,
  type PivotRowMode,
} from '../domain/pivot';
import { computePeriodEtfFlow } from '../domain/sankey';
import { exportTableToCsv } from '../importers/csvExporter';
import type {
  Account,
  AccountSnapshot,
  Category,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import {
  Card,
  PillBadge,
  SegmentedControl,
  TabularAmount,
} from '../components/ui';
import {
  CATEGORY_COLOR_PALETTE,
  getCategoryColor,
} from '../components/ui/CategoryIcon';
import { CashflowBarChart } from '../components/charts/CashflowBarChart';
import { CategoryDonutChart } from '../components/charts/CategoryDonutChart';
import {
  MonthlyExpensesRecapChart,
  type ExpenseTrendOverlayMode,
  type MonthlyExpenseRecapPoint,
  type MonthlyExpenseSeriesMeta,
} from '../components/charts/MonthlyExpensesRecapChart';
import { MoneyFlowSankeyChart } from '../components/charts/MoneyFlowSankeyChart';
import { RecapDigestView } from '../components/insights/RecapDigestView';
import type {
  InsightsSubTab,
  LedgerDrilldownTriggerInput,
} from '../types/navigation';

export interface InsightsScreenProps {
  transactions: readonly Transaction[];
  categories: readonly Category[];
  monthlySnapshots: readonly MonthlySnapshot[];
  settings: Record<string, string>;
  onSaveSetting?: (key: string, value: string) => Promise<void> | void;
  accounts?: readonly Account[];
  holdings?: readonly Holding[];
  accountSnapshots?: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  holdingTrades?: readonly HoldingTrade[];
  /** Backward-compatible alias for `holdingSnapshots` until M4 wires App.tsx */
  etfSnapshots?: readonly HoldingSnapshot[];
  privacyMask?: boolean;
  activeView?: InsightsSubTab;
  onActiveViewChange?: (view: InsightsSubTab) => void;
  onDrillDownToLedger?: (input: LedgerDrilldownTriggerInput) => void;
}

type AnalyticsViewId = InsightsSubTab;

interface SavedPivotView {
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

function parseSavedPivotViews(raw: string | undefined): SavedPivotView[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedPivotView[]) : [];
  } catch {
    return [];
  }
}

const NAV_VIEWS: Array<{
  id: AnalyticsViewId;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'recap', label: 'Recap Digest', shortLabel: 'Recap', icon: Sparkles },
  { id: 'trends', label: 'Trends Comparison', shortLabel: 'Trends', icon: Activity },
  { id: 'cashflow', label: 'Cash & Money Flow', shortLabel: 'Cash Flow', icon: ArrowDownUp },
  { id: 'pivot', label: 'Pivot Table', shortLabel: 'Pivot', icon: PieChart },
];

function maskText(currency: string): string {
  return `${currency}••••`;
}

function buildContinuousYearMonths(startYm: string, endYm: string): string[] {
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

function pickSubcategoryColor(
  index: number,
  parentColor: string,
  usedColors: Set<string>,
): string {
  if (index === 0) {
    usedColors.add(parentColor.toUpperCase());
    return parentColor;
  }
  for (const hex of CATEGORY_COLOR_PALETTE) {
    const upper = hex.toUpperCase();
    if (!usedColors.has(upper)) {
      usedColors.add(upper);
      return hex;
    }
  }
  return CATEGORY_COLOR_PALETTE[index % CATEGORY_COLOR_PALETTE.length];
}

export const InsightsScreen: React.FC<InsightsScreenProps> = ({
  transactions,
  categories,
  monthlySnapshots,
  settings,
  onSaveSetting,
  accounts = [],
  holdings = [],
  accountSnapshots = [],
  holdingSnapshots,
  holdingTrades = [],
  etfSnapshots = [],
  privacyMask = false,
  activeView: controlledActiveView,
  onActiveViewChange,
  onDrillDownToLedger,
}) => {
  const resolvedHoldingSnapshots = holdingSnapshots ?? etfSnapshots;
  const parsedSettings = useMemo(
    () => parseAnalyticsSettings(settings),
    [settings],
  );
  const currency = parsedSettings.currencySymbol;

  const [internalActiveView, setInternalActiveView] =
    useState<AnalyticsViewId>('recap');
  const activeView = controlledActiveView ?? internalActiveView;
  const setActiveView = (next: AnalyticsViewId) => {
    setInternalActiveView(next);
    onActiveViewChange?.(next);
  };

  const buildPivotColPeriod = (
    col: string,
  ): { yearMonth?: string; year?: string; dateFrom?: string; dateTo?: string } => {
    if (/^\d{4}-\d{2}$/.test(col)) {
      return { yearMonth: col };
    }
    if (/^\d{4}$/.test(col)) {
      return { year: col };
    }
    const qMatch = /^(\d{4})-Q([1-4])$/.exec(col);
    if (qMatch) {
      const y = Number(qMatch[1]);
      const q = Number(qMatch[2]);
      const startMonth = String((q - 1) * 3 + 1).padStart(2, '0');
      const endMonthNum = q * 3;
      const endMonth = String(endMonthNum).padStart(2, '0');
      const lastDay = new Date(y, endMonthNum, 0).getDate();
      return {
        dateFrom: `${y}-${startMonth}-01`,
        dateTo: `${y}-${endMonth}-${String(lastDay).padStart(2, '0')}`,
      };
    }
    return {};
  };

  const activeTxs = useMemo(
    () => transactions.filter((t) => t.deleted_at_ms === null),
    [transactions],
  );

  const ledger = useMemo(() => normalizeLedger(activeTxs), [activeTxs]);

  const currentYm = useMemo(() => getCurrentYearMonth(), []);

  const cappedAccountSnapshots = useMemo(
    () => accountSnapshots.filter((s) => s.year_month <= currentYm),
    [accountSnapshots, currentYm],
  );
  const cappedHoldingSnapshots = useMemo(
    () => resolvedHoldingSnapshots.filter((s) => s.year_month <= currentYm),
    [resolvedHoldingSnapshots, currentYm],
  );

  const timeline = useMemo(
    () =>
      filterEffectiveTimeline(
        buildNetWorthTimeline(monthlySnapshots, activeTxs, {
          accounts,
          holdings,
          accountSnapshots: cappedAccountSnapshots,
          holdingSnapshots: cappedHoldingSnapshots,
        }),
        currentYm,
      ),
    [
      monthlySnapshots,
      activeTxs,
      accounts,
      holdings,
      cappedAccountSnapshots,
      cappedHoldingSnapshots,
      currentYm,
    ],
  );

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const ms of monthlySnapshots) {
      if (ms.deleted_at_ms === null && ms.year_month <= currentYm) set.add(ms.year_month);
    }
    for (const t of activeTxs) {
      if (t.date.length >= 7) set.add(t.date.slice(0, 7));
    }
    const arr = Array.from(set).sort((a, b) => a.localeCompare(b));
    return arr;
  }, [monthlySnapshots, activeTxs, currentYm]);

  const primaryCategories = useMemo(() => {
    const set = new Set<string>();
    for (const t of activeTxs) {
      if (t.primary_category) set.add(t.primary_category);
    }
    for (const c of categories) {
      if (c.deleted_at_ms === null && c.is_archived === 0 && c.primary_name) {
        set.add(c.primary_name);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeTxs, categories]);

  // --------------------------------------------------------------------------
  // View 1: Trends Comparison state
  // --------------------------------------------------------------------------
  const [trendsCategory, setTrendsCategory] = useState<string>('ALL');
  const [trendsMonths, setTrendsMonths] = useState<'6' | '12' | '24' | 'ALL'>('12');
  const [trendsHiddenSeries, setTrendsHiddenSeries] = useState<Set<string>>(
    () => new Set(),
  );
  const [trendsOverlay, setTrendsOverlay] =
    useState<ExpenseTrendOverlayMode>('off');

  const handleTrendsCategoryChange = (nextCategory: string) => {
    setTrendsCategory(nextCategory);
    setTrendsHiddenSeries(new Set());
  };

  const handleToggleTrendsSeries = (seriesKey: string) => {
    setTrendsHiddenSeries((prev) => {
      const next = new Set(prev);
      if (next.has(seriesKey)) {
        next.delete(seriesKey);
      } else {
        next.add(seriesKey);
      }
      return next;
    });
  };

  const primaryCategoryColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      if (c.deleted_at_ms !== null) continue;
      const key = c.primary_name.trim().toLowerCase();
      if (!key) continue;
      const cleanedHex = c.color_hex?.trim();
      const hasCustom = Boolean(
        cleanedHex && cleanedHex.toUpperCase() !== '#9AA5B1',
      );
      if (!map.has(key) || hasCustom) {
        map.set(key, getCategoryColor(c.primary_name, c.color_hex));
      }
    }
    return map;
  }, [categories]);

  const trendsData = useMemo(() => {
    if (activeView !== 'trends') {
      return {
        points: [] as MonthlyExpenseRecapPoint[],
        series: [] as MonthlyExpenseSeriesMeta[],
        isSubcategoryBreakdown: false,
        currentAmount: 0,
        avg3m: 0,
        avg12m: 0,
        periodDelta: 0,
        periodDeltaPct: null as number | null,
      };
    }

    const validAvailableMonths = availableMonths.filter((m) =>
      /^\d{4}-\d{2}$/.test(m),
    );
    let firstAnyExpenseYm: string | null = null;
    let lastAnyExpenseYm: string | null = null;

    for (const entry of ledger.leafEntries) {
      if (entry.kind !== 'expense') continue;
      if (entry.netAmount <= 0) continue;
      if (!/^\d{4}-\d{2}$/.test(entry.yearMonth)) continue;
      if (firstAnyExpenseYm === null || entry.yearMonth < firstAnyExpenseYm) {
        firstAnyExpenseYm = entry.yearMonth;
      }
      if (lastAnyExpenseYm === null || entry.yearMonth > lastAnyExpenseYm) {
        lastAnyExpenseYm = entry.yearMonth;
      }
    }

    const latestAvailableYm =
      validAvailableMonths.length > 0
        ? validAvailableMonths[validAvailableMonths.length - 1]
        : null;
    const endYm =
      latestAvailableYm && lastAnyExpenseYm
        ? latestAvailableYm >= lastAnyExpenseYm
          ? latestAvailableYm
          : lastAnyExpenseYm
        : (latestAvailableYm ?? lastAnyExpenseYm);

    if (!endYm) {
      return {
        points: [] as MonthlyExpenseRecapPoint[],
        series: [] as MonthlyExpenseSeriesMeta[],
        isSubcategoryBreakdown: false,
        currentAmount: 0,
        avg3m: 0,
        avg12m: 0,
        periodDelta: 0,
        periodDeltaPct: null as number | null,
      };
    }

    const earliestAvailableYm =
      validAvailableMonths.length > 0 ? validAvailableMonths[0] : endYm;
    const rawStartYm = firstAnyExpenseYm ?? earliestAvailableYm;
    const historyStartYm = rawStartYm <= endYm ? rawStartYm : endYm;
    const allCalendarMonths = buildContinuousYearMonths(historyStartYm, endYm);

    if (allCalendarMonths.length === 0) {
      return {
        points: [] as MonthlyExpenseRecapPoint[],
        series: [] as MonthlyExpenseSeriesMeta[],
        isSubcategoryBreakdown: false,
        currentAmount: 0,
        avg3m: 0,
        avg12m: 0,
        periodDelta: 0,
        periodDeltaPct: null as number | null,
      };
    }

    const visibleStartIdx =
      trendsMonths === 'ALL'
        ? 0
        : Math.max(0, allCalendarMonths.length - Number(trendsMonths));
    const visibleMonths = allCalendarMonths.slice(visibleStartIdx);
    const visibleMonthSet = new Set(visibleMonths);

    const normalizedSelectedCat =
      trendsCategory === 'ALL' ? null : trendsCategory.trim().toLowerCase();

    const matchingExpenses = ledger.leafEntries.filter((entry) => {
      if (entry.kind !== 'expense' || entry.netAmount <= 0) return false;
      if (!normalizedSelectedCat) return true;
      const entryPrimary = (
        entry.tx.primary_category.trim() || 'Uncategorized'
      ).toLowerCase();
      return entryPrimary === normalizedSelectedCat;
    });

    const hasSubcategories =
      normalizedSelectedCat !== null &&
      matchingExpenses.some(
        (entry) =>
          visibleMonthSet.has(entry.yearMonth) &&
          entry.tx.secondary_category.trim() !== '',
      );

    const segmentsByMonth = new Map<string, Record<string, number>>();
    const visibleTotalsByKey = new Map<string, { label: string; total: number }>();

    for (const entry of matchingExpenses) {
      let seriesLabel: string;
      if (normalizedSelectedCat === null) {
        seriesLabel = entry.tx.primary_category.trim() || 'Uncategorized';
      } else if (hasSubcategories) {
        seriesLabel = entry.tx.secondary_category.trim() || 'General';
      } else {
        seriesLabel = trendsCategory.trim() || 'Uncategorized';
      }
      const seriesKey = seriesLabel.toLowerCase();

      let monthSegments = segmentsByMonth.get(entry.yearMonth);
      if (!monthSegments) {
        monthSegments = {};
        segmentsByMonth.set(entry.yearMonth, monthSegments);
      }
      monthSegments[seriesKey] = (monthSegments[seriesKey] ?? 0) + entry.netAmount;

      if (visibleMonthSet.has(entry.yearMonth)) {
        const existing = visibleTotalsByKey.get(seriesKey);
        if (existing) {
          existing.total += entry.netAmount;
        } else {
          visibleTotalsByKey.set(seriesKey, {
            label: seriesLabel,
            total: entry.netAmount,
          });
        }
      }
    }

    const sortedSeriesEntries = Array.from(visibleTotalsByKey.entries()).sort(
      ([, a], [, b]) => b.total - a.total || a.label.localeCompare(b.label),
    );

    const usedSubColors = new Set<string>();
    const parentColor =
      normalizedSelectedCat !== null
        ? (primaryCategoryColorMap.get(normalizedSelectedCat) ??
          getCategoryColor(trendsCategory))
        : '';

    const series: MonthlyExpenseSeriesMeta[] = sortedSeriesEntries.map(
      ([key, meta], idx) => ({
        key,
        label: meta.label,
        total: meta.total,
        color:
          normalizedSelectedCat === null
            ? (primaryCategoryColorMap.get(key) ?? getCategoryColor(meta.label))
            : hasSubcategories
              ? pickSubcategoryColor(idx, parentColor, usedSubColors)
              : parentColor,
      }),
    );

    const monthTotals = allCalendarMonths.map((ym) => {
      const rawSegments = segmentsByMonth.get(ym) ?? {};
      let visibleTotal = 0;
      for (const [k, v] of Object.entries(rawSegments)) {
        if (!trendsHiddenSeries.has(k)) {
          visibleTotal += v;
        }
      }
      return { yearMonth: ym, segments: rawSegments, total: visibleTotal };
    });

    const allPoints: MonthlyExpenseRecapPoint[] = monthTotals.map((pt, idx) => {
      const slice3 = monthTotals.slice(Math.max(0, idx - 2), idx + 1);
      const avg3 =
        slice3.reduce((acc, p) => acc + p.total, 0) / Math.max(1, slice3.length);
      const slice12 = monthTotals.slice(Math.max(0, idx - 11), idx + 1);
      const avg12 =
        slice12.reduce((acc, p) => acc + p.total, 0) /
        Math.max(1, slice12.length);
      const prev = idx > 0 ? monthTotals[idx - 1].total : null;
      const momPct =
        prev !== null && prev > 0 ? ((pt.total - prev) / prev) * 100 : null;
      return {
        yearMonth: pt.yearMonth,
        segments: pt.segments,
        total: pt.total,
        avg3,
        avg12,
        momPct,
      };
    });

    const points = allPoints.slice(visibleStartIdx);
    const currentPeriod = allPoints[allPoints.length - 1];
    const prevPeriod =
      allPoints.length >= 2 ? allPoints[allPoints.length - 2] : null;
    const periodDelta =
      currentPeriod && prevPeriod ? currentPeriod.total - prevPeriod.total : 0;
    const periodDeltaPct =
      currentPeriod && prevPeriod && prevPeriod.total > 0
        ? (periodDelta / prevPeriod.total) * 100
        : null;

    return {
      points,
      series,
      isSubcategoryBreakdown: hasSubcategories,
      currentAmount: currentPeriod?.total ?? 0,
      avg3m: currentPeriod?.avg3 ?? 0,
      avg12m: currentPeriod?.avg12 ?? 0,
      periodDelta,
      periodDeltaPct,
    };
  }, [
    activeView,
    availableMonths,
    trendsMonths,
    ledger.leafEntries,
    trendsCategory,
    trendsHiddenSeries,
    primaryCategoryColorMap,
  ]);

  // --------------------------------------------------------------------------
  // View 3: Cash & Money Flow state
  // --------------------------------------------------------------------------
  const [cashflowMonths, setCashflowMonths] = useState<'12' | '24' | '60'>('12');
  const [flowPeriod, setFlowPeriod] = useState<string>('LATEST');
  const [flowChartMode, setFlowChartMode] = useState<'sankey' | 'donut'>('sankey');

  const availableFlowYears = useMemo(() => {
    const years = new Set<string>();
    for (const m of availableMonths) {
      if (m.length >= 4) years.add(m.slice(0, 4));
    }
    for (const p of timeline) {
      if (p.yearMonth.length >= 4) years.add(p.yearMonth.slice(0, 4));
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [availableMonths, timeline]);

  const activeFlowYm = useMemo(() => {
    if (flowPeriod !== 'LATEST') return flowPeriod;
    if (availableMonths.length > 0) return availableMonths[availableMonths.length - 1];
    if (timeline.length > 0) return timeline[timeline.length - 1].yearMonth;
    return 'ALL';
  }, [flowPeriod, timeline, availableMonths]);

  const cashFlowBreakdown = useMemo(() => {
    if (activeView !== 'cashflow') {
      return {
        yearMonth: activeFlowYm,
        income: 0,
        expenses: 0,
        netSavings: 0,
        savingsRatePct: 0,
        investedAmount: 0,
        soldAmount: 0,
        categories: [],
      };
    }
    const expensesRes = computeExpensesBreakdown(activeTxs, activeFlowYm, { ledger });
    const etfFlow = computePeriodEtfFlow({
      period: activeFlowYm,
      holdingTrades,
      monthlySnapshots,
      accounts,
      holdings,
      accountSnapshots: cappedAccountSnapshots,
      holdingSnapshots: cappedHoldingSnapshots,
      toYearMonth: currentYm,
    });
    if (activeFlowYm === 'ALL') {
      const income =
        timeline.length > 0
          ? timeline.reduce((sum, p) => sum + p.income, 0)
          : ledger.leafEntries
              .filter((e) => e.kind === 'income')
              .reduce((sum, e) => sum + e.netAmount, 0);
      const expenses =
        timeline.length > 0
          ? timeline.reduce((sum, p) => sum + p.expenses, 0)
          : expensesRes.totalExpenses;
      const netSavings = income - expenses;
      const savingsRatePct = income > 0 ? (netSavings / income) * 100 : 0;
      return {
        yearMonth: activeFlowYm,
        income,
        expenses,
        netSavings,
        savingsRatePct,
        investedAmount: etfFlow.boughtAmount,
        soldAmount: etfFlow.soldAmount,
        categories: expensesRes.categories,
      };
    }
    if (/^\d{4}$/.test(activeFlowYm)) {
      const prefix = `${activeFlowYm}-`;
      const yearPoints = timeline.filter((p) => p.yearMonth.startsWith(prefix));
      let income = 0;
      let expenses = 0;
      if (yearPoints.length > 0) {
        income = yearPoints.reduce((sum, p) => sum + p.income, 0);
        expenses = yearPoints.reduce((sum, p) => sum + p.expenses, 0);
      } else {
        for (const [ym, cf] of ledger.monthlyTotals.entries()) {
          if (ym.startsWith(prefix)) {
            income += cf.income;
            expenses += cf.expenses;
          }
        }
      }
      if (expenses <= 0 && expensesRes.totalExpenses > 0) {
        expenses = expensesRes.totalExpenses;
      }
      const netSavings = income - expenses;
      const savingsRatePct = income > 0 ? (netSavings / income) * 100 : 0;
      return {
        yearMonth: activeFlowYm,
        income,
        expenses,
        netSavings,
        savingsRatePct,
        investedAmount: etfFlow.boughtAmount,
        soldAmount: etfFlow.soldAmount,
        categories: expensesRes.categories,
      };
    }
    const point = timeline.find((p) => p.yearMonth === activeFlowYm);
    const ledgerMonth = ledger.monthlyTotals.get(activeFlowYm);
    const income = point ? point.income : (ledgerMonth?.income ?? 0);
    const expenses = point ? point.expenses : expensesRes.totalExpenses;
    const netSavings = income - expenses;
    const savingsRatePct = income > 0 ? (netSavings / income) * 100 : 0;
    return {
      yearMonth: activeFlowYm,
      income,
      expenses,
      netSavings,
      savingsRatePct,
      investedAmount: etfFlow.boughtAmount,
      soldAmount: etfFlow.soldAmount,
      categories: expensesRes.categories,
    };
  }, [
    activeView,
    timeline,
    activeTxs,
    activeFlowYm,
    ledger,
    holdingTrades,
    monthlySnapshots,
    accounts,
    holdings,
    cappedAccountSnapshots,
    cappedHoldingSnapshots,
    currentYm,
  ]);

  // --------------------------------------------------------------------------
  // View 3: Pivot Table state
  // --------------------------------------------------------------------------
  const [pivotRows, setPivotRows] = useState<PivotRowMode>('primary');
  const [pivotCols, setPivotCols] = useState<PivotColumnMode>('month');
  const [pivotMetric, setPivotMetric] = useState<PivotMetric>('expense');
  const [pivotFrom, setPivotFrom] = useState<string>('');
  const [pivotTo, setPivotTo] = useState<string>('');
  const [pivotCats, setPivotCats] = useState<string[]>([]);
  const [pivotShowDelta, setPivotShowDelta] = useState<boolean>(false);
  const [savedPivotViews, setSavedPivotViews] = useState<SavedPivotView[]>(() =>
    parseSavedPivotViews(settings.pivot_saved_views_json),
  );
  useEffect(() => {
    setSavedPivotViews(parseSavedPivotViews(settings.pivot_saved_views_json));
  }, [settings.pivot_saved_views_json]);
  const [pivotViewName, setPivotViewName] = useState<string>('');
  const [pivotViewsOpen, setPivotViewsOpen] = useState<boolean>(false);
  const pivotViewsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pivotViewsOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (pivotViewsRef.current && !pivotViewsRef.current.contains(e.target as Node)) {
        setPivotViewsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPivotViewsOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pivotViewsOpen]);

  const pivotResult = useMemo(() => {
    if (activeView !== 'pivot') {
      return {
        columns: [] as string[],
        rows: [],
        columnTotals: {} as Record<string, number>,
        grandTotal: 0,
      };
    }
    return buildPivotTable(activeTxs, {
      rows: pivotRows,
      columns: pivotCols,
      metric: pivotMetric,
      dateRange:
        pivotFrom || pivotTo
          ? { from: pivotFrom || undefined, to: pivotTo || undefined }
          : undefined,
      categories: pivotCats.length > 0 ? pivotCats : undefined,
      includePeriodDelta: pivotShowDelta,
      ledger,
    });
  }, [
    activeView,
    activeTxs,
    pivotRows,
    pivotCols,
    pivotMetric,
    pivotFrom,
    pivotTo,
    pivotCats,
    pivotShowDelta,
    ledger,
  ]);

  const maxPivotCell = useMemo(() => {
    if (activeView !== 'pivot') return 0;
    let max = 0;
    for (const r of pivotResult.rows) {
      for (const c of pivotResult.columns) {
        const val = Math.abs(r.cells[c] ?? 0);
        if (val > max) max = val;
      }
    }
    return max;
  }, [activeView, pivotResult]);

  const handleExportPivotCsv = () => {
    const headers = [
      pivotRows === 'primary_secondary' ? 'Category > Subcategory' : 'Category',
      ...pivotResult.columns,
      'Total',
    ];
    const rows = pivotResult.rows.map((r) => [
      r.secondaryCategory
        ? `${r.primaryCategory} > ${r.secondaryCategory}`
        : r.primaryCategory,
      ...pivotResult.columns.map((c) => r.cells[c] ?? 0),
      r.total,
    ]);
    rows.push([
      'Total',
      ...pivotResult.columns.map((c) => pivotResult.columnTotals[c] ?? 0),
      pivotResult.grandTotal,
    ]);
    const csv = exportTableToCsv(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `valora-pivot-${pivotMetric}-${pivotCols}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSavePivotView = () => {
    const name = pivotViewName.trim();
    if (!name) return;
    const next: SavedPivotView = {
      id: `${Date.now()}`,
      name,
      rowMode: pivotRows,
      columnMode: pivotCols,
      metric: pivotMetric,
      dateFrom: pivotFrom,
      dateTo: pivotTo,
      selectedCategories: pivotCats,
      showDelta: pivotShowDelta,
    };
    const updated = [next, ...savedPivotViews];
    setSavedPivotViews(updated);
    void onSaveSetting?.('pivot_saved_views_json', JSON.stringify(updated));
    setPivotViewName('');
    setPivotViewsOpen(false);
  };

  return (
    <div className="space-y-4" data-testid="insights-screen">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Analytics</h1>
        <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
          Recap digest, spending trends, cash flow &amp; pivot explorer
        </p>
      </div>

      {/* Mobile Horizontal Pill Sub-Nav */}
      <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {NAV_VIEWS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              data-testid={`insights-nav-${item.id}`}
              className={[
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 border',
                isActive
                  ? 'bg-surface-light dark:bg-surface-muted-dark text-ink-light dark:text-white border-black/[0.08] dark:border-white/[0.08] shadow-2xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                  : 'bg-surface-muted-light/70 dark:bg-surface-dark/80 border-transparent text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
              ].join(' ')}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* Desktop Left Sub-Navigation Rail */}
        <aside className="hidden lg:flex lg:flex-col w-56 shrink-0 gap-1 rounded-2xl bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.07)] p-2">
          {NAV_VIEWS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                data-testid={`insights-rail-${item.id}`}
                className={[
                  'w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-left transition-colors cursor-pointer',
                  isActive
                    ? 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-white font-semibold'
                    : 'text-ink-muted-light dark:text-ink-muted-dark hover:bg-surface-muted-light/60 dark:hover:bg-surface-muted-dark/60 hover:text-ink-light dark:hover:text-ink-dark',
                ].join(' ')}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Active Analytics View Panel */}
        <div className="flex-1 min-w-0 w-full space-y-4">
          {activeView === 'recap' && (
            <RecapDigestView
              transactions={activeTxs}
              categories={categories}
              monthlySnapshots={monthlySnapshots}
              accounts={accounts}
              holdings={holdings}
              accountSnapshots={cappedAccountSnapshots}
              holdingSnapshots={cappedHoldingSnapshots}
              holdingTrades={holdingTrades}
              ledger={ledger}
              currency={currency}
              privacyMask={privacyMask}
              onDrillDownCategory={
                onDrillDownToLedger
                  ? (category, { granularity, period }) =>
                      onDrillDownToLedger({
                        category,
                        ...(granularity === 'month'
                          ? { yearMonth: period }
                          : { year: period }),
                        sourceLabel: `Recap · ${category} (${period})`,
                        returnInsightsTab: 'recap',
                      })
                  : undefined
              }
            />
          )}

          {/* =============================================================== */}
          {/* VIEW 1: Trends Comparison                                       */}
          {/* =============================================================== */}
          {activeView === 'trends' && (
            <div className="space-y-4" data-testid="insights-view-trends">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold tracking-tight">
                    Trends Comparison
                  </h2>
                  <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Category spending trajectory vs. 3M and 12M running averages
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Select category for trends"
                    value={trendsCategory}
                    onChange={(e) => handleTrendsCategoryChange(e.target.value)}
                    className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.06] cursor-pointer"
                  >
                    <option value="ALL">All Categories</option>
                    {primaryCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>

                  <SegmentedControl<'6' | '12' | '24' | 'ALL'>
                    size="sm"
                    value={trendsMonths}
                    onChange={setTrendsMonths}
                    options={[
                      { value: '6', label: '6M' },
                      { value: '12', label: '12M' },
                      { value: '24', label: '24M' },
                      { value: 'ALL', label: 'All' },
                    ]}
                  />

                  {onDrillDownToLedger && (
                    <button
                      type="button"
                      data-testid="trends-drilldown-btn"
                      onClick={() =>
                        onDrillDownToLedger({
                          category:
                            trendsCategory === 'ALL' ? null : trendsCategory,
                          year: 'ALL',
                          sourceLabel:
                            trendsCategory === 'ALL'
                              ? 'Trends · All categories'
                              : `Trends · ${trendsCategory}`,
                          returnInsightsTab: 'trends',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold bg-sage-mint/15 text-sage-mint hover:bg-sage-mint/25 transition-colors cursor-pointer"
                    >
                      <span>View transactions</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Latest Month
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={trendsData.currentAmount}
                      currency={currency}
                      decimals={0}
                      className="block text-base font-semibold mt-0.5"
                    />
                  )}
                </Card>
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    vs. Prior Month
                  </span>
                  <p
                    className={[
                      'text-base font-semibold tabular-nums mt-0.5',
                      trendsData.periodDelta <= 0 ? 'text-sage-mint dark:text-pine-text' : 'text-coral',
                    ].join(' ')}
                  >
                    {privacyMask
                      ? '••%'
                      : trendsData.periodDeltaPct === null
                        ? '—'
                        : `${trendsData.periodDeltaPct >= 0 ? '+' : ''}${trendsData.periodDeltaPct.toFixed(1)}%`}
                  </p>
                </Card>
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    3M Running Avg
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={trendsData.avg3m}
                      currency={currency}
                      decimals={0}
                      className="block text-base font-semibold mt-0.5"
                    />
                  )}
                </Card>
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    12M Running Avg
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={trendsData.avg12m}
                      currency={currency}
                      decimals={0}
                      className="block text-base font-semibold mt-0.5"
                    />
                  )}
                </Card>
              </div>

              <Card padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold tracking-tight">
                      Monthly Expenses Recap
                    </h3>
                    <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                      {trendsCategory === 'ALL'
                        ? 'Stacked by primary category · click legend pills to filter'
                        : trendsData.isSubcategoryBreakdown
                          ? `Stacked by subcategory in ${trendsCategory} · click legend pills to filter`
                          : `Monthly spend for ${trendsCategory}`}
                    </p>
                  </div>
                </div>

                <MonthlyExpensesRecapChart
                  points={trendsData.points}
                  series={trendsData.series}
                  hiddenSeriesKeys={trendsHiddenSeries}
                  onToggleSeries={handleToggleTrendsSeries}
                  onResetHidden={() => setTrendsHiddenSeries(new Set())}
                  overlayMode={trendsOverlay}
                  onChangeOverlayMode={setTrendsOverlay}
                  currency={currency}
                  privacyMask={privacyMask}
                />
              </Card>

              <Card padding="md">
                {/* Monthly Trend Table with Averages */}
                {trendsData.points.length === 0 ? (
                  <p className="py-8 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    No expense history available for this selection.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs tabular-nums">
                      <thead>
                        <tr className="border-b border-black/[0.06] dark:border-white/[0.06] text-ink-muted-light dark:text-ink-muted-dark">
                          <th className="py-2 pr-3 font-medium">Month</th>
                          <th className="py-2 px-3 font-medium text-right">Spend</th>
                          <th className="py-2 px-3 font-medium text-right">MoM %</th>
                          <th className="py-2 px-3 font-medium text-right">3M Avg</th>
                          <th className="py-2 pl-3 font-medium text-right">12M Avg</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.04]">
                        {trendsData.points
                          .slice()
                          .reverse()
                          .map((pt) => (
                            <tr key={pt.yearMonth}>
                              <td className="py-2 pr-3 font-medium tabular-nums">
                                {pt.yearMonth}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {privacyMask ? (
                                  <span className="tabular-nums font-semibold">
                                    {maskText(currency)}
                                  </span>
                                ) : (
                                  <TabularAmount
                                    amount={pt.total}
                                    currency={currency}
                                    decimals={0}
                                    className="font-semibold"
                                  />
                                )}
                              </td>
                              <td className="py-2 px-3 text-right tabular-nums">
                                {pt.momPct === null ? (
                                  '—'
                                ) : (
                                  <span
                                    className={
                                      pt.momPct <= 0 ? 'text-sage-mint dark:text-pine-text' : 'text-coral'
                                    }
                                  >
                                    {pt.momPct >= 0 ? '+' : ''}
                                    {pt.momPct.toFixed(1)}%
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right text-ink-muted-light dark:text-ink-muted-dark">
                                {privacyMask ? (
                                  <span className="tabular-nums">{maskText(currency)}</span>
                                ) : (
                                  <TabularAmount
                                    amount={pt.avg3}
                                    currency={currency}
                                    decimals={0}
                                  />
                                )}
                              </td>
                              <td className="py-2 pl-3 text-right text-ink-muted-light dark:text-ink-muted-dark">
                                {privacyMask ? (
                                  <span className="tabular-nums">{maskText(currency)}</span>
                                ) : (
                                  <TabularAmount
                                    amount={pt.avg12}
                                    currency={currency}
                                    decimals={0}
                                  />
                                )}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* VIEW 3: Cash & Money Flow                                       */}
          {/* =============================================================== */}
          {activeView === 'cashflow' && (
            <div className="space-y-4" data-testid="insights-view-cashflow">
              <Card padding="md" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold tracking-tight">
                      Historical Cashflow &amp; Savings Rate
                    </h2>
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                      Monthly income vs. net expenses with 12M moving average
                    </p>
                  </div>
                  <SegmentedControl<'12' | '24' | '60'>
                    size="sm"
                    value={cashflowMonths}
                    onChange={setCashflowMonths}
                    options={[
                      { value: '12', label: '12M' },
                      { value: '24', label: '24M' },
                      { value: '60', label: '5Y' },
                    ]}
                  />
                </div>

                <CashflowBarChart
                  timeline={timeline}
                  currency={currency}
                  maxMonths={Number(cashflowMonths)}
                  privacyMask={privacyMask}
                />
              </Card>

              {/* Proportional Income -> Category Groups + Net Savings */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Money Flow Breakdown
                  </h3>
                  <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    How income allocates into expense categories and net savings
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl<'sankey' | 'donut'>
                    size="sm"
                    ariaLabel="Money flow chart type"
                    value={flowChartMode}
                    onChange={setFlowChartMode}
                    options={[
                      { value: 'sankey', label: 'Sankey' },
                      { value: 'donut', label: 'Donut' },
                    ]}
                  />
                  <select
                    aria-label="Select period for money flow"
                    data-testid="money-flow-period-select"
                    value={flowPeriod}
                    onChange={(e) => setFlowPeriod(e.target.value)}
                    className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.06] cursor-pointer"
                  >
                    <option value="LATEST">Latest Month</option>
                    <option value="ALL">All Time</option>
                    {availableFlowYears.length > 0 && (
                      <optgroup label="Years">
                        {availableFlowYears.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {availableMonths.length > 0 && (
                      <optgroup label="Months">
                        {availableMonths
                          .slice()
                          .reverse()
                          .map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Income
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold text-sage-mint dark:text-pine-text mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={cashFlowBreakdown.income}
                      currency={currency}
                      decimals={0}
                      className="block text-base font-semibold text-sage-mint dark:text-pine-text mt-0.5"
                    />
                  )}
                </Card>
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Expenses
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold text-coral mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={cashFlowBreakdown.expenses}
                      currency={currency}
                      decimals={0}
                      className="block text-base font-semibold text-coral mt-0.5"
                    />
                  )}
                </Card>
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                    Net Savings ({privacyMask ? '••%' : `${cashFlowBreakdown.savingsRatePct.toFixed(0)}%`})
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={cashFlowBreakdown.netSavings}
                      currency={currency}
                      showSign
                      colorize
                      decimals={0}
                      className="block text-base font-semibold mt-0.5"
                    />
                  )}
                </Card>
              </div>

              <Card padding="md">
                {flowChartMode === 'sankey' ? (
                  <MoneyFlowSankeyChart
                    income={cashFlowBreakdown.income}
                    expenses={cashFlowBreakdown.expenses}
                    investedAmount={cashFlowBreakdown.investedAmount}
                    soldAmount={cashFlowBreakdown.soldAmount}
                    categories={cashFlowBreakdown.categories}
                    categoryRecords={categories}
                    currency={currency}
                    privacyMask={privacyMask}
                    onDrillDownCategory={
                      onDrillDownToLedger
                        ? (category) =>
                            onDrillDownToLedger({
                              category,
                              ...(/^\d{4}-\d{2}$/.test(activeFlowYm)
                                ? { yearMonth: activeFlowYm }
                                : /^\d{4}$/.test(activeFlowYm)
                                  ? { year: activeFlowYm }
                                  : { year: 'ALL' }),
                              sourceLabel: `Cash Flow · ${category} (${
                                activeFlowYm === 'ALL' ? 'All Time' : activeFlowYm
                              })`,
                              returnInsightsTab: 'cashflow',
                            })
                        : undefined
                    }
                  />
                ) : (
                  <CategoryDonutChart
                    categories={cashFlowBreakdown.categories}
                    totalExpenses={cashFlowBreakdown.expenses}
                    currency={currency}
                    privacyMask={privacyMask}
                    onDrillDownCategory={
                      onDrillDownToLedger
                        ? (category) =>
                            onDrillDownToLedger({
                              category,
                              ...(/^\d{4}-\d{2}$/.test(activeFlowYm)
                                ? { yearMonth: activeFlowYm }
                                : /^\d{4}$/.test(activeFlowYm)
                                  ? { year: activeFlowYm }
                                  : { year: 'ALL' }),
                              sourceLabel: `Cash Flow · ${category} (${
                                activeFlowYm === 'ALL' ? 'All Time' : activeFlowYm
                              })`,
                              returnInsightsTab: 'cashflow',
                            })
                        : undefined
                    }
                  />
                )}
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* VIEW 3: Configurable Pivot Table                                */}
          {/* =============================================================== */}
          {activeView === 'pivot' && (
            <div className="space-y-4" data-testid="insights-view-pivot">
              <Card padding="md" className="space-y-3 overflow-visible">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold tracking-tight">
                      Pivot Table
                    </h2>
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                      Configurable matrix with heatmap shading, period deltas, and CSV export
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative" ref={pivotViewsRef}>
                      <button
                        type="button"
                        aria-expanded={pivotViewsOpen}
                        onClick={() => setPivotViewsOpen((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] cursor-pointer"
                      >
                        <Bookmark className="w-3 h-3 text-sage-mint" />
                        <span className="tabular-nums">Views ({savedPivotViews.length})</span>
                      </button>

                      {pivotViewsOpen && (
                        <div className="absolute right-0 mt-1.5 w-64 rounded-2xl bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] shadow-lg p-2.5 z-30 space-y-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              aria-label="Saved pivot view name"
                              value={pivotViewName}
                              onChange={(e) => setPivotViewName(e.target.value)}
                              placeholder="Save pivot preset…"
                              className="flex-1 rounded-lg px-2 py-1 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                            />
                            <button
                              type="button"
                              onClick={handleSavePivotView}
                              disabled={!pivotViewName.trim()}
                              className="rounded-lg px-2.5 py-1 text-xs font-medium bg-sage-mint text-white disabled:opacity-40 cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                          {savedPivotViews.map((v) => (
                            <div
                              key={v.id}
                              className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setPivotRows(v.rowMode);
                                  setPivotCols(v.columnMode);
                                  setPivotMetric(v.metric);
                                  setPivotFrom(v.dateFrom);
                                  setPivotTo(v.dateTo);
                                  setPivotCats(v.selectedCategories);
                                  setPivotShowDelta(v.showDelta);
                                  setPivotViewsOpen(false);
                                }}
                                className="flex-1 text-left truncate font-medium cursor-pointer"
                              >
                                {v.name}
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete saved view ${v.name}`}
                                onClick={() => {
                                  const next = savedPivotViews.filter((x) => x.id !== v.id);
                                  setSavedPivotViews(next);
                                  void onSaveSetting?.(
                                    'pivot_saved_views_json',
                                    JSON.stringify(next),
                                  );
                                }}
                                className="text-ink-muted-light hover:text-coral cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleExportPivotCsv}
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium bg-sage-mint text-white hover:bg-pine-deep transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export CSV</span>
                    </button>
                  </div>
                </div>

                {/* Pivot Config Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl<PivotRowMode>
                    size="sm"
                    value={pivotRows}
                    onChange={setPivotRows}
                    options={[
                      { value: 'primary', label: 'Categories' },
                      { value: 'primary_secondary', label: 'Categories + Subcategories' },
                    ]}
                  />

                  <SegmentedControl<PivotColumnMode>
                    size="sm"
                    value={pivotCols}
                    onChange={setPivotCols}
                    options={[
                      { value: 'month', label: 'Months' },
                      { value: 'quarter', label: 'Quarters' },
                      { value: 'year', label: 'Years' },
                    ]}
                  />

                  <SegmentedControl<PivotMetric>
                    size="sm"
                    value={pivotMetric}
                    onChange={setPivotMetric}
                    options={[
                      { value: 'expense', label: 'Expenses' },
                      { value: 'income', label: 'Income' },
                      { value: 'net', label: 'Net' },
                    ]}
                  />

                  <div className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]">
                    <span className="text-ink-muted-light dark:text-ink-muted-dark">From</span>
                    <input
                      type="month"
                      value={pivotFrom}
                      onChange={(e) => setPivotFrom(e.target.value)}
                      className="bg-transparent text-xs tabular-nums focus:outline-none"
                    />
                    <span className="text-ink-muted-light dark:text-ink-muted-dark">To</span>
                    <input
                      type="month"
                      value={pivotTo}
                      onChange={(e) => setPivotTo(e.target.value)}
                      className="bg-transparent text-xs tabular-nums focus:outline-none"
                    />
                  </div>

                  <label className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pivotShowDelta}
                      onChange={(e) => setPivotShowDelta(e.target.checked)}
                      className="accent-sage-mint rounded"
                    />
                    <span>Show Period Δ%</span>
                  </label>
                </div>

                {/* Pivot Category Filter Chips */}
                {primaryCategories.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark mr-1">
                      Categories:
                    </span>
                    <button
                      type="button"
                      onClick={() => setPivotCats([])}
                      className={[
                        'rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                        pivotCats.length === 0
                          ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                          : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
                      ].join(' ')}
                    >
                      All
                    </button>
                    {primaryCategories.map((cat) => {
                      const active = pivotCats.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() =>
                            setPivotCats((prev) =>
                              prev.includes(cat)
                                ? prev.filter((c) => c !== cat)
                                : [...prev, cat],
                            )
                          }
                          className={[
                            'rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                            active
                              ? 'bg-sage-mint text-white'
                              : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
                          ].join(' ')}
                        >
                          {cat}
                        </button>
                      );
                    })}
                    {pivotCats.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPivotCats([])}
                        className="text-[11px] font-medium text-coral hover:underline ml-1 cursor-pointer"
                      >
                        Clear ({pivotCats.length})
                      </button>
                    )}
                  </div>
                )}

                {/* Pivot Matrix Table */}
                {pivotResult.rows.length === 0 ? (
                  <p className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    No matching transactions for the selected pivot configuration.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-black/[0.06] dark:border-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark">
                          <th className="py-2 pr-3 font-medium sticky left-0 z-10 bg-surface-light dark:bg-surface-dark border-r border-black/[0.06] dark:border-white/[0.08]">
                            Category
                          </th>
                          {pivotResult.columns.map((col) => (
                            <th
                              key={col}
                              className="py-2 px-2.5 font-medium text-right whitespace-nowrap tabular-nums"
                            >
                              {col}
                            </th>
                          ))}
                          <th className="py-2 pl-3 font-semibold text-right whitespace-nowrap">
                            Total
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                        {pivotResult.rows.map((row) => (
                          <tr key={row.rowKey}>
                            <td className="py-2 pr-3 font-medium whitespace-nowrap sticky left-0 z-10 bg-surface-light dark:bg-surface-dark border-r border-black/[0.06] dark:border-white/[0.08]">
                              <span>{row.primaryCategory}</span>
                              {row.secondaryCategory && (
                                <span className="text-ink-muted-light dark:text-ink-muted-dark">
                                  {' '}
                                  › {row.secondaryCategory}
                                </span>
                              )}
                            </td>
                            {pivotResult.columns.map((col) => {
                              const val = row.cells[col] ?? 0;
                              const delta = row.periodDeltaPct[col];
                              const intensity =
                                maxPivotCell > 0
                                  ? Math.min(0.28, (Math.abs(val) / maxPivotCell) * 0.28)
                                  : 0;
                              const canDrill = Boolean(onDrillDownToLedger && val !== 0);
                              return (
                                <td
                                  key={col}
                                  data-testid={`pivot-cell-${row.primaryCategory}-${col}`}
                                  role={canDrill ? 'button' : undefined}
                                  tabIndex={canDrill ? 0 : undefined}
                                  title={
                                    canDrill
                                      ? `View ${row.primaryCategory} transactions in ${col}`
                                      : undefined
                                  }
                                  onClick={
                                    canDrill
                                      ? () =>
                                          onDrillDownToLedger?.({
                                            category: row.primaryCategory,
                                            ...buildPivotColPeriod(col),
                                            sourceLabel: `Pivot · ${row.primaryCategory} (${col})`,
                                            returnInsightsTab: 'pivot',
                                          })
                                      : undefined
                                  }
                                  onKeyDown={
                                    canDrill
                                      ? (e) => {
                                          if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            onDrillDownToLedger?.({
                                              category: row.primaryCategory,
                                              ...buildPivotColPeriod(col),
                                              sourceLabel: `Pivot · ${row.primaryCategory} (${col})`,
                                              returnInsightsTab: 'pivot',
                                            });
                                          }
                                        }
                                      : undefined
                                  }
                                  className={[
                                    'py-2 px-2.5 text-right whitespace-nowrap tabular-nums',
                                    canDrill
                                      ? 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-sage-mint/60 transition-shadow'
                                      : '',
                                  ].join(' ')}
                                  style={
                                    !privacyMask && val !== 0
                                      ? {
                                          backgroundColor:
                                            pivotMetric === 'income' || val > 0 && pivotMetric === 'net'
                                              ? `rgba(45, 122, 89, ${intensity})`
                                              : `rgba(229, 115, 115, ${intensity})`,
                                        }
                                      : undefined
                                  }
                                >
                                  {privacyMask ? (
                                    <span>{val === 0 ? '—' : maskText(currency)}</span>
                                  ) : val === 0 ? (
                                    <span className="text-ink-muted-light/40 dark:text-ink-muted-dark/40">
                                      —
                                    </span>
                                  ) : (
                                    <TabularAmount
                                      amount={val}
                                      currency={currency}
                                      decimals={0}
                                    />
                                  )}
                                  {pivotShowDelta && delta !== null && delta !== undefined && (
                                    <span className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                                      {privacyMask
                                        ? '••%'
                                        : `${delta >= 0 ? '+' : ''}${delta.toFixed(0)}%`}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                            <td
                              data-testid={`pivot-row-total-${row.primaryCategory}`}
                              role={onDrillDownToLedger && row.total !== 0 ? 'button' : undefined}
                              tabIndex={onDrillDownToLedger && row.total !== 0 ? 0 : undefined}
                              title={
                                onDrillDownToLedger && row.total !== 0
                                  ? `View all ${row.primaryCategory} transactions`
                                  : undefined
                              }
                              onClick={
                                onDrillDownToLedger && row.total !== 0
                                  ? () =>
                                      onDrillDownToLedger({
                                        category: row.primaryCategory,
                                        dateFrom: pivotFrom || undefined,
                                        dateTo: pivotTo || undefined,
                                        sourceLabel: `Pivot · ${row.primaryCategory} (Total)`,
                                        returnInsightsTab: 'pivot',
                                      })
                                  : undefined
                              }
                              className={[
                                'py-2 pl-3 text-right font-semibold whitespace-nowrap',
                                onDrillDownToLedger && row.total !== 0
                                  ? 'cursor-pointer hover:text-sage-mint transition-colors'
                                  : '',
                              ].join(' ')}
                            >
                              {privacyMask ? (
                                <span className="tabular-nums">{maskText(currency)}</span>
                              ) : (
                                <TabularAmount
                                  amount={row.total}
                                  currency={currency}
                                  decimals={0}
                                />
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-black/[0.08] dark:border-white/[0.1] font-semibold">
                          <td className="py-2.5 pr-3 sticky left-0 z-10 bg-surface-light dark:bg-surface-dark border-r border-black/[0.06] dark:border-white/[0.08]">
                            Total
                          </td>
                          {pivotResult.columns.map((col) => {
                            const colTotal = pivotResult.columnTotals[col] ?? 0;
                            const canDrillCol = Boolean(onDrillDownToLedger && colTotal !== 0);
                            return (
                              <td
                                key={col}
                                data-testid={`pivot-col-total-${col}`}
                                role={canDrillCol ? 'button' : undefined}
                                tabIndex={canDrillCol ? 0 : undefined}
                                title={
                                  canDrillCol
                                    ? `View all transactions in ${col}`
                                    : undefined
                                }
                                onClick={
                                  canDrillCol
                                    ? () =>
                                        onDrillDownToLedger?.({
                                          category: null,
                                          ...buildPivotColPeriod(col),
                                          sourceLabel: `Pivot · All categories (${col})`,
                                          returnInsightsTab: 'pivot',
                                        })
                                    : undefined
                                }
                                className={[
                                  'py-2.5 px-2.5 text-right whitespace-nowrap',
                                  canDrillCol
                                    ? 'cursor-pointer hover:text-sage-mint transition-colors'
                                    : '',
                                ].join(' ')}
                              >
                                {privacyMask ? (
                                  <span className="tabular-nums">{maskText(currency)}</span>
                                ) : (
                                  <TabularAmount
                                    amount={colTotal}
                                    currency={currency}
                                    decimals={0}
                                  />
                                )}
                              </td>
                            );
                          })}
                          <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                            {privacyMask ? (
                              <span className="tabular-nums">{maskText(currency)}</span>
                            ) : (
                              <TabularAmount
                                amount={pivotResult.grandTotal}
                                currency={currency}
                                decimals={0}
                              />
                            )}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
