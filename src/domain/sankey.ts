/**
 * Pure TypeScript Money Flow Sankey engine & geometry solver (`src/domain/sankey.ts`).
 *
 * Models a clean 3-column personal finance flow:
 * - Surplus / Balanced (`income >= expenses`):
 *     Col 0: Total Income
 *     Col 1: Expenses (top) + Savings (bottom)
 *     Col 2: Expense Categories (top, sorted largest-to-smallest, expandable `Other (N)` tail)
 *            + Savings destinations when ETF investments exist: `Invested (ETFs)` & `Kept in cash`
 * - Deficit (`expenses > income`):
 *     Col 0: Income (if > 0) + From savings (`expenses - income`)
 *     Col 1: Expenses
 *     Col 2: Expense Categories
 *
 * Zero external dependencies; computes deterministic SVG coordinates for both Desktop
 * and 1:1 Compact Mobile widths with collision-free vertical label spacing.
 */

import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
} from '../types/models';
import type { PrimaryCategoryBreakdown } from './analytics';
import { computeNetWorthDrivers } from './drivers';

export type SankeyFlowMode = 'surplus' | 'balanced' | 'deficit' | 'empty';

export type SankeyNodeKind =
  | 'income'
  | 'from_savings'
  | 'expenses'
  | 'savings'
  | 'category'
  | 'other_category'
  | 'invested'
  | 'kept_cash';

export interface SankeyNode {
  id: string;
  label: string;
  column: 0 | 1 | 2;
  kind: SankeyNodeKind;
  amount: number;
  color: string;
  shareOfTotalPct: number; // 0..100 relative to total flow
  shareOfExpensesPct: number | null; // 0..100 for category nodes
  isOtherGroup?: boolean;
  otherCount?: number;
}

export interface SankeyLink {
  id: string;
  sourceId: string;
  targetId: string;
  amount: number;
  color: string;
}

export interface MoneyFlowSankeyData {
  mode: SankeyFlowMode;
  totalFlow: number; // max(income, expenses)
  income: number;
  expenses: number;
  netSavings: number;
  savingsRatePct: number | null;
  investedAmount: number;
  investedFromSavings: number;
  investedFromCashBuffer: number;
  keptInCash: number;
  nodes: SankeyNode[];
  links: SankeyLink[];
  hasCollapsibleTail: boolean;
  collapsedCount: number;
  isExpanded: boolean;
}

export interface BuildMoneyFlowSankeyInput {
  income: number;
  expenses: number;
  categories: readonly PrimaryCategoryBreakdown[];
  /** Net ETF/holding contributions during the selected period */
  investedAmount?: number;
  maxVisibleCategories?: number; // default 10
  minSharePct?: number; // default 1.5 (% of expenses)
  expandOther?: boolean; // default false
  getCategoryColor?: (primaryCategory: string) => string;
}

export interface PeriodInvestedInput {
  period: string; // 'ALL' | 'YYYY' | 'YYYY-MM'
  holdingTrades?: readonly HoldingTrade[];
  monthlySnapshots?: readonly MonthlySnapshot[];
  accounts?: readonly Account[];
  holdings?: readonly Holding[];
  accountSnapshots?: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  toYearMonth?: string;
}

export interface PositionedSankeyNode extends SankeyNode {
  x: number;
  y: number;
  width: number;
  height: number;
  labelY: number;
}

export interface PositionedSankeyLink extends SankeyLink {
  x0: number;
  y0Top: number;
  y0Bot: number;
  x1: number;
  y1Top: number;
  y1Bot: number;
  path: string;
}

export interface SankeyLayoutResult {
  width: number;
  height: number;
  compact: boolean;
  nodes: PositionedSankeyNode[];
  links: PositionedSankeyLink[];
}

const EPSILON = 0.01;
const PINE_COLOR = '#2D7A59';
const INVESTED_BLUE_COLOR = '#6089A8';
const CORAL_COLOR = '#E57373';
const AMBER_DEFICIT_COLOR = '#E6A23C';
const OTHER_GRAY_COLOR = '#8C9690';

