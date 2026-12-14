import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownUp,
  Bookmark,
  Download,
  Flame,
  Landmark,
  Layers,
  PieChart,
  PiggyBank,
  Rocket,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  addMonthsToYearMonth,
  buildNetWorthTimeline,
  computeCompoundProjection,
  computeExpensesBreakdown,
  computeFireMetrics,
  computeRunwayAndProjection,
  filterEffectiveTimeline,
  formatYearMonthLabel,
  getCurrentYearMonth,
  parseAnalyticsSettings,
} from '../domain/analytics';
import {
  computeNetWorthDrivers,
  type DriversGranularity,
  type NetWorthDriversResult,
} from '../domain/drivers';
import { normalizeLedger } from '../domain/ledger';
import {
  buildPivotTable,
  type PivotColumnMode,
  type PivotMetric,
  type PivotRowMode,
} from '../domain/pivot';
import { computePortfolioBreakdown } from '../domain/portfolio';
import { computeWealthSnapshot } from '../domain/wealth';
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
import { NetWorthDriversChart } from '../components/charts/NetWorthDriversChart';
import {
  StackedNetWorthChart,
  type StackedWealthPoint,
} from '../components/charts/StackedNetWorthChart';
import { InvestmentProjectionChart } from '../components/charts/InvestmentProjectionChart';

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
}

type AnalyticsViewId =
  | 'drivers'
  | 'trends'
  | 'cashflow'
  | 'net_worth'
  | 'pivot'
  | 'contributions'
  | 'projection'
  | 'fire';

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
  { id: 'drivers', label: 'Net Worth Drivers', shortLabel: 'Drivers', icon: TrendingUp },
  { id: 'trends', label: 'Trends Comparison', shortLabel: 'Trends', icon: Activity },
  { id: 'cashflow', label: 'Cash & Money Flow', shortLabel: 'Cash Flow', icon: ArrowDownUp },
  { id: 'net_worth', label: 'Net Worth History', shortLabel: 'Net Worth', icon: Layers },
  { id: 'pivot', label: 'Pivot Table', shortLabel: 'Pivot', icon: PieChart },
  { id: 'contributions', label: 'Contributions', shortLabel: 'Contributions', icon: PiggyBank },
  { id: 'projection', label: 'Investment Projection', shortLabel: 'Projection', icon: Rocket },
  { id: 'fire', label: 'FIRE & Runway', shortLabel: 'FIRE & Runway', icon: Flame },
];

