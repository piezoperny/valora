import { describe, expect, it } from 'vitest';
import { computeExpensesBreakdown, type PrimaryCategoryBreakdown } from '../../src/domain/analytics';
import { normalizeLedger } from '../../src/domain/ledger';
import {
  buildMoneyFlowSankey,
  computePeriodInvestedAmount,
  computeSankeyLayout,
} from '../../src/domain/sankey';
import { buildRealisticDataset } from '../fixtures/realisticDataset';

function makeCat(
  primaryCategory: string,
  amount: number,
  total: number,
): PrimaryCategoryBreakdown {
  return {
    primaryCategory,
    amount,
    percentage: total > 0 ? (amount / total) * 100 : 0,
    transactionCount: 1,
    subcategories: [],
  };
}

describe('sankey domain engine & layout solver', () => {
  it('builds balanced 3-column surplus flow (Income -> Expenses + Savings -> Categories)', () => {
    const cats = [
      makeCat('Utilities', 1928.68, 3459.15),
      makeCat('Housing', 1530.47, 3459.15),
    ];
    const data = buildMoneyFlowSankey({
      income: 10000,
      expenses: 3459.15,
      categories: cats,
    });

    expect(data.mode).toBe('surplus');
    expect(data.netSavings).toBeCloseTo(6540.85, 2);
    expect(data.nodes.map((n) => n.id)).toEqual([
      'income',
      'expenses',
      'savings',
      'cat:Utilities',
      'cat:Housing',
    ]);
    expect(data.links).toHaveLength(4);

    // Flow conservation: Income -> Expenses + Savings === Income
    const outOfIncome = data.links
      .filter((l) => l.sourceId === 'income')
      .reduce((s, l) => s + l.amount, 0);
    expect(outOfIncome).toBeCloseTo(10000, 2);
  });

  it('handles deficit periods (Expenses > Income) cleanly with From savings node', () => {
    const cats = [
      makeCat('Housing', 2000, 3000),
      makeCat('Travel', 1000, 3000),
    ];
    const data = buildMoneyFlowSankey({
      income: 1800,
      expenses: 3000,
      categories: cats,
    });

    expect(data.mode).toBe('deficit');
    expect(data.nodes.some((n) => n.id === 'from_savings' && n.amount === 1200)).toBe(true);
    expect(data.nodes.some((n) => n.id === 'savings')).toBe(false);

    const intoExpenses = data.links
      .filter((l) => l.targetId === 'expenses')
      .reduce((s, l) => s + l.amount, 0);
    expect(intoExpenses).toBeCloseTo(3000, 2);
  });

  it('groups tiny tail categories into expandable Other (N) and resolves label collisions cleanly', () => {
    const total = 10000;
    const cats = [
      makeCat('Housing', 4000, total),
      makeCat('Food', 3000, total),
      makeCat('Bills', 2000, total),
      makeCat('Transport', 800, total),
      makeCat('Books', 80, total), // 0.8% (< 1.5%)
      makeCat('Coffee', 70, total), // 0.7%
      makeCat('Fees', 50, total), // 0.5%
    ];

    const grouped = buildMoneyFlowSankey({
      income: 12000,
      expenses: total,
      categories: cats,
      expandOther: false,
    });
    expect(grouped.hasCollapsibleTail).toBe(true);
    expect(grouped.collapsedCount).toBe(3);
    const otherNode = grouped.nodes.find((n) => n.id === 'cat:__other__');
    expect(otherNode?.label).toBe('Other (3)');
    expect(otherNode?.amount).toBeCloseTo(200, 2);

    const expanded = buildMoneyFlowSankey({
      income: 12000,
      expenses: total,
      categories: cats,
      expandOther: true,
    });
    expect(expanded.nodes.some((n) => n.id === 'cat:__other__')).toBe(false);
    expect(expanded.nodes.filter((n) => n.column === 2)).toHaveLength(7);

    // Layout solver guarantees non-overlapping right-column labels (>= minLabelGap)
    const layout = computeSankeyLayout(expanded, { minLabelGap: 22 });
    const col2 = layout.nodes.filter((n) => n.column === 2);
    for (let i = 1; i < col2.length; i++) {
      expect(col2[i].labelY - col2[i - 1].labelY).toBeGreaterThanOrEqual(21.9);
    }
  });

  it('preserves exact category sum conservation on realisticDataset', () => {
    const data = buildRealisticDataset();
    const ledger = normalizeLedger(data.transactions);
    const breakdown = computeExpensesBreakdown(
      data.transactions,
      data.activeYearMonth,
      { ledger },
    );
    const cf = ledger.monthlyTotals.get(data.activeYearMonth)!;
    const sankey = buildMoneyFlowSankey({
      income: cf.income,
      expenses: cf.expenses,
      categories: breakdown.categories,
    });

    const catOut = sankey.links
      .filter((l) => l.sourceId === 'expenses')
      .reduce((s, l) => s + l.amount, 0);
    expect(catOut).toBeCloseTo(cf.expenses, 2);
  });

  it('splits Savings into Invested (ETFs) + Kept in cash, caps cash buffer overflow, and computes compact mobile layout cleanly', () => {
    const cats = [makeCat('Bills', 1000, 1000)];
    const sankey = buildMoneyFlowSankey({
      income: 3500,
      expenses: 1000,
      investedAmount: 1500,
      categories: cats,
    });
    expect(sankey.investedFromSavings).toBe(1500);
    expect(sankey.keptInCash).toBe(1000);
    expect(sankey.investedFromCashBuffer).toBe(0);
    expect(sankey.links.find((l) => l.id === 'savings->savings:invested')?.amount).toBe(1500);
    expect(sankey.links.find((l) => l.id === 'savings->savings:cash')?.amount).toBe(1000);

    // Compact mobile layout (< 520px) removes 148px left margin so text renders at 1:1 CSS pixels
    const compactLayout = computeSankeyLayout(sankey, { width: 360, compact: true });
    expect(compactLayout.compact).toBe(true);
    const incomeNode = compactLayout.nodes.find((n) => n.id === 'income')!;
    expect(incomeNode.x).toBe(8);

    // Trades-based computePeriodInvestedAmount nets buys minus sells
    const invested = computePeriodInvestedAmount({
      period: '2026-04',
      holdingTrades: [
        {
          id: 'tr1',
          holding_id: 'h1',
          date: '2026-04-05',
          type: 'buy',
          shares: 10,
          unit_price: 100,
          fees: 2,
          notes: '',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: 'tr2',
          holding_id: 'h1',
          date: '2026-04-20',
          type: 'sell',
          shares: 2,
          unit_price: 110,
          fees: 0,
          notes: '',
          created_at_ms: 2,
          updated_at_ms: 2,
          deleted_at_ms: null,
        },
      ],
    });
    expect(invested).toBeCloseTo(1002 - 220, 2);
  });
});