/**
 * Computes net amount invested into ETFs/holdings for a given period (`'ALL'`, `'YYYY'`, or `'YYYY-MM'`).
 * Uses explicitly logged `holdingTrades` (`buy` minus `sell`) when present for that period;
 * otherwise falls back to snapshot share-delta contributions via `computeNetWorthDrivers`.
 */
export function computePeriodInvestedAmount(input: PeriodInvestedInput): number {
  const {
    period,
    holdingTrades = [],
    monthlySnapshots = [],
    accounts = [],
    holdings = [],
    accountSnapshots = [],
    holdingSnapshots = [],
    toYearMonth,
  } = input;

  const activeTrades = holdingTrades.filter(
    (t) => t.deleted_at_ms === null && (t.type === 'buy' || t.type === 'sell'),
  );

  const matchingTrades = activeTrades.filter((t) => {
    if (period === 'ALL') return true;
    if (/^\d{4}$/.test(period)) return t.date.startsWith(`${period}-`);
    if (/^\d{4}-\d{2}$/.test(period)) return t.date.startsWith(period);
    return false;
  });

  if (matchingTrades.length > 0) {
    let net = 0;
    for (const t of matchingTrades) {
      const gross = Math.max(0, t.shares * t.unit_price);
      const fees = Math.max(0, t.fees || 0);
      if (t.type === 'buy') {
        net += gross + fees;
      } else if (t.type === 'sell') {
        net -= Math.max(0, gross - fees);
      }
    }
    return Math.max(0, Math.round(net * 100) / 100);
  }

  // Fallback to snapshot-derived contributions when no trades are logged for this period
  if (
    holdings.length === 0 ||
    (holdingSnapshots.length === 0 && monthlySnapshots.length === 0)
  ) {
    return 0;
  }

  const granularity = /^\d{4}-\d{2}$/.test(period) ? 'monthly' : 'yearly';
  const drivers = computeNetWorthDrivers({
    monthlySnapshots,
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots,
    holdingTrades: activeTrades,
    granularity,
    toYearMonth,
  });

  if (period === 'ALL') {
    return Math.max(0, Math.round(drivers.totalContributions * 100) / 100);
  }

  const matched = drivers.periods.find((p) => p.period === period);
  if (!matched) return 0;
  return Math.max(0, Math.round(matched.totalContributions * 100) / 100);
}

/**
 * Builds the 3-column Money Flow Sankey graph from income, expenses, category breakdown,
 * and optional period ETF investments.
 */
