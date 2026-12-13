/**
 * Pure TypeScript Multi-Asset & Liability Wealth Aggregator (`src/domain/wealth.ts`).
 *
 * Implements Hydrogen Plan §4.2:
 * - Aggregates `account_snapshots` into Cash & Bank, Savings, Real Estate, Vehicles,
 *   Ventures, Pension, and Liabilities (`is_liability === 1`).
 * - Aggregates `holding_snapshots` (`shares * unit_price`, optional metadata price fallback),
 *   grouped by `portfolio_group` and `asset_class`.
 * - Computes `TotalNetWorth = TotalAssets - TotalLiabilities`.
 * - Computes per-card and aggregate Credit Utilization for `credit_card` accounts.
 */

import {
  LIABILITY_GROUP_TYPES,
  type Account,
  type AccountGroupType,
  type AccountMetadata,
  type AccountSnapshot,
  type AssetClass,
  type Holding,
  type HoldingMetadata,
  type HoldingSnapshot,
} from '../types/models';

export type WealthBucketLabel =
  | 'Cash & Bank'
  | 'Savings'
  | 'Real Estate'
  | 'Vehicles'
  | 'Ventures'
  | 'Pension'
  | 'Liabilities';

export interface WealthComputeInput {
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  yearMonth?: string;
  activeAtYearMonth?: string;
  includeRetired?: boolean;
  includeArchived?: boolean;
}

export interface AccountWealthItem {
  account: Account;
  bucket: WealthBucketLabel;
  balance: number;
  isLiability: boolean;
  yearMonth: string | null;
}

export interface HoldingWealthItem {
  holding: Holding;
  shares: number;
  unitPrice: number;
  value: number;
  yearMonth: string | null;
  usedMetadataPriceFallback: boolean;
}

export interface PortfolioGroupTotal {
  portfolioGroup: string;
  value: number;
  pctOfHoldings: number;
  holdingCount: number;
}

export interface AssetClassTotal {
  assetClass: AssetClass;
  value: number;
  pctOfHoldings: number;
  holdingCount: number;
}

export interface WealthSnapshotSummary {
  yearMonth: string | null;
  cashAndBank: number;
  savings: number;
  totalLiquidity: number; // cashAndBank + savings
  realEstate: number;
  vehicles: number;
  ventures: number;
  pension: number;
  totalOtherAssets: number; // realEstate + vehicles + ventures + pension
  totalHoldings: number;
  totalAssets: number; // totalLiquidity + totalHoldings + totalOtherAssets
  totalLiabilities: number;
  totalNetWorth: number; // totalAssets - totalLiabilities
  byBucket: Record<WealthBucketLabel, number>;
  byPortfolioGroup: PortfolioGroupTotal[];
  byAssetClass: AssetClassTotal[];
  accountItems: AccountWealthItem[];
  holdingItems: HoldingWealthItem[];
}

export interface CreditCardUtilizationItem {
  account: Account;
  balance: number;
  creditLimit: number;
  utilization: number; // ratio e.g. 0.25
  utilizationPct: number; // 0..100+
  yearMonth: string | null;
}

export interface CreditUtilizationSummary {
  cards: CreditCardUtilizationItem[];
  totalBalance: number;
  totalCreditLimit: number;
  aggregateUtilization: number; // ratio
  aggregateUtilizationPct: number; // 0..100+
}

export function parseAccountMetadata(metadataJson: string): AccountMetadata {
  if (!metadataJson || metadataJson === '{}') return {};
  try {
    const parsed = JSON.parse(metadataJson) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as AccountMetadata;
    }
    return {};
  } catch {
    return {};
  }
}

export function parseHoldingMetadata(metadataJson: string): HoldingMetadata {
  if (!metadataJson || metadataJson === '{}') return {};
  try {
    const parsed = JSON.parse(metadataJson) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as HoldingMetadata;
    }
    return {};
  } catch {
    return {};
  }
}

export function parseLifecycleMeta(metadataJson: string): {
  activeFromYm: string | null;
  retiredAfterYm: string | null;
} {
  if (!metadataJson || metadataJson === '{}') {
    return { activeFromYm: null, retiredAfterYm: null };
  }
  try {
    const parsed = JSON.parse(metadataJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { activeFromYm: null, retiredAfterYm: null };
    }
    const record = parsed as Record<string, unknown>;
    const activeFromYm =
      typeof record.activeFromYm === 'string' && record.activeFromYm.trim() !== ''
        ? record.activeFromYm.trim()
        : null;
    const retiredAfterYm =
      typeof record.retiredAfterYm === 'string' && record.retiredAfterYm.trim() !== ''
        ? record.retiredAfterYm.trim()
        : null;
    return { activeFromYm, retiredAfterYm };
  } catch {
    return { activeFromYm: null, retiredAfterYm: null };
  }
}

