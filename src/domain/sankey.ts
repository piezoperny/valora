/**
 * Pure TypeScript Money Flow Sankey engine & geometry solver (`src/domain/sankey.ts`).
 *
 * Models a clean 3-column personal finance flow:
 * - Surplus / Balanced (`income >= expenses`):
 *     Col 0: Total Income
 *     Col 1: Expenses (top) + Savings (bottom)
 *     Col 2: Expense Categories (sorted largest-to-smallest, optional expandable `Other (N)` tail)
 * - Deficit (`expenses > income`):
 *     Col 0: Income (if > 0) + From savings (`expenses - income`)
 *     Col 1: Expenses
 *     Col 2: Expense Categories
 *
 * Zero external dependencies; computes deterministic SVG coordinates and non-overlapping
 * label positions so thin tail ribbons stay crisp and readable.
 */

import type { PrimaryCategoryBreakdown } from './analytics';

export type SankeyFlowMode = 'surplus' | 'balanced' | 'deficit' | 'empty';

export type SankeyNodeKind =
  | 'income'
  | 'from_savings'
  | 'expenses'
  | 'savings'
  | 'category'
  | 'other_category';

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
  maxVisibleCategories?: number; // default 10
  minSharePct?: number; // default 1.5 (% of expenses)
  expandOther?: boolean; // default false
  getCategoryColor?: (primaryCategory: string) => string;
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
  nodes: PositionedSankeyNode[];
  links: PositionedSankeyLink[];
}

const EPSILON = 0.01;
const PINE_COLOR = '#2D7A59';
const CORAL_COLOR = '#E57373';
const AMBER_DEFICIT_COLOR = '#E6A23C';
const OTHER_GRAY_COLOR = '#8C9690';

/**
 * Builds the 3-column Money Flow Sankey graph from income, expenses, and category breakdown.
 */
export function buildMoneyFlowSankey(
  input: BuildMoneyFlowSankeyInput,
): MoneyFlowSankeyData {
  const income = Math.max(0, Number.isFinite(input.income) ? input.income : 0);
  const rawExpenses = Math.max(
    0,
    Number.isFinite(input.expenses) ? input.expenses : 0,
  );
  const maxVisible = Math.max(3, input.maxVisibleCategories ?? 10);
  const minSharePct = Math.max(0, input.minSharePct ?? 1.5);
  const expandOther = Boolean(input.expandOther);
  const resolveColor =
    input.getCategoryColor ?? (() => '#6089A8');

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

  // Right column: expense categories (with optional collapsible tail)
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

    // Only group into "Other" if there are at least 2 tail categories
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

  return {
    mode,
    totalFlow,
    income,
    expenses,
    netSavings,
    savingsRatePct,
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

  // Forward pass: push overlapping labels down
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] < ys[i - 1] + minGap) {
      ys[i] = ys[i - 1] + minGap;
    }
  }

  // Backward pass: if bottom overflows maxY, pull up while preserving minGap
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
 * Pure deterministic SVG layout solver for the 3-column Money Flow Sankey.
 */
export function computeSankeyLayout(
  data: MoneyFlowSankeyData,
  options?: {
    width?: number;
    minHeight?: number;
    nodeWidth?: number;
    minLabelGap?: number;
  },
): SankeyLayoutResult {
  const width = options?.width ?? 760;
  const nodeWidth = options?.nodeWidth ?? 12;
  const minLabelGap = options?.minLabelGap ?? 22;
  const padTop = 20;
  const padBottom = 20;

  if (data.mode === 'empty' || data.nodes.length === 0) {
    return { width, height: options?.minHeight ?? 260, nodes: [], links: [] };
  }

  const col0 = data.nodes.filter((n) => n.column === 0);
  const col1 = data.nodes.filter((n) => n.column === 1);
  const col2 = data.nodes.filter((n) => n.column === 2);

  const hasCol2 = col2.length > 0;
  const col0Gap = 18;
  const col1Gap = 18;
  const col2Gap = 12;

  // Dynamic height ensures right-column labels have comfortable room without overlap
  const requiredForCol2Labels =
    col2.length > 0 ? col2.length * (minLabelGap + 4) + padTop + padBottom : 0;
  const height = Math.max(options?.minHeight ?? 320, requiredForCol2Labels);
  const usableHeight = height - padTop - padBottom;

  // Column X positions leave room on left for Income label and on right for Category labels
  const col0X = 148;
  const col1X = hasCol2 ? Math.round(width * 0.44) : Math.round(width * 0.62);
  const col2X = Math.round(width * 0.72);

  // Scale factor (px per €) chosen so every column fits inside usableHeight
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

  // Track vertical ribbon cursor offsets per source & target node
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
    nodes: allNodes,
    links: positionedLinks,
  };
}