export function buildMoneyFlowSankey(
  input: BuildMoneyFlowSankeyInput,
): MoneyFlowSankeyData {
  const income = Math.max(0, Number.isFinite(input.income) ? input.income : 0);
  const rawExpenses = Math.max(
    0,
    Number.isFinite(input.expenses) ? input.expenses : 0,
  );
  const investedAmount = Math.max(
    0,
    Number.isFinite(input.investedAmount ?? 0) ? (input.investedAmount ?? 0) : 0,
  );
  const maxVisible = Math.max(3, input.maxVisibleCategories ?? 10);
  const minSharePct = Math.max(0, input.minSharePct ?? 1.5);
  const expandOther = Boolean(input.expandOther);
  const resolveColor = input.getCategoryColor ?? (() => '#6089A8');

  const positiveCategories = input.categories
    .filter((c) => Number.isFinite(c.amount) && c.amount > EPSILON)
    .slice()
    .sort((a, b) => b.amount - a.amount);

  const catSum = positiveCategories.reduce((acc, c) => acc + c.amount, 0);
  const expenses = rawExpenses > EPSILON ? rawExpenses : catSum;
  const totalFlow = Math.max(income, expenses);

  if (totalFlow <= EPSILON) {
    return {
      mode: 'empty',
      totalFlow: 0,
      income: 0,
      expenses: 0,
      netSavings: 0,
      savingsRatePct: null,
      investedAmount: 0,
      investedFromSavings: 0,
      investedFromCashBuffer: 0,
      keptInCash: 0,
      nodes: [],
      links: [],
      hasCollapsibleTail: false,
      collapsedCount: 0,
      isExpanded: expandOther,
    };
  }

  const netSavings = income - expenses;
  const savingsRatePct = income > EPSILON ? (netSavings / income) * 100 : null;
  let mode: SankeyFlowMode = 'balanced';
  if (netSavings > EPSILON) mode = 'surplus';
  else if (netSavings < -EPSILON) mode = 'deficit';

  const investedFromSavings =
    mode === 'surplus' ? Math.min(netSavings, investedAmount) : 0;
  const investedFromCashBuffer =
    investedAmount > EPSILON
      ? Math.max(0, investedAmount - investedFromSavings)
      : 0;
  const keptInCash =
    mode === 'surplus' ? Math.max(0, netSavings - investedFromSavings) : 0;

  const nodes: SankeyNode[] = [];
  const links: SankeyLink[] = [];

  if (mode === 'deficit') {
    const deficit = expenses - income;
    if (income > EPSILON) {
      nodes.push({
        id: 'income',
        label: 'Income',
        column: 0,
        kind: 'income',
        amount: income,
        color: PINE_COLOR,
        shareOfTotalPct: (income / totalFlow) * 100,
        shareOfExpensesPct: null,
      });
    }
    nodes.push({
      id: 'from_savings',
      label: 'From savings',
      column: 0,
      kind: 'from_savings',
      amount: deficit,
      color: AMBER_DEFICIT_COLOR,
      shareOfTotalPct: (deficit / totalFlow) * 100,
      shareOfExpensesPct: null,
    });
    nodes.push({
      id: 'expenses',
      label: 'Expenses',
      column: 1,
      kind: 'expenses',
      amount: expenses,
      color: CORAL_COLOR,
      shareOfTotalPct: 100,
      shareOfExpensesPct: 100,
    });

    if (income > EPSILON) {
      links.push({
        id: 'income->expenses',
        sourceId: 'income',
        targetId: 'expenses',
        amount: income,
        color: PINE_COLOR,
      });
    }
    links.push({
      id: 'from_savings->expenses',
      sourceId: 'from_savings',
      targetId: 'expenses',
      amount: deficit,
      color: AMBER_DEFICIT_COLOR,
    });
  } else {
    // Surplus or Balanced
    nodes.push({
      id: 'income',
      label: 'Income',
      column: 0,
      kind: 'income',
      amount: income,
      color: PINE_COLOR,
      shareOfTotalPct: 100,
      shareOfExpensesPct: null,
    });

    if (expenses > EPSILON) {
      nodes.push({
        id: 'expenses',
        label: 'Expenses',
        column: 1,
        kind: 'expenses',
        amount: expenses,
        color: CORAL_COLOR,
        shareOfTotalPct: (expenses / totalFlow) * 100,
        shareOfExpensesPct: 100,
      });
      links.push({
        id: 'income->expenses',
        sourceId: 'income',
        targetId: 'expenses',
        amount: expenses,
        color: CORAL_COLOR,
      });
    }

    if (netSavings > EPSILON) {
      nodes.push({
        id: 'savings',
        label: 'Savings',
        column: 1,
        kind: 'savings',
        amount: netSavings,
        color: PINE_COLOR,
        shareOfTotalPct: (netSavings / totalFlow) * 100,
        shareOfExpensesPct: null,
      });
      links.push({
        id: 'income->savings',
        sourceId: 'income',
        targetId: 'savings',
        amount: netSavings,
        color: PINE_COLOR,
      });
    }
  }

  // Right column (top): expense categories with optional collapsible tail
  let hasCollapsibleTail = false;
  let collapsedCount = 0;

  if (expenses > EPSILON && positiveCategories.length > 0) {
    const kept: PrimaryCategoryBreakdown[] = [];
    const tail: PrimaryCategoryBreakdown[] = [];

    for (let i = 0; i < positiveCategories.length; i++) {
      const cat = positiveCategories[i];
      const shareOfExp = (cat.amount / expenses) * 100;
      const isTiny = i >= 3 && (i >= maxVisible || shareOfExp < minSharePct);
      if (isTiny) {
        tail.push(cat);
      } else {
        kept.push(cat);
      }
    }

    if (tail.length >= 2) {
      hasCollapsibleTail = true;
      collapsedCount = tail.length;
    }

    const displayCats =
      hasCollapsibleTail && !expandOther ? kept : positiveCategories;

    for (const cat of displayCats) {
      const color = resolveColor(cat.primaryCategory);
      const nodeId = `cat:${cat.primaryCategory}`;
      nodes.push({
        id: nodeId,
        label: cat.primaryCategory,
        column: 2,
        kind: 'category',
        amount: cat.amount,
        color,
        shareOfTotalPct: (cat.amount / totalFlow) * 100,
        shareOfExpensesPct: (cat.amount / expenses) * 100,
      });
      links.push({
        id: `expenses->${nodeId}`,
        sourceId: 'expenses',
        targetId: nodeId,
        amount: cat.amount,
        color,
      });
    }

    if (hasCollapsibleTail && !expandOther) {
      const otherSum = tail.reduce((acc, c) => acc + c.amount, 0);
      nodes.push({
        id: 'cat:__other__',
        label: `Other (${tail.length})`,
        column: 2,
        kind: 'other_category',
        amount: otherSum,
        color: OTHER_GRAY_COLOR,
        shareOfTotalPct: (otherSum / totalFlow) * 100,
        shareOfExpensesPct: (otherSum / expenses) * 100,
        isOtherGroup: true,
        otherCount: tail.length,
      });
      links.push({
        id: 'expenses->cat:__other__',
        sourceId: 'expenses',
        targetId: 'cat:__other__',
        amount: otherSum,
        color: OTHER_GRAY_COLOR,
      });
    }
  }

  // Right column (bottom): Savings -> Invested (ETFs) + Kept in cash
  if (mode === 'surplus' && investedFromSavings > EPSILON) {
    nodes.push({
      id: 'savings:invested',
      label: 'Invested (ETFs)',
      column: 2,
      kind: 'invested',
      amount: investedFromSavings,
      color: INVESTED_BLUE_COLOR,
      shareOfTotalPct: (investedFromSavings / totalFlow) * 100,
      shareOfExpensesPct: null,
    });
    links.push({
      id: 'savings->savings:invested',
      sourceId: 'savings',
      targetId: 'savings:invested',
      amount: investedFromSavings,
      color: INVESTED_BLUE_COLOR,
    });

    if (keptInCash > EPSILON) {
      nodes.push({
        id: 'savings:cash',
        label: 'Kept in cash',
        column: 2,
        kind: 'kept_cash',
        amount: keptInCash,
        color: PINE_COLOR,
        shareOfTotalPct: (keptInCash / totalFlow) * 100,
        shareOfExpensesPct: null,
      });
      links.push({
        id: 'savings->savings:cash',
        sourceId: 'savings',
        targetId: 'savings:cash',
        amount: keptInCash,
        color: PINE_COLOR,
      });
    }
  }

  return {
    mode,
    totalFlow,
    income,
    expenses,
    netSavings,
    savingsRatePct,
    investedAmount,
    investedFromSavings,
    investedFromCashBuffer,
    keptInCash,
    nodes,
    links,
    hasCollapsibleTail,
    collapsedCount,
    isExpanded: expandOther,
  };
}