export function withUpdatedLifecycleMeta(
  metadataJson: string,
  patch: { activeFromYm?: string | null; retiredAfterYm?: string | null },
): string {
  let obj: Record<string, unknown> = {};
  if (metadataJson && metadataJson !== '{}') {
    try {
      const parsed = JSON.parse(metadataJson) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      obj = {};
    }
  }

  if (patch.activeFromYm !== undefined) {
    const val = patch.activeFromYm?.trim();
    if (!val) {
      delete obj.activeFromYm;
    } else {
      obj.activeFromYm = val;
    }
  }

  if (patch.retiredAfterYm !== undefined) {
    const val = patch.retiredAfterYm?.trim();
    if (!val) {
      delete obj.retiredAfterYm;
    } else {
      obj.retiredAfterYm = val;
    }
  }

  return JSON.stringify(obj);
}

export function getEffectiveActiveFromYm(
  metadataJson: string,
  earliestSnapshotYm?: string | null,
): string | null {
  const { activeFromYm } = parseLifecycleMeta(metadataJson);
  if (activeFromYm) return activeFromYm;
  const trimmed = earliestSnapshotYm?.trim();
  return trimmed ? trimmed : null;
}

export function isEntityActiveInMonth(
  metadataJson: string,
  yearMonth: string,
): boolean {
  const { activeFromYm, retiredAfterYm } = parseLifecycleMeta(metadataJson);
  if (activeFromYm && yearMonth < activeFromYm) return false;
  if (retiredAfterYm && yearMonth > retiredAfterYm) return false;
  return true;
}

export function isEntityActiveInYear(
  metadataJson: string,
  year: number,
  earliestSnapshotYm?: string | null,
): boolean {
  if (!Number.isFinite(year) || year < 0) return false;
  const { retiredAfterYm } = parseLifecycleMeta(metadataJson);
  const effectiveActiveFrom = getEffectiveActiveFromYm(
    metadataJson,
    earliestSnapshotYm,
  );
  const start = effectiveActiveFrom ?? '0000-01';
  const end = retiredAfterYm ?? '9999-12';
  if (start > end) return false;
  const paddedYear = String(Math.trunc(year)).padStart(4, '0');
  const yearStart = `${paddedYear}-01`;
  const yearEnd = `${paddedYear}-12`;
  return start <= yearEnd && end >= yearStart;
}

export function isAccountLiability(account: Account): boolean {
  return account.is_liability === 1 || LIABILITY_GROUP_TYPES.has(account.group_type);
}

export function getAccountWealthBucket(account: Account): WealthBucketLabel {
  if (isAccountLiability(account)) return 'Liabilities';
  const map: Record<AccountGroupType, WealthBucketLabel> = {
    cash_liquidity: 'Cash & Bank',
    cash_on_hand: 'Cash & Bank',
    savings: 'Savings',
    real_estate: 'Real Estate',
    vehicle: 'Vehicles',
    venture: 'Ventures',
    pension: 'Pension',
    loan: 'Liabilities',
    credit_card: 'Liabilities',
  };
  return map[account.group_type] ?? 'Cash & Bank';
}

/**
 * Computes multi-asset & liability wealth for either:
 * - an exact `yearMonth` (when `yearMonth` is provided), or
 * - the latest non-deleted snapshot per account/holding (when `yearMonth` is omitted).
 */