const GROUP_COLORS = [
  '#2D7A59',
  '#6089A8',
  '#3B966E',
  '#E6A23C',
  '#52AD84',
  '#E57373',
  '#5E8B7E',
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
}) => {
  const resolvedHoldingSnapshots = holdingSnapshots ?? etfSnapshots;
  const parsedSettings = useMemo(
    () => parseAnalyticsSettings(settings),
    [settings],
  );
  const currency = parsedSettings.currencySymbol;

  const [activeView, setActiveView] = useState<AnalyticsViewId>('drivers');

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

  const portfolio = useMemo(
    () =>
      computePortfolioBreakdown({
        accounts,
        holdings,
        accountSnapshots: cappedAccountSnapshots,
        holdingSnapshots: cappedHoldingSnapshots,
        activeAtYearMonth: currentYm,
      }),
    [accounts, holdings, cappedAccountSnapshots, cappedHoldingSnapshots, currentYm],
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
  // View 1: Net Worth Drivers state
  // --------------------------------------------------------------------------
  const [driversRange, setDriversRange] = useState<'6M' | '1Y' | '2Y' | 'ALL'>('1Y');
  const [driversGranularity, setDriversGranularity] =
    useState<DriversGranularity>('monthly');
  const [driversPortfolio, setDriversPortfolio] = useState<string>('ALL');

  const driversFromYm = useMemo(() => {
    if (driversRange === 'ALL' || availableMonths.length === 0) return undefined;
    const count = driversRange === '6M' ? 6 : driversRange === '1Y' ? 12 : 24;
    const idx = Math.max(0, availableMonths.length - count);
    return availableMonths[idx];
  }, [driversRange, availableMonths]);

  const drivers: NetWorthDriversResult = useMemo(() => {
    if (activeView !== 'drivers') {
      return {
        granularity: driversGranularity,
        portfolioGroupFilter: driversPortfolio === 'ALL' ? null : driversPortfolio,
        portfolioGroups: [],
        periods: [],
        totalSaved: 0,
        totalGrown: 0,
        totalNetWorthChange: 0,
        totalContributions: 0,
        investmentShareShift: {
          startPeriod: null,
          endPeriod: null,
          startInvestedPct: 0,
          currentInvestedPct: 0,
          shiftPct: 0,
        },
        contributionsByHolding: [],
        contributionsByPortfolioGroup: [],
      };
    }
    return computeNetWorthDrivers({
      monthlySnapshots,
      accounts,
      holdings,
      accountSnapshots: cappedAccountSnapshots,
      holdingSnapshots: cappedHoldingSnapshots,
      holdingTrades,
      portfolioGroup: driversPortfolio === 'ALL' ? undefined : driversPortfolio,
      granularity: driversGranularity,
      fromYearMonth: driversFromYm,
      toYearMonth: currentYm,
    });
  }, [
    activeView,
    monthlySnapshots,
    accounts,
    holdings,
    cappedAccountSnapshots,
    cappedHoldingSnapshots,
    holdingTrades,
    driversPortfolio,
    driversGranularity,
    currentYm,
    driversFromYm,
  ]);

  // --------------------------------------------------------------------------
  // View 2: Trends Comparison state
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

  const activeFlowYm = useMemo(() => {
    if (flowPeriod !== 'LATEST') return flowPeriod;
    if (timeline.length > 0) return timeline[timeline.length - 1].yearMonth;
    return availableMonths[availableMonths.length - 1] ?? 'ALL';
  }, [flowPeriod, timeline, availableMonths]);

  const cashFlowBreakdown = useMemo(() => {
    if (activeView !== 'cashflow') {
      return {
        yearMonth: activeFlowYm,
        income: 0,
        expenses: 0,
        netSavings: 0,
        savingsRatePct: 0,
        categories: [],
      };
    }
    const expensesRes = computeExpensesBreakdown(activeTxs, activeFlowYm);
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
        categories: expensesRes.categories,
      };
    }
    const point = timeline.find((p) => p.yearMonth === activeFlowYm);
    const income = point ? point.income : 0;
    const expenses = point ? point.expenses : expensesRes.totalExpenses;
    const netSavings = income - expenses;
    const savingsRatePct = income > 0 ? (netSavings / income) * 100 : 0;
    return {
      yearMonth: activeFlowYm,
      income,
      expenses,
      netSavings,
      savingsRatePct,
      categories: expensesRes.categories,
    };
  }, [activeView, timeline, activeTxs, activeFlowYm, ledger.leafEntries]);

  // --------------------------------------------------------------------------
  // View 4: Net Worth History (Stacked wealth series)
  // --------------------------------------------------------------------------
  const stackedWealthSeries: StackedWealthPoint[] = useMemo(() => {
    if (activeView !== 'net_worth') return [];
    const currentYm = getCurrentYearMonth();
    const sortedSnapshots = monthlySnapshots
      .filter((m) => m.deleted_at_ms === null && m.year_month <= currentYm)
      .slice()
      .sort((a, b) => a.year_month.localeCompare(b.year_month));

    return sortedSnapshots.map((ms) => {
      const w = computeWealthSnapshot({
        accounts,
        holdings,
        accountSnapshots,
        holdingSnapshots: resolvedHoldingSnapshots,
        yearMonth: ms.year_month,
      });
      return {
        yearMonth: ms.year_month,
        cash: w.totalLiquidity,
        portfolios: w.totalHoldings,
        realEstateAndVehicles: w.realEstate + w.vehicles + w.pension,
        ventures: w.ventures,
        liabilities: w.totalLiabilities,
        netWorth: w.totalNetWorth,
      };
    });
  }, [
    activeView,
    monthlySnapshots,
    accounts,
    holdings,
    accountSnapshots,
    resolvedHoldingSnapshots,
  ]);

  // --------------------------------------------------------------------------
  // View 5: Pivot Table state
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

  // --------------------------------------------------------------------------
  // View 6: Contributions
  // --------------------------------------------------------------------------
  const allPeriodDrivers: NetWorthDriversResult = useMemo(() => {
    if (activeView !== 'drivers' && activeView !== 'contributions') {
      return {
        granularity: 'monthly',
        portfolioGroupFilter: null,
        portfolioGroups: [],
        periods: [],
        totalSaved: 0,
        totalGrown: 0,
        totalNetWorthChange: 0,
        totalContributions: 0,
        investmentShareShift: {
          startPeriod: null,
          endPeriod: null,
          startInvestedPct: 0,
          currentInvestedPct: 0,
          shiftPct: 0,
        },
        contributionsByHolding: [],
        contributionsByPortfolioGroup: [],
      };
    }
    return computeNetWorthDrivers({
      monthlySnapshots,
      accounts,
      holdings,
      accountSnapshots: cappedAccountSnapshots,
      holdingSnapshots: cappedHoldingSnapshots,
      holdingTrades,
      granularity: 'monthly',
      toYearMonth: currentYm,
    });
  }, [
    activeView,
    monthlySnapshots,
    accounts,
    holdings,
    cappedAccountSnapshots,
    cappedHoldingSnapshots,
    holdingTrades,
    currentYm,
  ]);

  const cashAccumulatedDelta = useMemo(() => {
    if (timeline.length < 2) return 0;
    return (
      timeline[timeline.length - 1].totalLiquidity - timeline[0].totalLiquidity
    );
  }, [timeline]);

  // --------------------------------------------------------------------------
  // View 7 & 8: Investment Projection & FIRE / Runway
  // --------------------------------------------------------------------------
  const latestNw =
    timeline.length > 0
      ? timeline[timeline.length - 1].totalNetWorth
      : portfolio.totalNetWorth;

  const [simMonthlyTarget, setSimMonthlyTarget] = useState<string>(
    String(parsedSettings.fireMonthlyTarget),
  );
  const [simWrPct, setSimWrPct] = useState<string>(
    String((parsedSettings.fireDesiredWr * 100).toFixed(2).replace(/\.?0+$/, '')),
  );
  useEffect(() => {
    setSimMonthlyTarget(String(parsedSettings.fireMonthlyTarget));
  }, [parsedSettings.fireMonthlyTarget]);
  useEffect(() => {
    setSimWrPct(
      String((parsedSettings.fireDesiredWr * 100).toFixed(2).replace(/\.?0+$/, '')),
    );
  }, [parsedSettings.fireDesiredWr]);

  const [projReturnPct, setProjReturnPct] = useState<number>(5);
  const [projMaxYears, setProjMaxYears] = useState<'5' | '10' | '20' | '30'>('30');
  const [projMonthlySavingsOverride, setProjMonthlySavingsOverride] =
    useState<string>('');
  const [savingFire, setSavingFire] = useState(false);
  const [fireSavedMsg, setFireSavedMsg] = useState<string | null>(null);
  const [fireError, setFireError] = useState<string | null>(null);

  const fireMetrics = useMemo(() => {
    const monthlyTarget =
      Number.parseFloat(simMonthlyTarget) || parsedSettings.fireMonthlyTarget;
    const wrDecimal =
      (Number.parseFloat(simWrPct) || parsedSettings.fireDesiredWr * 100) / 100;
    return computeFireMetrics({
      currentNw: latestNw,
      monthlyTarget: Math.max(1, monthlyTarget),
      desiredWr: Math.max(0.001, wrDecimal),
      timeline,
      annualRealReturn: projReturnPct / 100,
    });
  }, [
    latestNw,
    simMonthlyTarget,
    simWrPct,
    parsedSettings.fireMonthlyTarget,
    parsedSettings.fireDesiredWr,
    timeline,
    projReturnPct,
  ]);

  const effectiveProjSavings = useMemo(() => {
    const parsed = Number.parseFloat(projMonthlySavingsOverride);
    if (projMonthlySavingsOverride.trim() !== '' && Number.isFinite(parsed)) {
      return parsed;
    }
    return fireMetrics.avgMonthlySavings;
  }, [projMonthlySavingsOverride, fireMetrics.avgMonthlySavings]);

  const compoundHorizons = useMemo(() => {
    if (activeView !== 'projection' && activeView !== 'fire') return [];
    const maxY = Number(projMaxYears);
    const allHorizons = [5, 10, 20, 30].filter((y) => y <= maxY);
    return computeCompoundProjection({
      currentNw: latestNw,
      avgMonthlySavings: effectiveProjSavings,
      annualRealReturn: projReturnPct / 100,
      horizons: allHorizons,
    });
  }, [activeView, latestNw, effectiveProjSavings, projReturnPct, projMaxYears]);

  const runway = useMemo(
    () =>
      computeRunwayAndProjection(timeline, {
        burnWindowMonths: parsedSettings.runwayBurnWindowMonths,
      }),
    [timeline, parsedSettings.runwayBurnWindowMonths],
  );

  const handleSaveFireDefaults = async () => {
    if (!onSaveSetting) return;
    setSavingFire(true);
    setFireSavedMsg(null);
    setFireError(null);
    try {
      const targetNum = Math.max(1, Number.parseFloat(simMonthlyTarget) || 1400);
      const wrDec = Math.max(0.001, (Number.parseFloat(simWrPct) || 3) / 100);
      await onSaveSetting('fire_monthly_target_allowance', String(targetNum));
      await onSaveSetting('fire_desired_wr', String(wrDec));
      setFireSavedMsg('Saved as default FIRE settings.');
    } catch (err) {
      setFireError(
        err instanceof Error ? err.message : 'Failed to save FIRE default settings.',
      );
    } finally {
      setSavingFire(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="insights-screen">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Analytics</h1>
        <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
          Net worth drivers, cashflow trends, pivot explorer, contributions &amp; FIRE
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
          {/* =============================================================== */}
          {/* VIEW 1: Net Worth Drivers (Saved vs. Grown)                     */}
          {/* =============================================================== */}
          {activeView === 'drivers' && (
            <div className="space-y-4" data-testid="insights-view-drivers">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold tracking-tight">
                    Net Worth Drivers (Saved vs. Grown)
                  </h2>
                  <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Decomposes wealth change into cash saved vs. market &amp; asset growth
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl<'6M' | '1Y' | '2Y' | 'ALL'>
                    size="sm"
                    value={driversRange}
                    onChange={setDriversRange}
                    options={[
                      { value: '6M', label: '6M' },
                      { value: '1Y', label: '1Y' },
                      { value: '2Y', label: '2Y' },
                      { value: 'ALL', label: 'All' },
                    ]}
                  />

                  <SegmentedControl<DriversGranularity>
                    size="sm"
                    value={driversGranularity}
                    onChange={setDriversGranularity}
                    options={[
                      { value: 'monthly', label: 'Monthly' },
                      { value: 'quarterly', label: 'Quarterly' },
                      { value: 'yearly', label: 'Yearly' },
                    ]}
                  />

                  <select
                    aria-label="Filter by portfolio group"
                    value={driversPortfolio}
                    onChange={(e) => setDriversPortfolio(e.target.value)}
                    className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.06] cursor-pointer"
                  >
                    <option value="ALL">All Portfolios</option>
                    {allPeriodDrivers.portfolioGroups.map((pg) => (
                      <option key={pg} value={pg}>
                        {pg}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* KPI Row + Allocation Callout (flat on canvas) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Total Saved
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold text-sage-mint dark:text-pine-text mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={drivers.totalSaved}
                      currency={currency}
                      showSign
                      decimals={0}
                      className="block text-base font-semibold text-sage-mint dark:text-pine-text mt-0.5"
                    />
                  )}
                </Card>

                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Total Grown
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold text-lavender mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={drivers.totalGrown}
                      currency={currency}
                      showSign
                      decimals={0}
                      className="block text-base font-semibold text-lavender mt-0.5"
                    />
                  )}
                </Card>

                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Net Worth Change
                  </span>
                  {privacyMask ? (
                    <span className="block text-base font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={drivers.totalNetWorthChange}
                      currency={currency}
                      showSign
                      colorize
                      decimals={0}
                      className="block text-base font-semibold mt-0.5"
                    />
                  )}
                </Card>

                <Card padding="sm" tone="mint" className="rounded-2xl">
                  <span className="text-[11px] text-sage-mint dark:text-pine-text font-medium">
                    Invested Allocation Shift
                  </span>
                  <p className="text-sm font-semibold tabular-nums mt-0.5">
                    {drivers.investmentShareShift.startInvestedPct.toFixed(0)}% →{' '}
                    {drivers.investmentShareShift.currentInvestedPct.toFixed(0)}%
                  </p>
                  <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                    {drivers.investmentShareShift.shiftPct >= 0 ? '+' : ''}
                    {drivers.investmentShareShift.shiftPct.toFixed(1)} pp
                  </p>
                </Card>
              </div>

              <Card padding="md">
                <NetWorthDriversChart
                  drivers={drivers}
                  currency={currency}
                  privacyMask={privacyMask}
                />
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* VIEW 2: Trends Comparison                                       */}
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
                <select
                  aria-label="Select month for money flow"
                  value={flowPeriod}
                  onChange={(e) => setFlowPeriod(e.target.value)}
                  className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.06] cursor-pointer"
                >
                  <option value="LATEST">Latest Month</option>
                  <option value="ALL">All Time</option>
                  {availableMonths
                    .slice()
                    .reverse()
                    .map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                </select>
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
                <CategoryDonutChart
                  categories={cashFlowBreakdown.categories}
                  totalExpenses={cashFlowBreakdown.expenses}
                  currency={currency}
                  privacyMask={privacyMask}
                />
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* VIEW 4: Net Worth History                                       */}
          {/* =============================================================== */}
          {activeView === 'net_worth' && (
            <div className="space-y-4" data-testid="insights-view-net-worth">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Card padding="md">
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Net Worth
                  </span>
                  {privacyMask ? (
                    <span className="block text-xl font-semibold mt-1 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={portfolio.totalNetWorth}
                      currency={currency}
                      decimals={0}
                      className="block text-xl font-semibold mt-1"
                    />
                  )}
                </Card>
                <Card padding="md">
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Portfolios
                  </span>
                  {privacyMask ? (
                    <span className="block text-xl font-semibold text-sage-mint mt-1 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={portfolio.totalEtfs}
                      currency={currency}
                      decimals={0}
                      className="block text-xl font-semibold text-sage-mint mt-1"
                    />
                  )}
                </Card>
                <Card padding="md">
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Cash &amp; Savings
                  </span>
                  {privacyMask ? (
                    <span className="block text-xl font-semibold text-lavender mt-1 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={portfolio.totalCash}
                      currency={currency}
                      decimals={0}
                      className="block text-xl font-semibold text-lavender mt-1"
                    />
                  )}
                </Card>
                <Card padding="md">
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Liabilities
                  </span>
                  {privacyMask ? (
                    <span className="block text-xl font-semibold text-coral mt-1 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={-portfolio.totalLiabilities}
                      currency={currency}
                      decimals={0}
                      className="block text-xl font-semibold text-coral mt-1"
                    />
                  )}
                </Card>
              </div>

              <Card padding="md" className="space-y-3">
                <div className="flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-sage-mint" />
                  <h2 className="text-base font-semibold tracking-tight">
                    Net Worth History by Asset Class
                  </h2>
                </div>
                <StackedNetWorthChart
                  timeline={timeline}
                  wealthSeries={stackedWealthSeries}
                  currency={currency}
                  privacyMask={privacyMask}
                />
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* VIEW 5: Configurable Pivot Table                                */}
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
                          <th className="py-2 pr-3 font-medium sticky left-0 bg-surface-light dark:bg-surface-dark">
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
                            <td className="py-2 pr-3 font-medium whitespace-nowrap sticky left-0 bg-surface-light dark:bg-surface-dark">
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
                              return (
                                <td
                                  key={col}
                                  className="py-2 px-2.5 text-right whitespace-nowrap tabular-nums"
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
                                    <span className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                                      {delta >= 0 ? '+' : ''}
                                      {delta.toFixed(0)}%
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="py-2 pl-3 text-right font-semibold whitespace-nowrap">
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
                          <td className="py-2.5 pr-3 sticky left-0 bg-surface-light dark:bg-surface-dark">
                            Total
                          </td>
                          {pivotResult.columns.map((col) => (
                            <td key={col} className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              {privacyMask ? (
                                <span className="tabular-nums">{maskText(currency)}</span>
                              ) : (
                                <TabularAmount
                                  amount={pivotResult.columnTotals[col] ?? 0}
                                  currency={currency}
                                  decimals={0}
                                />
                              )}
                            </td>
                          ))}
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

          {/* =============================================================== */}
          {/* VIEW 6: Contributions                                           */}
          {/* =============================================================== */}
          {activeView === 'contributions' && (
            <div className="space-y-4" data-testid="insights-view-contributions">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Card padding="md">
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Cumulative Capital Added to Portfolios
                  </span>
                  {privacyMask ? (
                    <span className="block text-xl font-semibold text-sage-mint mt-1 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={allPeriodDrivers.totalContributions}
                      currency={currency}
                      showSign
                      decimals={0}
                      className="block text-xl font-semibold text-sage-mint mt-1"
                    />
                  )}
                </Card>

                <Card padding="md">
                  <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                    Net Cash &amp; Liquidity Accumulated
                  </span>
                  {privacyMask ? (
                    <span className="block text-xl font-semibold text-lavender mt-1 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={cashAccumulatedDelta}
                      currency={currency}
                      showSign
                      decimals={0}
                      className="block text-xl font-semibold text-lavender mt-1"
                    />
                  )}
                </Card>
              </div>

              <Card padding="md" className="space-y-3">
                <h2 className="text-base font-semibold tracking-tight">
                  Contributions by Portfolio Group
                </h2>
                {allPeriodDrivers.contributionsByPortfolioGroup.length === 0 ? (
                  <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark py-4">
                    No holdings found. Add holdings and monthly snapshots to track contributions.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {allPeriodDrivers.contributionsByPortfolioGroup.map((pg, idx) => (
                      <div
                        key={pg.portfolioGroup}
                        className="flex items-center justify-between gap-3 rounded-xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{
                              backgroundColor: GROUP_COLORS[idx % GROUP_COLORS.length],
                            }}
                          />
                          <span className="font-medium">{pg.portfolioGroup}</span>
                        </div>
                        {privacyMask ? (
                          <span className="tabular-nums font-semibold">
                            {maskText(currency)}
                          </span>
                        ) : (
                          <TabularAmount
                            amount={pg.totalContributions}
                            currency={currency}
                            showSign
                            colorize
                            decimals={0}
                            className="font-semibold"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card padding="md" className="space-y-3">
                <h3 className="text-base font-semibold tracking-tight">
                  Per-Month Contributions Log
                </h3>
                {allPeriodDrivers.periods.length === 0 ? (
                  <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark py-4">
                    At least two monthly snapshots are required to compute net share contributions.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-black/[0.06] dark:border-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark">
                          <th className="py-2 pr-3 font-medium">Month</th>
                          {allPeriodDrivers.portfolioGroups.map((pg) => (
                            <th key={pg} className="py-2 px-3 font-medium text-right">
                              {pg}
                            </th>
                          ))}
                          <th className="py-2 pl-3 font-semibold text-right">Total Added</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                        {allPeriodDrivers.periods
                          .slice()
                          .reverse()
                          .map((p) => (
                            <tr key={p.period}>
                              <td className="py-2 pr-3 font-medium tabular-nums">
                                {p.period}
                              </td>
                              {allPeriodDrivers.portfolioGroups.map((pg) => (
                                <td key={pg} className="py-2 px-3 text-right">
                                  {privacyMask ? (
                                    <span className="tabular-nums">{maskText(currency)}</span>
                                  ) : (
                                    <TabularAmount
                                      amount={p.contributionsByPortfolioGroup[pg] ?? 0}
                                      currency={currency}
                                      decimals={0}
                                    />
                                  )}
                                </td>
                              ))}
                              <td className="py-2 pl-3 text-right font-semibold">
                                {privacyMask ? (
                                  <span className="tabular-nums">{maskText(currency)}</span>
                                ) : (
                                  <TabularAmount
                                    amount={p.totalContributions}
                                    currency={currency}
                                    showSign
                                    colorize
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
          {/* VIEW 7: Investment Projection                                   */}
          {/* =============================================================== */}
          {activeView === 'projection' && (
            <div className="space-y-4" data-testid="insights-view-projection">
              <Card padding="md" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold tracking-tight">
                      Investment Projection
                    </h2>
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                      Compound wealth trajectory seeded with your trailing average monthly savings
                    </p>
                  </div>
                  <SegmentedControl<'5' | '10' | '20' | '30'>
                    size="sm"
                    value={projMaxYears}
                    onChange={setProjMaxYears}
                    options={[
                      { value: '5', label: '5Y' },
                      { value: '10', label: '10Y' },
                      { value: '20', label: '20Y' },
                      { value: '30', label: '30Y' },
                    ]}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3.5">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ink-muted-light dark:text-ink-muted-dark">
                        Expected Annual Real Return
                      </span>
                      <span className="font-semibold tabular-nums text-sage-mint">
                        {projReturnPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12}
                      step={0.5}
                      value={projReturnPct}
                      onChange={(e) => setProjReturnPct(Number(e.target.value))}
                      className="w-full accent-sage-mint cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs text-ink-muted-light dark:text-ink-muted-dark block tabular-nums">
                      Monthly Savings ({currency}/mo · trailing avg{' '}
                      {privacyMask
                        ? maskText(currency)
                        : `${currency}${Math.round(fireMetrics.avgMonthlySavings)}`}
                      )
                    </label>
                    <input
                      type="number"
                      step="50"
                      value={projMonthlySavingsOverride}
                      onChange={(e) => setProjMonthlySavingsOverride(e.target.value)}
                      placeholder={
                        privacyMask
                          ? maskText(currency)
                          : String(Math.round(fireMetrics.avgMonthlySavings))
                      }
                      className="w-full rounded-xl px-3 py-1.5 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1]"
                    />
                  </div>
                </div>

                <InvestmentProjectionChart
                  currentNw={latestNw}
                  horizons={compoundHorizons}
                  currency={currency}
                  privacyMask={privacyMask}
                />
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* VIEW 8: FIRE & Runway                                           */}
          {/* =============================================================== */}
          {activeView === 'fire' && (
            <div className="space-y-4" data-testid="insights-view-fire">
              {/* Multi-Tier FIRE Cards */}
              <Card padding="md" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Flame className="w-4 h-4 text-amber-pastel" />
                    <h2 className="text-base font-semibold tracking-tight">
                      Multi-Tier FIRE Simulator
                    </h2>
                  </div>

                  <PillBadge
                    variant={
                      fireMetrics.onPaceVs12mAgo.status === 'ahead'
                        ? 'mint'
                        : fireMetrics.onPaceVs12mAgo.status === 'behind'
                          ? 'coral'
                          : 'neutral'
                    }
                  >
                    {fireMetrics.onPaceVs12mAgo.status === 'ahead'
                      ? 'Ahead of pace vs 12M ago'
                      : fireMetrics.onPaceVs12mAgo.status === 'on_pace'
                        ? 'On pace vs 12M ago'
                        : fireMetrics.onPaceVs12mAgo.status === 'behind'
                          ? 'Behind pace vs 12M ago'
                          : 'Need 12M history for pace'}
                  </PillBadge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="insights-fire-monthly-target"
                      className="text-xs text-ink-muted-light dark:text-ink-muted-dark block mb-1"
                    >
                      Monthly Target Allowance ({currency})
                    </label>
                    <input
                      id="insights-fire-monthly-target"
                      type="number"
                      min="100"
                      step="50"
                      value={simMonthlyTarget}
                      onChange={(e) => setSimMonthlyTarget(e.target.value)}
                      className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="insights-fire-wr-pct"
                      className="text-xs text-ink-muted-light dark:text-ink-muted-dark block mb-1"
                    >
                      Safe Withdrawal Rate (%)
                    </label>
                    <input
                      id="insights-fire-wr-pct"
                      type="number"
                      min="0.5"
                      max="10"
                      step="0.25"
                      value={simWrPct}
                      onChange={(e) => setSimWrPct(e.target.value)}
                      className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                    />
                  </div>
                  <div className="flex items-end">
                    {onSaveSetting && (
                      <button
                        type="button"
                        disabled={savingFire}
                        onClick={handleSaveFireDefaults}
                        className="w-full rounded-xl px-3 py-2 text-xs font-semibold bg-sage-mint text-white hover:bg-pine-deep transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {savingFire ? 'Saving…' : 'Save FIRE Defaults'}
                      </button>
                    )}
                  </div>
                </div>
                {fireError && (
                  <p className="text-xs text-coral font-medium">{fireError}</p>
                )}
                {fireSavedMsg && (
                  <p className="text-xs text-sage-mint dark:text-pine-text">{fireSavedMsg}</p>
                )}
              </Card>

              {/* 4 Tiers Grid (flat on canvas) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  fireMetrics.tiers.lean,
                  fireMetrics.tiers.regular,
                  fireMetrics.tiers.fat,
                ].map((tier) => (
                  <Card
                    key={tier.tier}
                    padding="sm"
                    className="rounded-2xl space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">{tier.label}</span>
                      <span className="text-[11px] font-semibold text-sage-mint dark:text-pine-text tabular-nums">
                        {tier.progressPct.toFixed(1)}%
                      </span>
                    </div>
                    {privacyMask ? (
                      <span className="block text-sm font-semibold tabular-nums">
                        {maskText(currency)}
                      </span>
                    ) : (
                      <TabularAmount
                        amount={tier.fuNumber}
                        currency={currency}
                        decimals={0}
                        className="block text-sm font-semibold"
                      />
                    )}
                    <div className="h-1.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-sage-mint"
                        style={{ width: `${Math.min(100, Math.max(0, tier.progressPct))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                      {tier.fireDate
                        ? `Est. ${formatYearMonthLabel(tier.fireDate)}`
                        : 'Add growth history'}
                    </p>
                  </Card>
                ))}

                {/* Coast FIRE */}
                <Card padding="sm" className="rounded-2xl space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">
                      {fireMetrics.tiers.coast.label}
                    </span>
                    <span className="text-[11px] font-semibold text-lavender tabular-nums">
                      {fireMetrics.tiers.coast.progressPct.toFixed(1)}%
                    </span>
                  </div>
                  {privacyMask ? (
                    <span className="block text-sm font-semibold tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={fireMetrics.tiers.coast.coastNumber}
                      currency={currency}
                      decimals={0}
                      className="block text-sm font-semibold"
                    />
                  )}
                  <div className="h-1.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-lavender"
                      style={{
                        width: `${Math.min(100, Math.max(0, fireMetrics.tiers.coast.progressPct))}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    {fireMetrics.tiers.coast.isCoastReached
                      ? 'Coast FIRE reached!'
                      : `${fireMetrics.tiers.coast.yearsToRetirement}y horizon`}
                  </p>
                </Card>
              </div>

              {/* Safe Withdrawal Allowance (flat on canvas) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Safe Yearly Allowance
                  </span>
                  {privacyMask ? (
                    <span className="block text-sm font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={fireMetrics.yearlySafeAllowance}
                      currency={currency}
                      decimals={0}
                      className="block text-sm font-semibold mt-0.5"
                    />
                  )}
                </Card>
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Safe Monthly Allowance
                  </span>
                  {privacyMask ? (
                    <span className="block text-sm font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={fireMetrics.monthlySafeAllowance}
                      currency={currency}
                      decimals={0}
                      className="block text-sm font-semibold mt-0.5"
                    />
                  )}
                </Card>
                <Card padding="sm" className="rounded-2xl">
                  <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                    Safe Daily Allowance
                  </span>
                  {privacyMask ? (
                    <span className="block text-sm font-semibold mt-0.5 tabular-nums">
                      {maskText(currency)}
                    </span>
                  ) : (
                    <TabularAmount
                      amount={fireMetrics.dailySafeAllowance}
                      currency={currency}
                      decimals={2}
                      className="block text-sm font-semibold mt-0.5"
                    />
                  )}
                </Card>
              </div>

              {/* Milestone Table */}
              <Card padding="md">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-black/[0.06] dark:border-white/[0.06] text-ink-muted-light dark:text-ink-muted-dark">
                        <th className="py-2 pr-3 font-medium">Milestone</th>
                        <th className="py-2 px-3 font-medium text-right">Target</th>
                        <th className="py-2 px-3 font-medium text-right">Remaining</th>
                        <th className="py-2 pl-3 font-medium text-right">Projected Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.04]">
                      {fireMetrics.milestones.map((m) => (
                        <tr key={m.thresholdPct}>
                          <td className="py-2 pr-3 font-medium tabular-nums">
                            {m.thresholdPct}% FIRE
                          </td>
                          <td className="py-2 px-3 text-right">
                            {privacyMask ? (
                              <span className="tabular-nums">{maskText(currency)}</span>
                            ) : (
                              <TabularAmount
                                amount={m.targetAmount}
                                currency={currency}
                                decimals={0}
                              />
                            )}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {m.isReached ? (
                              <PillBadge size="sm" variant="mint">
                                Reached
                              </PillBadge>
                            ) : privacyMask ? (
                              <span className="tabular-nums">{maskText(currency)}</span>
                            ) : (
                              <TabularAmount
                                amount={m.remainingAmount}
                                currency={currency}
                                decimals={0}
                              />
                            )}
                          </td>
                          <td className="py-2 pl-3 text-right tabular-nums text-ink-muted-light dark:text-ink-muted-dark">
                            {m.isReached ? 'Achieved' : m.projectedLabel ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              {/* 18M Burn Rate & Runway (flat on canvas) */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-coral" />
                  <h3 className="text-base font-semibold tracking-tight">
                    18M Burn-Rate &amp; Runway Projection
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Card padding="sm" className="rounded-2xl">
                    <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                      Avg Monthly Burn ({runway.burnWindowUsed}M)
                    </span>
                    {privacyMask ? (
                      <span className="block text-base font-semibold text-coral mt-0.5 tabular-nums">
                        {maskText(currency)}
                      </span>
                    ) : (
                      <TabularAmount
                        amount={runway.avgBurn18m}
                        currency={currency}
                        decimals={0}
                        className="block text-base font-semibold text-coral mt-0.5"
                      />
                    )}
                  </Card>

                  <Card padding="sm" className="rounded-2xl">
                    <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                      Estimated Runway
                    </span>
                    <p className="text-base font-semibold tabular-nums mt-0.5">
                      {runway.runwayMonths === null
                        ? '∞'
                        : `${runway.runwayMonths.toFixed(1)} months`}
                    </p>
                  </Card>

                  <Card padding="sm" className="rounded-2xl">
                    <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                      12M No-Income NW
                    </span>
                    {privacyMask ? (
                      <span className="block text-base font-semibold mt-0.5 tabular-nums">
                        {maskText(currency)}
                      </span>
                    ) : (
                      <TabularAmount
                        amount={
                          runway.projection12m.length > 0
                            ? runway.projection12m[runway.projection12m.length - 1]
                                .projectedNetWorth
                            : runway.currentNetWorth
                        }
                        currency={currency}
                        decimals={0}
                        className="block text-base font-semibold mt-0.5"
                      />
                    )}
                  </Card>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