/**
 * Resolves vertical label collisions so every node label has at least `minGap` px spacing.
 */
function resolveLabelPositions(
  items: Array<{ centerY: number }>,
  minGap: number,
  minY: number,
  maxY: number,
): number[] {
  if (items.length === 0) return [];
  const ys = items.map((it) => Math.max(minY, Math.min(maxY, it.centerY)));

  for (let i = 1; i < ys.length; i++) {
    if (ys[i] < ys[i - 1] + minGap) {
      ys[i] = ys[i - 1] + minGap;
    }
  }

  const last = ys.length - 1;
  if (ys[last] > maxY) {
    ys[last] = maxY;
    for (let i = last - 1; i >= 0; i--) {
      if (ys[i] > ys[i + 1] - minGap) {
        ys[i] = Math.max(minY, ys[i + 1] - minGap);
      }
    }
  }

  return ys;
}

/**
 * Pure deterministic SVG layout solver supporting both wide Desktop (`width = 760`)
 * and 1:1 Compact Mobile (`compact = true`, `width ~ 340-440`).
 */
export function computeSankeyLayout(
  data: MoneyFlowSankeyData,
  options?: {
    width?: number;
    compact?: boolean;
    minHeight?: number;
    nodeWidth?: number;
    minLabelGap?: number;
  },
): SankeyLayoutResult {
  const width = options?.width ?? 760;
  const compact = options?.compact ?? width < 520;
  const nodeWidth = options?.nodeWidth ?? (compact ? 10 : 12);
  const minLabelGap = options?.minLabelGap ?? (compact ? 22 : 22);
  const padTop = compact ? 32 : 20;
  const padBottom = 20;

  if (data.mode === 'empty' || data.nodes.length === 0) {
    return {
      width,
      height: options?.minHeight ?? 260,
      compact,
      nodes: [],
      links: [],
    };
  }

  const col0 = data.nodes.filter((n) => n.column === 0);
  const col1 = data.nodes.filter((n) => n.column === 1);
  const col2 = data.nodes.filter((n) => n.column === 2);

  const hasCol2 = col2.length > 0;
  const col0Gap = 18;
  const col1Gap = 18;
  const col2Gap = 10;

  const requiredForCol2Labels =
    col2.length > 0 ? col2.length * (minLabelGap + 5) + padTop + padBottom : 0;
  const height = Math.max(options?.minHeight ?? (compact ? 300 : 320), requiredForCol2Labels);
  const usableHeight = height - padTop - padBottom;

  // Compact mobile eliminates the 148px left margin so text renders at 1:1 crisp size
  const col0X = compact ? 8 : 148;
  const col1X = compact
    ? hasCol2
      ? Math.round(width * 0.31)
      : Math.round(width * 0.56)
    : hasCol2
      ? Math.round(width * 0.44)
      : Math.round(width * 0.62);
  const col2X = compact ? Math.round(width * 0.52) : Math.round(width * 0.72);

  const sum0 = col0.reduce((s, n) => s + n.amount, 0);
  const sum1 = col1.reduce((s, n) => s + n.amount, 0);
  const sum2 = col2.reduce((s, n) => s + n.amount, 0);

  const avail0 = Math.max(40, usableHeight - Math.max(0, col0.length - 1) * col0Gap);
  const avail1 = Math.max(40, usableHeight - Math.max(0, col1.length - 1) * col1Gap);
  const avail2 = Math.max(40, usableHeight - Math.max(0, col2.length - 1) * col2Gap);

  const scales: number[] = [];
  if (sum0 > 0) scales.push(avail0 / sum0);
  if (sum1 > 0) scales.push(avail1 / sum1);
  if (sum2 > 0) scales.push(avail2 / sum2);
  const pxPerUnit = scales.length > 0 ? Math.min(...scales) : 1;

  const positionColumn = (
    colNodes: SankeyNode[],
    x: number,
    gap: number,
    alignTop = false,
  ): PositionedSankeyNode[] => {
    if (colNodes.length === 0) return [];
    const heights = colNodes.map((n) => Math.max(3, n.amount * pxPerUnit));
    const totalH =
      heights.reduce((a, b) => a + b, 0) + Math.max(0, colNodes.length - 1) * gap;
    let curY = alignTop
      ? padTop
      : padTop + Math.max(0, (usableHeight - totalH) / 2);

    const positioned = colNodes.map((n, idx) => {
      const h = heights[idx];
      // Add subtle extra breathing room between Expense categories and Savings destinations
      if (
        idx > 0 &&
        (n.kind === 'invested' || n.kind === 'kept_cash') &&
        colNodes[idx - 1].kind !== 'invested' &&
        colNodes[idx - 1].kind !== 'kept_cash'
      ) {
        curY += 10;
      }
      const node: PositionedSankeyNode = {
        ...n,
        x,
        y: curY,
        width: nodeWidth,
        height: h,
        labelY: curY + h / 2,
      };
      curY += h + gap;
      return node;
    });

    const labelYs = resolveLabelPositions(
      positioned.map((p) => ({ centerY: p.y + p.height / 2 })),
      minLabelGap,
      padTop + 6,
      height - padBottom - 6,
    );
    for (let i = 0; i < positioned.length; i++) {
      positioned[i].labelY = labelYs[i];
    }
    return positioned;
  };

  const pos0 = positionColumn(col0, col0X, col0Gap);
  const pos1 = positionColumn(col1, col1X, col1Gap);
  const pos2 = positionColumn(col2, col2X, col2Gap, true);

  const allNodes = [...pos0, ...pos1, ...pos2];
  const nodeById = new Map<string, PositionedSankeyNode>();
  for (const n of allNodes) {
    nodeById.set(n.id, n);
  }

  const sourceCursor = new Map<string, number>();
  const targetCursor = new Map<string, number>();
  for (const n of allNodes) {
    sourceCursor.set(n.id, n.y);
    targetCursor.set(n.id, n.y);
  }

  const positionedLinks: PositionedSankeyLink[] = [];
  for (const link of data.links) {
    const src = nodeById.get(link.sourceId);
    const tgt = nodeById.get(link.targetId);
    if (!src || !tgt) continue;

    const srcThickness =
      src.amount > 0 ? (link.amount / src.amount) * src.height : 0;
    const tgtThickness =
      tgt.amount > 0 ? (link.amount / tgt.amount) * tgt.height : 0;

    const y0Top = sourceCursor.get(src.id) ?? src.y;
    const y0Bot = y0Top + Math.max(1.5, srcThickness);
    sourceCursor.set(src.id, y0Top + srcThickness);

    const y1Top = targetCursor.get(tgt.id) ?? tgt.y;
    const y1Bot = y1Top + Math.max(1.5, tgtThickness);
    targetCursor.set(tgt.id, y1Top + tgtThickness);

    const x0 = src.x + src.width;
    const x1 = tgt.x;
    const cx = (x0 + x1) / 2;

    const path = [
      `M ${x0.toFixed(1)} ${y0Top.toFixed(1)}`,
      `C ${cx.toFixed(1)} ${y0Top.toFixed(1)}, ${cx.toFixed(1)} ${y1Top.toFixed(1)}, ${x1.toFixed(1)} ${y1Top.toFixed(1)}`,
      `L ${x1.toFixed(1)} ${y1Bot.toFixed(1)}`,
      `C ${cx.toFixed(1)} ${y1Bot.toFixed(1)}, ${cx.toFixed(1)} ${y0Bot.toFixed(1)}, ${x0.toFixed(1)} ${y0Bot.toFixed(1)}`,
      'Z',
    ].join(' ');

    positionedLinks.push({
      ...link,
      x0,
      y0Top,
      y0Bot,
      x1,
      y1Top,
      y1Bot,
      path,
    });
  }

  return {
    width,
    height,
    compact,
    nodes: allNodes,
    links: positionedLinks,
  };
}