export function computeWealthSnapshot(
  input: WealthComputeInput,
): WealthSnapshotSummary {
  const {
    accounts,
    holdings,
    accountSnapshots,
    holdingSnapshots,
    yearMonth,
    activeAtYearMonth,
    includeRetired = false,
    includeArchived = false,
  } = input;

  const activeAccounts = accounts.filter(
    (a) =>
      a.deleted_at_ms === null &&
      (includeArchived || a.is_archived === 0) &&
      (!activeAtYearMonth ||
        includeRetired ||
        isEntityActiveInMonth(a.metadata_json, activeAtYearMonth)),
  );
  const activeHoldings = holdings.filter(
    (h) =>
      h.deleted_at_ms === null &&
      (includeArchived || h.is_archived === 0) &&
      (!activeAtYearMonth ||
        includeRetired ||
        isEntityActiveInMonth(h.metadata_json, activeAtYearMonth)),
  );

  const accSnapByAccount = new Map<string, AccountSnapshot>();
  for (let i = 0; i < accountSnapshots.length; i++) {
    const snap = accountSnapshots[i];
    if (snap.deleted_at_ms !== null) continue;
    if (yearMonth !== undefined) {
      if (snap.year_month === yearMonth) {
        accSnapByAccount.set(snap.account_id, snap);
      }
    } else {
      if (activeAtYearMonth !== undefined && snap.year_month > activeAtYearMonth) {
        continue;
      }
      const prev = accSnapByAccount.get(snap.account_id);
      if (!prev || snap.year_month > prev.year_month) {
        accSnapByAccount.set(snap.account_id, snap);
      }
    }
  }

  const holdSnapByHolding = new Map<string, HoldingSnapshot>();
  for (let i = 0; i < holdingSnapshots.length; i++) {
    const snap = holdingSnapshots[i];
    if (snap.deleted_at_ms !== null) continue;
    if (yearMonth !== undefined) {
      if (snap.year_month === yearMonth) {
        holdSnapByHolding.set(snap.holding_id, snap);
      }
    } else {
      if (activeAtYearMonth !== undefined && snap.year_month > activeAtYearMonth) {
        continue;
      }
      const prev = holdSnapByHolding.get(snap.holding_id);
      if (!prev || snap.year_month > prev.year_month) {
        holdSnapByHolding.set(snap.holding_id, snap);
      }
    }
  }

  const byBucket: Record<WealthBucketLabel, number> = {
    'Cash & Bank': 0,
    Savings: 0,
    'Real Estate': 0,
    Vehicles: 0,
    Ventures: 0,
    Pension: 0,
    Liabilities: 0,
  };

  const accountItems: AccountWealthItem[] = [];
  for (let i = 0; i < activeAccounts.length; i++) {
    const account = activeAccounts[i];
    const snap = accSnapByAccount.get(account.id);
    const isLiab = isAccountLiability(account);
    const rawBalance = snap ? snap.balance : 0;
    const balance = isLiab ? Math.abs(rawBalance) : rawBalance;
    const bucket = getAccountWealthBucket(account);

    byBucket[bucket] += balance;
    accountItems.push({
      account,
      bucket,
      balance,
      isLiability: isLiab,
      yearMonth: snap ? snap.year_month : null,
    });
  }

  const portfolioGroupMap = new Map<string, { value: number; count: number }>();
  const assetClassMap = new Map<AssetClass, { value: number; count: number }>();
  const holdingItems: HoldingWealthItem[] = [];
  let totalHoldings = 0;

  for (let i = 0; i < activeHoldings.length; i++) {
    const holding = activeHoldings[i];
    const snap = holdSnapByHolding.get(holding.id);
    const shares = snap ? snap.shares : 0;

    let unitPrice = snap ? snap.unit_price : 0;
    let usedMetadataPriceFallback = false;
    if (unitPrice <= 0) {
      const meta = parseHoldingMetadata(holding.metadata_json);
      const fallback = meta.manualUnitPrice ?? meta.legacyLastUnitPrice ?? 0;
      if (Number.isFinite(fallback) && fallback > 0) {
        unitPrice = fallback;
        usedMetadataPriceFallback = shares > 0;
      }
    }

    const value = shares * unitPrice;
    totalHoldings += value;

    const groupName = holding.portfolio_group?.trim() || 'Core Portfolio';
    const pg = portfolioGroupMap.get(groupName) ?? { value: 0, count: 0 };
    pg.value += value;
    pg.count += 1;
    portfolioGroupMap.set(groupName, pg);

    const ac = assetClassMap.get(holding.asset_class) ?? { value: 0, count: 0 };
    ac.value += value;
    ac.count += 1;
    assetClassMap.set(holding.asset_class, ac);

    holdingItems.push({
      holding,
      shares,
      unitPrice,
      value,
      yearMonth: snap ? snap.year_month : null,
      usedMetadataPriceFallback,
    });
  }

  const cashAndBank = byBucket['Cash & Bank'];
  const savings = byBucket.Savings;
  const totalLiquidity = cashAndBank + savings;
  const realEstate = byBucket['Real Estate'];
  const vehicles = byBucket.Vehicles;
  const ventures = byBucket.Ventures;
  const pension = byBucket.Pension;
  const totalOtherAssets = realEstate + vehicles + ventures + pension;
  const totalAssets = totalLiquidity + totalHoldings + totalOtherAssets;
  const totalLiabilities = byBucket.Liabilities;
  const totalNetWorth = totalAssets - totalLiabilities;

  const byPortfolioGroup: PortfolioGroupTotal[] = Array.from(
    portfolioGroupMap.entries(),
  )
    .map(([portfolioGroup, data]) => ({
      portfolioGroup,
      value: data.value,
      pctOfHoldings: totalHoldings > 0 ? (data.value / totalHoldings) * 100 : 0,
      holdingCount: data.count,
    }))
    .sort((a, b) => b.value - a.value || a.portfolioGroup.localeCompare(b.portfolioGroup));

  const byAssetClass: AssetClassTotal[] = Array.from(assetClassMap.entries())
    .map(([assetClass, data]) => ({
      assetClass,
      value: data.value,
      pctOfHoldings: totalHoldings > 0 ? (data.value / totalHoldings) * 100 : 0,
      holdingCount: data.count,
    }))
    .sort((a, b) => b.value - a.value || a.assetClass.localeCompare(b.assetClass));

  return {
    yearMonth: yearMonth ?? null,
    cashAndBank,
    savings,
    totalLiquidity,
    realEstate,
    vehicles,
    ventures,
    pension,
    totalOtherAssets,
    totalHoldings,
    totalAssets,
    totalLiabilities,
    totalNetWorth,
    byBucket,
    byPortfolioGroup,
    byAssetClass,
    accountItems,
    holdingItems,
  };
}

