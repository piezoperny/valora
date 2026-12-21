import { describe, expect, it } from 'vitest';
import { computeExpensesBreakdown, type PrimaryCategoryBreakdown } from '../../src/domain/analytics';
import { normalizeLedger } from '../../src/domain/ledger';
import {
  buildMoneyFlowSankey,
  computePeriodEtfFlow,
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

  it('shows gross ETF buys and ETF sales separately without inflating Savings (even when sells > buys)', () => {
    const etfFlow = computePeriodEtfFlow({
      period: '2026-12',
      holdingTrades: [
        {
          id: 'b1',
          holding_id: 'h1',
          date: '2026-12-16',
          type: 'buy',
          shares: 10,
          unit_price: 179.956,
          fees: 0,
          notes: 'weekly dca',
          created_at_ms: 1,
          updated_at_ms: 1,
          deleted_at_ms: null,
        },
        {
          id: 's1',
          holding_id: 'h1',
          date: '2026-12-03',
          type: 'sell',
          shares: 98,
          unit_price: 47.4263265,
          fees: 0,
          notes: '',
          created_at_ms: 2,
          updated_at_ms: 2,
          deleted_at_ms: null,
        },
      ],
    });
    expect(etfFlow.boughtAmount).toBeCloseTo(1799.56, 2);
    expect(etfFlow.soldAmount).toBeCloseTo(4647.78, 2);
    expect(etfFlow.netAmount).toBeLessThan(0);

    const cats = [makeCat('Bills', 814.01, 814.01)];
    const sankey = buildMoneyFlowSankey({
      income: 3311,
      expenses: 814.01,
      investedAmount: etfFlow.boughtAmount,
      soldAmount: etfFlow.soldAmount,
      categories: cats,
    });

    // Savings stays equal to Income - Expenses (not inflated by ETF sales)
    expect(sankey.netSavings).toBeCloseTo(2496.99, 2);
    expect(sankey.nodes.find((n) => n.id === 'savings')?.amount).toBeCloseTo(2496.99, 2);
    expect(sankey.nodes.find((n) => n.id === 'etf_sales')?.amount).toBeCloseTo(4647.78, 2);
    expect(sankey.nodes.find((n) => n.id === 'savings:invested')?.amount).toBeCloseTo(1799.56, 2);
    expect(sankey.nodes.find((n) => n.id === 'savings:cash')?.amount).toBeCloseTo(
      2496.99 - 1799.56 + 4647.78,
      2,
    );

    // Exact flow conservation across columns 0 and 2
    const col0Sum = sankey.nodes
      .filter((n) => n.column === 0)
      .reduce((s, n) => s + n.amount, 0);
    const col2Sum = sankey.nodes
      .filter((n) => n.column === 2)
      .reduce((s, n) => s + n.amount, 0);
    expect(col0Sum).toBeCloseTo(sankey.totalFlow, 2);
    expect(col2Sum).toBeCloseTo(sankey.totalFlow, 2);

    // Rebalancing case: buys (3000) > netSavings (2000), covered by ETF sales (1500)
    const rebal = buildMoneyFlowSankey({
      income: 3000,
      expenses: 1000,
      investedAmount: 3000,
      soldAmount: 1500,
      categories: [makeCat('Bills', 1000, 1000)],
    });
    expect(rebal.investedFromSavings).toBe(2000);
    expect(rebal.investedFromSales).toBe(1000);
    expect(rebal.cashFromSales).toBe(500);
    expect(rebal.investedFromCashBuffer).toBe(0);
    expect(rebal.links.find((l) => l.id === 'etf_sales->savings:invested')?.amount).toBe(1000);
    expect(rebal.links.find((l) => l.id === 'etf_sales->savings:cash')?.amount).toBe(500);
  });

  it('keeps every right-column label aligned with its own bar even with tiny expense categories and ETF flows', () => {
    const expenses = 572.57 + 94.01 + 68.38 + 46.3 + 44.97 + 10.8 + 0.98;
    const cats = [
      makeCat('Bills', 572.57, expenses),
      makeCat('Dining Out', 94.01, expenses),
      makeCat('Food', 68.38, expenses),
      makeCat('Leisure', 46.3, expenses),
      makeCat('Sport', 44.97, expenses),
      makeCat('Transport', 10.8, expenses),
      makeCat('Homeneeds', 0.98, expenses),
    ];

    const sankey = buildMoneyFlowSankey({
      income: 3311,
      expenses,
      investedAmount: 1800,
      soldAmount: 4648,
      categories: cats,
      expandOther: true,
    });

    for (const opts of [
      { width: 760, compact: false, minLabelGap: 22 },
      { width: 360, compact: true, minLabelGap: 22 },
    ]) {
      const layout = computeSankeyLayout(sankey, opts);
      const col2 = layout.nodes.filter((n) => n.column === 2);
      expect(col2).toHaveLength(9);

      for (let i = 0; i < col2.length; i++) {
        const node = col2[i];
        const barCenter = node.y + node.height / 2;
        expect(Math.abs(node.labelY - barCenter)).toBeLessThan(0.01);
        expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
        if (i > 0) {
          expect(node.labelY - col2[i - 1].labelY).toBeGreaterThanOrEqual(21.9);
        }
      }
    }
  });
});
