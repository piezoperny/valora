import type {
  Account,
  AccountSnapshot,
  EtfHolding,
  EtfSnapshot,
} from '../types/models';

export interface ComputePortfolioInput {
  accounts: readonly Account[];
  holdings: readonly EtfHolding[];
  accountSnapshots: readonly AccountSnapshot[];
  etfSnapshots: readonly EtfSnapshot[];
}

export interface EtfPositionSummary {
  holding: EtfHolding;
  value: number;
  shares: number;
  unitPrice: number;
  yearMonth: string | null;
  pctOfEtfs: number;
  pctOfPortfolio: number;
}

export interface CashAccountSummary {
  account: Account;
  balance: number;
  yearMonth: string | null;
  pctOfCash: number;
  pctOfPortfolio: number;
}

export interface PortfolioBreakdown {
  totalEtfs: number;
  totalCash: number;
  totalPortfolio: number;
  etfsPct: number;
  cashPct: number;
  etfPositions: EtfPositionSummary[];
  cashAccounts: CashAccountSummary[];
}

export function computePortfolioBreakdown({
  accounts,
  holdings,
  accountSnapshots,
  etfSnapshots,
}: ComputePortfolioInput): PortfolioBreakdown {
  const activeHoldings = holdings.filter(
    (h) => h.deleted_at_ms === null && h.is_archived === 0,
  );
  const activeAccounts = accounts.filter(
    (a) => a.deleted_at_ms === null && a.is_archived === 0,
  );

  // Latest non-deleted ETF snapshot per holding_id by year_month descending
  const latestEtfSnapByHolding = new Map<string, EtfSnapshot>();
  for (const snap of etfSnapshots) {
    if (snap.deleted_at_ms !== null) continue;
    const prev = latestEtfSnapByHolding.get(snap.holding_id);
    if (!prev || snap.year_month > prev.year_month) {
      latestEtfSnapByHolding.set(snap.holding_id, snap);
    }
  }

  // Latest non-deleted Account snapshot per account_id by year_month descending
  const latestAccSnapByAccount = new Map<string, AccountSnapshot>();
  for (const snap of accountSnapshots) {
    if (snap.deleted_at_ms !== null) continue;
    const prev = latestAccSnapByAccount.get(snap.account_id);
    if (!prev || snap.year_month > prev.year_month) {
      latestAccSnapByAccount.set(snap.account_id, snap);
    }
  }

  const rawEtfPositions = activeHoldings.map((holding) => {
    const snap = latestEtfSnapByHolding.get(holding.id);
    if (snap) {
      const value = Number.isFinite(snap.total_value)
        ? snap.total_value
        : snap.shares * snap.unit_price;
      return {
        holding,
        value,
        shares: snap.shares,
        unitPrice: snap.unit_price,
        yearMonth: snap.year_month,
      };
    }
    const shares = holding.current_shares;
    const unitPrice = holding.last_unit_price;
    return {
      holding,
      value: shares * unitPrice,
      shares,
      unitPrice,
      yearMonth: null,
    };
  });

  rawEtfPositions.sort(
    (a, b) =>
      b.value - a.value ||
      a.holding.sort_order - b.holding.sort_order ||
      a.holding.symbol.localeCompare(b.holding.symbol),
  );

  const rawCashAccounts = activeAccounts.map((account) => {
    const snap = latestAccSnapByAccount.get(account.id);
    return {
      account,
      balance: snap ? snap.balance : 0,
      yearMonth: snap ? snap.year_month : null,
    };
  });

  rawCashAccounts.sort(
    (a, b) =>
      b.balance - a.balance ||
      a.account.sort_order - b.account.sort_order ||
      a.account.name.localeCompare(b.account.name),
  );

  const totalEtfs = rawEtfPositions.reduce((sum, p) => sum + p.value, 0);
  const totalCash = rawCashAccounts.reduce((sum, a) => sum + a.balance, 0);
  const totalPortfolio = totalEtfs + totalCash;

  const etfsPct = totalPortfolio > 0 ? (totalEtfs / totalPortfolio) * 100 : 0;
  const cashPct = totalPortfolio > 0 ? (totalCash / totalPortfolio) * 100 : 0;

  const etfPositions: EtfPositionSummary[] = rawEtfPositions.map((p) => ({
    ...p,
    pctOfEtfs: totalEtfs > 0 ? (p.value / totalEtfs) * 100 : 0,
    pctOfPortfolio: totalPortfolio > 0 ? (p.value / totalPortfolio) * 100 : 0,
  }));

  const cashAccounts: CashAccountSummary[] = rawCashAccounts.map((a) => ({
    ...a,
    pctOfCash: totalCash > 0 ? (a.balance / totalCash) * 100 : 0,
    pctOfPortfolio: totalPortfolio > 0 ? (a.balance / totalPortfolio) * 100 : 0,
  }));

  return {
    totalEtfs,
    totalCash,
    totalPortfolio,
    etfsPct,
    cashPct,
    etfPositions,
    cashAccounts,
  };
}