/**
 * Computes per-card and aggregate Credit Utilization (`balance / creditLimit`)
 * for active `credit_card` accounts with `metadata.creditLimit > 0`.
 */
export function computeCreditUtilization(
  accounts: readonly Account[],
  accountSnapshots: readonly AccountSnapshot[],
  yearMonth?: string,
  options?: {
    activeAtYearMonth?: string;
    includeRetired?: boolean;
  },
): CreditUtilizationSummary {
  const activeAtYearMonth = options?.activeAtYearMonth;
  const includeRetired = options?.includeRetired ?? false;
  const effectiveYm = activeAtYearMonth ?? yearMonth;

  const creditCards = accounts.filter(
    (a) =>
      a.deleted_at_ms === null &&
      a.is_archived === 0 &&
      a.group_type === 'credit_card' &&
      (!effectiveYm ||
        includeRetired ||
        isEntityActiveInMonth(a.metadata_json, effectiveYm)),
  );

  const snapByAccount = new Map<string, AccountSnapshot>();
  for (let i = 0; i < accountSnapshots.length; i++) {
    const snap = accountSnapshots[i];
    if (snap.deleted_at_ms !== null) continue;
    if (yearMonth !== undefined) {
      if (snap.year_month === yearMonth) {
        snapByAccount.set(snap.account_id, snap);
      }
    } else {
      if (activeAtYearMonth !== undefined && snap.year_month > activeAtYearMonth) {
        continue;
      }
      const prev = snapByAccount.get(snap.account_id);
      if (!prev || snap.year_month > prev.year_month) {
        snapByAccount.set(snap.account_id, snap);
      }
    }
  }

  const cards: CreditCardUtilizationItem[] = [];
  let totalBalance = 0;
  let totalCreditLimit = 0;

  for (let i = 0; i < creditCards.length; i++) {
    const account = creditCards[i];
    const meta = parseAccountMetadata(account.metadata_json);
    const creditLimit = Number(meta.creditLimit ?? 0);
    if (!Number.isFinite(creditLimit) || creditLimit <= 0) continue;

    const snap = snapByAccount.get(account.id);
    const balance = Math.max(0, Math.abs(snap ? snap.balance : 0));
    const utilization = balance / creditLimit;

    totalBalance += balance;
    totalCreditLimit += creditLimit;

    cards.push({
      account,
      balance,
      creditLimit,
      utilization,
      utilizationPct: utilization * 100,
      yearMonth: snap ? snap.year_month : null,
    });
  }

  cards.sort((a, b) => b.utilization - a.utilization || a.account.name.localeCompare(b.account.name));

  const aggregateUtilization =
    totalCreditLimit > 0 ? totalBalance / totalCreditLimit : 0;

  return {
    cards,
    totalBalance,
    totalCreditLimit,
    aggregateUtilization,
    aggregateUtilizationPct: aggregateUtilization * 100,
  };
}
