import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
} from 'lucide-react';
import {
  addMonthsToYearMonth,
  buildNetWorthTimeline,
  type NetWorthTimelinePoint,
} from '../domain/analytics';
import {
  isEntityActiveInMonth,
  isEntityActiveInYear,
  parseLifecycleMeta,
} from '../domain/wealth';
import {
  LIABILITY_GROUP_TYPES,
  type Account,
  type AccountSnapshot,
  type Holding,
  type HoldingSnapshot,
  type MonthlySnapshot,
  type Transaction,
} from '../types/models';
import {
  BottomSheetOrModal,
  Card,
  FilterChip,
  PillBadge,
  TabularAmount,
} from '../components/ui';
import {
  AddAccountModal,
  AddEtfModal,
  RetireEntityModal,
  type AddAccountPayload,
  type AddEtfPayload,
  type RetireEntityTarget,
} from '../components/forms';

export interface SnapshotsMatrixScreenProps {
  accounts: readonly Account[];
  holdings: readonly Holding[];
  monthlySnapshots: readonly MonthlySnapshot[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  etfSnapshots?: readonly HoldingSnapshot[];
  transactions: readonly Transaction[];
  currency?: string;
  onSaveAccountSnapshot: (
    yearMonth: string,
    accountId: string,
    balance: number,
  ) => Promise<void> | void;
  onSaveEtfSnapshot: (
    yearMonth: string,
    holdingId: string,
    shares: number,
    unitPrice: number,
    totalValue?: number,
  ) => Promise<void> | void;
  onSaveBatchCheckIn?: (payload: {
    yearMonth: string;
    accounts: { accountId: string; balance: number }[];
    etfs: { holdingId: string; shares: number; unitPrice: number }[];
  }) => Promise<void> | void;
  onAddAccount: (payload: AddAccountPayload) => Promise<void> | void;
  onAddEtf: (payload: AddEtfPayload) => Promise<void> | void;
  onUpdateAccountMetadata?: (
    accountId: string,
    metadataJson: string,
  ) => Promise<void> | void;
  onUpdateHoldingMetadata?: (
    holdingId: string,
    metadataJson: string,
  ) => Promise<void> | void;
}

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const CASH_SAVINGS_GROUPS = new Set(['cash_liquidity', 'savings', 'cash_on_hand']);
const OTHER_ASSET_GROUPS = new Set(['real_estate', 'vehicle', 'venture', 'pension']);

function getCurrentYearMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function isLiabilityAccount(acc: Account): boolean {
  return acc.is_liability === 1 || LIABILITY_GROUP_TYPES.has(acc.group_type);
}

export const SnapshotsMatrixScreen: React.FC<SnapshotsMatrixScreenProps> = ({
  accounts,
  holdings,
  monthlySnapshots,
  accountSnapshots,
  holdingSnapshots,
  etfSnapshots,
  transactions,
  currency = '€',
  onSaveAccountSnapshot,
  onSaveEtfSnapshot,
  onSaveBatchCheckIn,
  onAddAccount,
  onAddEtf,
  onUpdateAccountMetadata,
  onUpdateHoldingMetadata,
}) => {
  const resolvedHoldingSnapshots = holdingSnapshots ?? etfSnapshots ?? [];
  const currentYm = getCurrentYearMonth();
  const currentYear = Number(currentYm.slice(0, 4));
  const [showRetired, setShowRetired] = useState(false);
  const [retireTarget, setRetireTarget] = useState<RetireEntityTarget | null>(null);

  const availableYears = useMemo(() => {
    const set = new Set<number>([2023, 2024, 2025, 2026, 2027, currentYear]);
    for (const s of monthlySnapshots) {
      if (s.deleted_at_ms === null) {
        const y = Number(s.year_month.slice(0, 4));
        if (Number.isFinite(y)) set.add(y);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [monthlySnapshots, currentYear]);

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [addEtfOpen, setAddEtfOpen] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Desktop inline edit state for Account cell
  const [editingAccCell, setEditingAccCell] = useState<{
    yearMonth: string;
    accountId: string;
    value: string;
  } | null>(null);

  // Desktop modal/popover edit state for Holding cell (shares + price)
  const [editingEtfCell, setEditingEtfCell] = useState<{
    yearMonth: string;
    holding: Holding;
    shares: string;
    unitPrice: string;
  } | null>(null);

  // Mobile Check-In state
  const [mobileMonth, setMobileMonth] = useState<string>(currentYm);
  const [mobileAccDraft, setMobileAccDraft] = useState<Record<string, string>>({});
  const [mobileEtfDraft, setMobileEtfDraft] = useState<
    Record<string, { shares: string; unitPrice: string }>
  >({});
  const [savingMobile, setSavingMobile] = useState(false);
  const [mobileSavedBanner, setMobileSavedBanner] = useState(false);
  const [desktopCheckInOpen, setDesktopCheckInOpen] = useState(false);

  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.deleted_at_ms === null && a.is_archived === 0),
    [accounts],
  );
  const activeHoldings = useMemo(
    () => holdings.filter((h) => h.deleted_at_ms === null && h.is_archived === 0),
    [holdings],
  );

  const nonZeroAccInYearSet = useMemo(() => {
    const prefix = `${selectedYear}-`;
    const set = new Set<string>();
    for (const s of accountSnapshots) {
      if (s.deleted_at_ms === null && s.year_month.startsWith(prefix) && s.balance !== 0) {
        set.add(s.account_id);
      }
    }
    return set;
  }, [accountSnapshots, selectedYear]);

  const nonZeroHoldingInYearSet = useMemo(() => {
    const prefix = `${selectedYear}-`;
    const set = new Set<string>();
    for (const s of resolvedHoldingSnapshots) {
      if (
        s.deleted_at_ms === null &&
        s.year_month.startsWith(prefix) &&
        s.shares * s.unit_price !== 0
      ) {
        set.add(s.holding_id);
      }
    }
    return set;
  }, [resolvedHoldingSnapshots, selectedYear]);

  const retiredCount = useMemo(() => {
    let count = 0;
    for (const a of activeAccounts) {
      if (!isEntityActiveInYear(a.metadata_json, selectedYear) && !nonZeroAccInYearSet.has(a.id)) {
        count++;
      }
    }
    for (const h of activeHoldings) {
      if (!isEntityActiveInYear(h.metadata_json, selectedYear) && !nonZeroHoldingInYearSet.has(h.id)) {
        count++;
      }
    }
    return count;
  }, [activeAccounts, activeHoldings, selectedYear, nonZeroAccInYearSet, nonZeroHoldingInYearSet]);

  const visibleDesktopAccounts = useMemo(
    () =>
      activeAccounts.filter(
        (a) =>
          showRetired ||
          isEntityActiveInYear(a.metadata_json, selectedYear) ||
          nonZeroAccInYearSet.has(a.id),
      ),
    [activeAccounts, showRetired, selectedYear, nonZeroAccInYearSet],
  );

  const visibleDesktopHoldings = useMemo(
    () =>
      activeHoldings.filter(
        (h) =>
          showRetired ||
          isEntityActiveInYear(h.metadata_json, selectedYear) ||
          nonZeroHoldingInYearSet.has(h.id),
      ),
    [activeHoldings, showRetired, selectedYear, nonZeroHoldingInYearSet],
  );

  const cashSavingsAccounts = useMemo(
    () =>
      visibleDesktopAccounts.filter(
        (a) => !isLiabilityAccount(a) && CASH_SAVINGS_GROUPS.has(a.group_type),
      ),
    [visibleDesktopAccounts],
  );

  const assetAccounts = useMemo(
    () =>
      visibleDesktopAccounts.filter(
        (a) => !isLiabilityAccount(a) && OTHER_ASSET_GROUPS.has(a.group_type),
      ),
    [visibleDesktopAccounts],
  );

  const liabilityAccounts = useMemo(
    () => visibleDesktopAccounts.filter((a) => isLiabilityAccount(a)),
    [visibleDesktopAccounts],
  );

  const holdingsByPortfolio = useMemo(() => {
    const groups = new Map<string, Holding[]>();
    for (const h of visibleDesktopHoldings) {
      const groupName = h.portfolio_group?.trim() || 'Core Portfolio';
      const list = groups.get(groupName) ?? [];
      list.push(h);
      groups.set(groupName, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [visibleDesktopHoldings]);

  const existingPortfolioGroups = useMemo(
    () => holdingsByPortfolio.map(([name]) => name),
    [holdingsByPortfolio],
  );

  const timeline = useMemo(
    () =>
      buildNetWorthTimeline(monthlySnapshots, transactions, {
        accounts,
        holdings,
        accountSnapshots,
        holdingSnapshots: resolvedHoldingSnapshots,
      }),
    [monthlySnapshots, transactions, accounts, holdings, accountSnapshots, resolvedHoldingSnapshots],
  );

  const timelineByYm = useMemo(() => {
    const map = new Map<string, NetWorthTimelinePoint>();
    for (const p of timeline) {
      map.set(p.yearMonth, p);
    }
    return map;
  }, [timeline]);

  const accSnapMap = useMemo(() => {
    const map = new Map<string, AccountSnapshot>();
    for (const s of accountSnapshots) {
      if (s.deleted_at_ms === null) {
        map.set(`${s.year_month}:${s.account_id}`, s);
      }
    }
    return map;
  }, [accountSnapshots]);

  const holdingSnapMap = useMemo(() => {
    const map = new Map<string, HoldingSnapshot>();
    for (const s of resolvedHoldingSnapshots) {
      if (s.deleted_at_ms === null) {
        map.set(`${s.year_month}:${s.holding_id}`, s);
      }
    }
    return map;
  }, [resolvedHoldingSnapshots]);

  // Columns for selectedYear: Prior Dec + 12 months
  const yearColumns = useMemo(() => {
    const priorDec = `${selectedYear - 1}-12`;
    const cols: { key: string; label: string; isPrior: boolean }[] = [
      { key: priorDec, label: `Dec ${String(selectedYear - 1).slice(2)}`, isPrior: true },
    ];
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      cols.push({
        key: `${selectedYear}-${mm}`,
        label: MONTH_LABELS[m - 1],
        isPrior: false,
      });
    }
    return cols;
  }, [selectedYear]);

  // Pre-fill mobile drafts when mobileMonth or snapshots change
  useEffect(() => {
    const prevYm = addMonthsToYearMonth(mobileMonth, -1);
    const nextAcc: Record<string, string> = {};
    for (const acc of activeAccounts) {
      const curr = accSnapMap.get(`${mobileMonth}:${acc.id}`);
      const prev = accSnapMap.get(`${prevYm}:${acc.id}`);
      const val = curr ? curr.balance : prev ? prev.balance : 0;
      nextAcc[acc.id] = String(val);
    }
    setMobileAccDraft(nextAcc);

    const nextEtf: Record<string, { shares: string; unitPrice: string }> = {};
    for (const h of activeHoldings) {
      const curr = holdingSnapMap.get(`${mobileMonth}:${h.id}`);
      const prev = holdingSnapMap.get(`${prevYm}:${h.id}`);
      const shares = curr ? curr.shares : prev ? prev.shares : 0;
      const price = curr ? curr.unit_price : prev ? prev.unit_price : 0;
      nextEtf[h.id] = {
        shares: String(shares),
        unitPrice: String(price),
      };
    }
    setMobileEtfDraft(nextEtf);
    setMobileSavedBanner(false);
  }, [mobileMonth, activeAccounts, activeHoldings, accSnapMap, holdingSnapMap]);

  const handlePrefillFromPrevMonth = () => {
    const prevYm = addMonthsToYearMonth(mobileMonth, -1);
    const nextAcc: Record<string, string> = {};
    for (const acc of activeAccounts) {
      const prev = accSnapMap.get(`${prevYm}:${acc.id}`);
      nextAcc[acc.id] = String(prev ? prev.balance : 0);
    }
    setMobileAccDraft(nextAcc);

    const nextEtf: Record<string, { shares: string; unitPrice: string }> = {};
    for (const h of activeHoldings) {
      const prev = holdingSnapMap.get(`${prevYm}:${h.id}`);
      nextEtf[h.id] = {
        shares: String(prev ? prev.shares : 0),
        unitPrice: String(prev ? prev.unit_price : 0),
      };
    }
    setMobileEtfDraft(nextEtf);
  };

  const mobileTotals = useMemo(() => {
    let cashAndSavings = 0;
    for (const acc of cashSavingsAccounts) {
      cashAndSavings += Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0;
    }
    let otherAssets = 0;
    for (const acc of assetAccounts) {
      otherAssets += Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0;
    }
    let liabilities = 0;
    for (const acc of liabilityAccounts) {
      liabilities += Math.abs(Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0);
    }
    let portfolios = 0;
    for (const h of activeHoldings) {
      const d = mobileEtfDraft[h.id];
      const sh = Number.parseFloat(d?.shares || '0') || 0;
      const pr = Number.parseFloat(d?.unitPrice || '0') || 0;
      portfolios += sh * pr;
    }
    return {
      cashAndSavings,
      portfolios,
      otherAssets,
      liabilities,
      nw: cashAndSavings + portfolios + otherAssets - liabilities,
    };
  }, [
    cashSavingsAccounts,
    assetAccounts,
    liabilityAccounts,
    activeHoldings,
    mobileAccDraft,
    mobileEtfDraft,
  ]);

  const handleSaveMobileCheckIn = async () => {
    setSavingMobile(true);
    try {
      const accPayload = activeAccounts.map((acc) => ({
        accountId: acc.id,
        balance: Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0,
      }));
      const etfPayload = activeHoldings.map((h) => {
        const d = mobileEtfDraft[h.id];
        return {
          holdingId: h.id,
          shares: Number.parseFloat(d?.shares || '0') || 0,
          unitPrice: Number.parseFloat(d?.unitPrice || '0') || 0,
        };
      });

      if (onSaveBatchCheckIn) {
        await onSaveBatchCheckIn({
          yearMonth: mobileMonth,
          accounts: accPayload,
          etfs: etfPayload,
        });
      } else {
        for (const a of accPayload) {
          await onSaveAccountSnapshot(mobileMonth, a.accountId, a.balance);
        }
        for (const e of etfPayload) {
          await onSaveEtfSnapshot(
            mobileMonth,
            e.holdingId,
            e.shares,
            e.unitPrice,
            e.shares * e.unitPrice,
          );
        }
      }
      setMobileSavedBanner(true);
    } finally {
      setSavingMobile(false);
    }
  };

  const commitAccCell = async () => {
    if (!editingAccCell) return;
    const val = Number.parseFloat(editingAccCell.value);
    const { yearMonth, accountId } = editingAccCell;
    setEditingAccCell(null);
    if (Number.isFinite(val)) {
      await onSaveAccountSnapshot(yearMonth, accountId, val);
    }
  };

  const commitEtfCell = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEtfCell) return;
    const sh = Number.parseFloat(editingEtfCell.shares) || 0;
    const pr = Number.parseFloat(editingEtfCell.unitPrice) || 0;
    const { yearMonth, holding } = editingEtfCell;
    setEditingEtfCell(null);
    await onSaveEtfSnapshot(yearMonth, holding.id, sh, pr, sh * pr);
  };

  // Helper to compute Avg across the 12 months of selectedYear
  const monthKeysOnly = yearColumns.slice(1).map((c) => c.key);

  const avgForMetric = (
    getter: (p: NetWorthTimelinePoint) => number | null,
  ): number | null => {
    const vals: number[] = [];
    for (const ym of monthKeysOnly) {
      const p = timelineByYm.get(ym);
      if (p) {
        const v = getter(p);
        if (v !== null && Number.isFinite(v)) vals.push(v);
      }
    }
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };

  const renderDesktopAccountRows = (list: readonly Account[], isLiability = false) =>
    list.map((acc) => (
      <tr key={acc.id} className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
        <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-2 font-medium border-r border-black/[0.06] dark:border-white/[0.08] truncate max-w-[180px]">
          <span className={isLiability ? 'text-coral' : undefined}>{acc.name}</span>
        </td>
        {yearColumns.map((col) => {
          const snap = accSnapMap.get(`${col.key}:${acc.id}`);
          const isEditing =
            editingAccCell?.yearMonth === col.key &&
            editingAccCell?.accountId === acc.id;
          return (
            <td
              key={col.key}
              onClick={() => {
                if (!isEditing) {
                  setEditingAccCell({
                    yearMonth: col.key,
                    accountId: acc.id,
                    value: String(snap?.balance ?? 0),
                  });
                }
              }}
              className="group px-1.5 py-1 text-right tabular-nums cursor-pointer"
            >
              {isEditing ? (
                <input
                  type="number"
                  step="any"
                  autoFocus
                  value={editingAccCell.value}
                  onChange={(e) =>
                    setEditingAccCell({
                      ...editingAccCell,
                      value: e.target.value,
                    })
                  }
                  onBlur={commitAccCell}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitAccCell();
                    if (e.key === 'Escape') setEditingAccCell(null);
                  }}
                  className="w-20 text-right rounded-md px-1.5 py-0.5 bg-surface-light dark:bg-surface-dark border border-sage-mint focus:outline-none tabular-nums"
                />
              ) : (
                <div className="inline-flex items-center justify-end gap-1 w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-surface-muted-light/45 dark:bg-surface-muted-dark/55 px-2 py-1 group-hover:border-sage-mint/60 group-hover:bg-sage-mint/[0.08] transition-colors">
                  <Pencil className="w-2.5 h-2.5 opacity-0 group-hover:opacity-75 text-sage-mint shrink-0 transition-opacity" />
                  {snap ? (
                    <TabularAmount
                      amount={isLiability ? -Math.abs(snap.balance) : snap.balance}
                      currency={currency}
                      decimals={0}
                      className={isLiability ? 'text-coral' : undefined}
                    />
                  ) : (
                    <span className="text-ink-muted-light/50 dark:text-ink-muted-dark/50 group-hover:text-sage-mint font-medium">
                      +
                    </span>
                  )}
                </div>
              )}
            </td>
          );
        })}
        <td className="px-3 py-2 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08] cursor-default">
          {(() => {
            const vals = monthKeysOnly
              .map((ym) => accSnapMap.get(`${ym}:${acc.id}`)?.balance)
              .filter((v): v is number => v !== undefined);
            if (vals.length === 0) return '—';
            const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
            return (
              <TabularAmount
                amount={isLiability ? -Math.abs(avg) : avg}
                currency={currency}
                decimals={0}
                className={isLiability ? 'text-coral' : undefined}
              />
            );
          })()}
        </td>
      </tr>
    ));

  const renderDesktopHoldingRows = (list: readonly Holding[]) =>
    list.map((h) => (
      <tr key={h.id} className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
        <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-2 font-medium border-r border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span>{h.symbol}</span>
              <span className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                {h.asset_class}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setRetireTarget({ kind: 'holding', holding: h })}
              title="Lifecycle / Retire"
              aria-label={`Lifecycle for ${h.symbol}`}
              className="p-1 rounded-md text-ink-muted-light/60 dark:text-ink-muted-dark/60 hover:text-pine dark:hover:text-pine-light hover:bg-black/5 dark:hover:bg-white/5 shrink-0 transition-colors"
            >
              <Archive className="w-3 h-3" />
            </button>
          </div>
        </td>
        {yearColumns.map((col) => {
          const snap = holdingSnapMap.get(`${col.key}:${h.id}`);
          const snapValue = snap ? snap.shares * snap.unit_price : null;
          const activeInCol = isEntityActiveInMonth(h.metadata_json, col.key);
          if (!activeInCol && !snap) {
            return (
              <td
                key={col.key}
                title={`Inactive in ${col.key}`}
                className="px-1.5 py-1 text-right tabular-nums opacity-40 text-ink-muted-light dark:text-ink-muted-dark select-none cursor-default"
              >
                —
              </td>
            );
          }
          return (
            <td
              key={col.key}
              onClick={() =>
                setEditingEtfCell({
                  yearMonth: col.key,
                  holding: h,
                  shares: String(snap?.shares ?? 0),
                  unitPrice: String(snap?.unit_price ?? 0),
                })
              }
              className="group px-1.5 py-1 text-right tabular-nums cursor-pointer"
              title="Click to edit shares & price"
            >
              <div className="inline-flex items-center justify-end gap-1 w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-surface-muted-light/45 dark:bg-surface-muted-dark/55 px-2 py-1 group-hover:border-sage-mint/60 group-hover:bg-sage-mint/[0.08] transition-colors">
                <Pencil className="w-2.5 h-2.5 opacity-0 group-hover:opacity-75 text-sage-mint shrink-0 transition-opacity" />
                {snapValue !== null ? (
                  <TabularAmount
                    amount={snapValue}
                    currency={currency}
                    decimals={0}
                  />
                ) : (
                  <span className="text-ink-muted-light/50 dark:text-ink-muted-dark/50 group-hover:text-sage-mint font-medium">
                    +
                  </span>
                )}
              </div>
            </td>
          );
        })}
        <td className="px-3 py-2 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08] cursor-default">
          {(() => {
            const vals = monthKeysOnly
              .map((ym) => {
                const s = holdingSnapMap.get(`${ym}:${h.id}`);
                return s ? s.shares * s.unit_price : undefined;
              })
              .filter((v): v is number => v !== undefined);
            if (vals.length === 0) return '—';
            const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
            return <TabularAmount amount={avg} currency={currency} decimals={0} />;
          })()}
        </td>
      </tr>
    ));

  const renderSectionHeaderRow = (
    sectionKey: string,
    label: string,
    count: number,
    tone: 'default' | 'coral' = 'default',
  ) => {
    const isCollapsed = Boolean(collapsedSections[sectionKey]);
    return (
      <tr
        key={`sec-${sectionKey}`}
        onClick={() => toggleSection(sectionKey)}
        className="bg-surface-muted-light/55 dark:bg-surface-muted-dark/55 cursor-pointer hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark transition-colors"
      >
        <td
          colSpan={yearColumns.length + 2}
          className={[
            'px-3 py-2 font-semibold text-xs',
            tone === 'coral'
              ? 'text-coral'
              : 'text-ink-muted-light dark:text-ink-muted-dark',
          ].join(' ')}
        >
          <span className="inline-flex items-center gap-1.5">
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            <span>{label}</span>
            <span className="opacity-70">({count})</span>
          </span>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-4" data-testid="snapshots-screen">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">
            Net Worth Snapshots
          </h1>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            Track monthly cash, portfolios, assets &amp; liabilities
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAddAccountOpen(true)}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Account / Asset</span>
          </button>
          <button
            type="button"
            onClick={() => setAddEtfOpen(true)}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Holding</span>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* DESKTOP (>= 1024px): Spreadsheet Year Matrix                         */}
      {/* ===================================================================== */}
      <div className="hidden lg:block space-y-3" data-testid="desktop-year-matrix">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5">
              {availableYears.map((yr) => (
                <FilterChip
                  key={yr}
                  label={String(yr)}
                  selected={selectedYear === yr}
                  onClick={() => setSelectedYear(yr)}
                />
              ))}
              <FilterChip
                data-testid="toggle-show-retired"
                label={
                  showRetired
                    ? `Showing retired (${retiredCount})`
                    : `Retired hidden (${retiredCount})`
                }
                selected={showRetired}
                onClick={() => setShowRetired((v) => !v)}
              />
            </div>

            <div className="hidden xl:flex items-center gap-3 pl-2 border-l border-black/[0.08] dark:border-white/[0.1] text-[11px] text-ink-muted-light dark:text-ink-muted-dark whitespace-nowrap">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block w-4 h-3 rounded bg-surface-muted-light/60 dark:bg-surface-muted-dark/60" />
                <span>Auto-calculated</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex items-center justify-center w-4 h-3 rounded border border-black/[0.12] dark:border-white/[0.14] bg-surface-muted-light/45 dark:bg-surface-muted-dark/55">
                  <Pencil className="w-2 h-2 text-sage-mint" />
                </span>
                <span>Editable cell</span>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDesktopCheckInOpen(true)}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold bg-sage-mint text-white shadow-sm hover:opacity-95 active:scale-95 transition-all cursor-pointer"
          >
            Update Month ({mobileMonth})
          </button>
        </div>

        <Card padding="none" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-black/[0.06] dark:border-white/[0.08] bg-surface-muted-light/70 dark:bg-surface-muted-dark/70">
                  <th className="sticky left-0 z-10 bg-surface-muted-light dark:bg-surface-muted-dark text-left px-3 py-2.5 font-semibold min-w-[170px] border-r border-black/[0.06] dark:border-white/[0.08]">
                    {selectedYear} Matrix
                  </th>
                  {yearColumns.map((col) => (
                    <th
                      key={col.key}
                      className={[
                        'px-2.5 py-2.5 text-right font-medium whitespace-nowrap min-w-[78px]',
                        col.isPrior
                          ? 'text-ink-muted-light dark:text-ink-muted-dark bg-black/[0.02] dark:bg-white/[0.02]'
                          : '',
                      ].join(' ')}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMonth(col.key);
                          setDesktopCheckInOpen(true);
                        }}
                        title={`Open guided check-in for ${col.key}`}
                        className="hover:text-sage-mint hover:underline cursor-pointer"
                      >
                        {col.label}
                      </button>
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap min-w-[84px] border-l border-black/[0.06] dark:border-white/[0.08]">
                    Avg
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
                {/* Computed Summary Rows */}
                <tr className="bg-sage-mint/[0.06] dark:bg-sage-mint/[0.09] font-semibold">
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-2 border-r border-black/[0.06] dark:border-white/[0.08]">
                    Net Worth
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-2 text-right tabular-nums">
                        {p ? (
                          <TabularAmount
                            amount={p.totalNetWorth}
                            currency={currency}
                            decimals={0}
                          />
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.totalNetWorth);
                      return avg !== null ? (
                        <TabularAmount amount={avg} currency={currency} decimals={0} />
                      ) : (
                        '—'
                      );
                    })()}
                  </td>
                </tr>

                <tr>
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 text-ink-muted-light dark:text-ink-muted-dark border-r border-black/[0.06] dark:border-white/[0.08]">
                    NW Change
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                        {p && p.momChange !== null ? (
                          <TabularAmount
                            amount={p.momChange}
                            currency={currency}
                            decimals={0}
                            showSign
                            colorize
                          />
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.momChange);
                      return avg !== null ? (
                        <TabularAmount
                          amount={avg}
                          currency={currency}
                          decimals={0}
                          showSign
                          colorize
                        />
                      ) : (
                        '—'
                      );
                    })()}
                  </td>
                </tr>

                <tr>
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 text-ink-muted-light dark:text-ink-muted-dark border-r border-black/[0.06] dark:border-white/[0.08]">
                    Change %
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    const pct = p?.momChangePct ?? null;
                    return (
                      <td
                        key={col.key}
                        className={[
                          'px-2.5 py-1.5 text-right tabular-nums',
                          pct !== null
                            ? pct >= 0
                              ? 'text-sage-mint'
                              : 'text-coral'
                            : 'opacity-30',
                        ].join(' ')}
                      >
                        {pct !== null ? `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%` : '—'}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.momChangePct);
                      return avg !== null
                        ? `${avg >= 0 ? '+' : ''}${avg.toFixed(1)}%`
                        : '—';
                    })()}
                  </td>
                </tr>

                <tr>
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 font-medium border-r border-black/[0.06] dark:border-white/[0.08]">
                    Portfolios
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                        {p ? (
                          <TabularAmount
                            amount={p.totalStocks}
                            currency={currency}
                            decimals={0}
                          />
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.totalStocks);
                      return avg !== null ? (
                        <TabularAmount amount={avg} currency={currency} decimals={0} />
                      ) : (
                        '—'
                      );
                    })()}
                  </td>
                </tr>

                <tr>
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 font-medium border-r border-black/[0.06] dark:border-white/[0.08]">
                    Cash &amp; Savings
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                        {p ? (
                          <TabularAmount
                            amount={p.totalLiquidity}
                            currency={currency}
                            decimals={0}
                          />
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.totalLiquidity);
                      return avg !== null ? (
                        <TabularAmount amount={avg} currency={currency} decimals={0} />
                      ) : (
                        '—'
                      );
                    })()}
                  </td>
                </tr>

                {assetAccounts.length > 0 && (
                  <tr>
                    <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 font-medium border-r border-black/[0.06] dark:border-white/[0.08]">
                      Assets
                    </td>
                    {yearColumns.map((col) => {
                      const p = timelineByYm.get(col.key);
                      return (
                        <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                          {p ? (
                            <TabularAmount
                              amount={p.totalOtherAssets}
                              currency={currency}
                              decimals={0}
                            />
                          ) : (
                            <span className="opacity-30">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                      {(() => {
                        const avg = avgForMetric((p) => p.totalOtherAssets);
                        return avg !== null ? (
                          <TabularAmount amount={avg} currency={currency} decimals={0} />
                        ) : (
                          '—'
                        );
                      })()}
                    </td>
                  </tr>
                )}

                {liabilityAccounts.length > 0 && (
                  <tr>
                    <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 font-medium text-coral border-r border-black/[0.06] dark:border-white/[0.08]">
                      Liabilities
                    </td>
                    {yearColumns.map((col) => {
                      const p = timelineByYm.get(col.key);
                      return (
                        <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                          {p ? (
                            <TabularAmount
                              amount={-Math.abs(p.totalLiabilities)}
                              currency={currency}
                              decimals={0}
                              className="text-coral"
                            />
                          ) : (
                            <span className="opacity-30">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                      {(() => {
                        const avg = avgForMetric((p) => p.totalLiabilities);
                        return avg !== null ? (
                          <TabularAmount
                            amount={-Math.abs(avg)}
                            currency={currency}
                            decimals={0}
                            className="text-coral"
                          />
                        ) : (
                          '—'
                        );
                      })()}
                    </td>
                  </tr>
                )}

                {/* Cashflow Summary Rows */}
                <tr>
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 text-sage-mint font-medium border-r border-black/[0.06] dark:border-white/[0.08]">
                    Income
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                        {p && p.income > 0 ? (
                          <TabularAmount
                            amount={p.income}
                            currency={currency}
                            decimals={0}
                          />
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.income);
                      return avg !== null ? (
                        <TabularAmount amount={avg} currency={currency} decimals={0} />
                      ) : (
                        '—'
                      );
                    })()}
                  </td>
                </tr>

                <tr>
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 text-coral font-medium border-r border-black/[0.06] dark:border-white/[0.08]">
                    Expenses
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                        {p && p.expenses > 0 ? (
                          <TabularAmount
                            amount={p.expenses}
                            currency={currency}
                            decimals={0}
                          />
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.expenses);
                      return avg !== null ? (
                        <TabularAmount amount={avg} currency={currency} decimals={0} />
                      ) : (
                        '—'
                      );
                    })()}
                  </td>
                </tr>

                <tr>
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 font-medium border-r border-black/[0.06] dark:border-white/[0.08]">
                    Saving
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums">
                        {p && (p.income > 0 || p.expenses > 0) ? (
                          <TabularAmount
                            amount={p.savings}
                            currency={currency}
                            decimals={0}
                            showSign
                            colorize
                          />
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.savings);
                      return avg !== null ? (
                        <TabularAmount
                          amount={avg}
                          currency={currency}
                          decimals={0}
                          showSign
                          colorize
                        />
                      ) : (
                        '—'
                      );
                    })()}
                  </td>
                </tr>

                <tr className="border-b-2 border-black/[0.08] dark:border-white/[0.1] cursor-default">
                  <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-1.5 text-ink-muted-light dark:text-ink-muted-dark border-r border-black/[0.06] dark:border-white/[0.08]">
                    Saving %
                  </td>
                  {yearColumns.map((col) => {
                    const p = timelineByYm.get(col.key);
                    return (
                      <td key={col.key} className="px-2.5 py-1.5 text-right tabular-nums cursor-default">
                        {p && p.income > 0 ? (
                          <span>{p.savingsRatePct.toFixed(0)}%</span>
                        ) : (
                          <span className="opacity-30">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08] cursor-default">
                    {(() => {
                      const avg = avgForMetric((p) =>
                        p.income > 0 ? p.savingsRatePct : null,
                      );
                      return avg !== null ? `${avg.toFixed(0)}%` : '—';
                    })()}
                  </td>
                </tr>

                {/* Section 1: Cash & Savings */}
                {renderSectionHeaderRow('cash_savings', 'Cash & Savings', cashSavingsAccounts.length)}
                {!collapsedSections['cash_savings'] &&
                  (cashSavingsAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={yearColumns.length + 2} className="px-3 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => setAddAccountOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint/12 text-sage-mint hover:bg-sage-mint/20 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add cash or savings account</span>
                        </button>
                      </td>
                    </tr>
                  ) : (
                    renderDesktopAccountRows(cashSavingsAccounts)
                  ))}

                {/* Section 2: Per-Portfolio Holdings */}
                {holdingsByPortfolio.length === 0 ? (
                  <>
                    {renderSectionHeaderRow('portfolio_empty', 'Portfolios', 0)}
                    {!collapsedSections['portfolio_empty'] && (
                      <tr>
                        <td colSpan={yearColumns.length + 2} className="px-3 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => setAddEtfOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint/12 text-sage-mint hover:bg-sage-mint/20 transition-colors cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add your first holding</span>
                          </button>
                        </td>
                      </tr>
                    )}
                  </>
                ) : (
                  holdingsByPortfolio.map(([groupName, groupHoldings]) => {
                    const secKey = `portfolio:${groupName}`;
                    return (
                      <React.Fragment key={secKey}>
                        {renderSectionHeaderRow(secKey, groupName, groupHoldings.length)}
                        {!collapsedSections[secKey] && renderDesktopHoldingRows(groupHoldings)}
                      </React.Fragment>
                    );
                  })
                )}

                {/* Section 3: Other Assets (Real Estate, Vehicles, Ventures, Pension) */}
                {assetAccounts.length > 0 && (
                  <>
                    {renderSectionHeaderRow('assets', 'Assets', assetAccounts.length)}
                    {!collapsedSections['assets'] && renderDesktopAccountRows(assetAccounts)}
                  </>
                )}

                {/* Section 4: Liabilities (Loans, Credit Cards) */}
                {liabilityAccounts.length > 0 && (
                  <>
                    {renderSectionHeaderRow('liabilities', 'Liabilities', liabilityAccounts.length, 'coral')}
                    {!collapsedSections['liabilities'] &&
                      renderDesktopAccountRows(liabilityAccounts, true)}
                  </>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* ===================================================================== */}
      {/* MOBILE (< 1024px): Monthly Check-In Card Flow                         */}
      {/* ===================================================================== */}
      <div className="lg:hidden space-y-4" data-testid="mobile-monthly-checkin">
        <Card padding="md">
          <div className="flex items-center justify-between gap-2 mb-3">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setMobileMonth((m) => addMonthsToYearMonth(m, -1))}
              className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="text-center">
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Monthly Check-In
              </p>
              <p className="text-base font-semibold tabular-nums">{mobileMonth}</p>
            </div>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setMobileMonth((m) => addMonthsToYearMonth(m, 1))}
              className="p-2 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
            <div>
              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Cash &amp; Savings
              </span>
              <TabularAmount
                amount={mobileTotals.cashAndSavings}
                currency={currency}
                decimals={0}
                className="block text-sm font-semibold mt-0.5"
              />
            </div>
            <div>
              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Portfolios
              </span>
              <TabularAmount
                amount={mobileTotals.portfolios}
                currency={currency}
                decimals={0}
                className="block text-sm font-semibold mt-0.5"
              />
            </div>
            {mobileTotals.liabilities > 0 ? (
              <div>
                <span className="text-[11px] text-coral">Liabilities</span>
                <TabularAmount
                  amount={-mobileTotals.liabilities}
                  currency={currency}
                  decimals={0}
                  className="block text-sm font-semibold text-coral mt-0.5"
                />
              </div>
            ) : (
              <div>
                <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Assets
                </span>
                <TabularAmount
                  amount={mobileTotals.otherAssets}
                  currency={currency}
                  decimals={0}
                  className="block text-sm font-semibold mt-0.5"
                />
              </div>
            )}
            <div>
              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Net Worth
              </span>
              <TabularAmount
                amount={mobileTotals.nw}
                currency={currency}
                decimals={0}
                className="block text-sm font-semibold text-sage-mint mt-0.5"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handlePrefillFromPrevMonth}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Pre-fill from {addMonthsToYearMonth(mobileMonth, -1)}</span>
          </button>
        </Card>

        {/* Mobile Section 1: Cash & Savings */}
        <CollapsibleMobileCard
          title="Cash & Savings"
          count={cashSavingsAccounts.length}
          collapsed={Boolean(collapsedSections['cash_savings'])}
          onToggle={() => toggleSection('cash_savings')}
        >
          {cashSavingsAccounts.length === 0 ? (
            <button
              type="button"
              onClick={() => setAddAccountOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint/12 text-sage-mint cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add cash or savings account</span>
            </button>
          ) : (
            <div className="space-y-2.5">
              {cashSavingsAccounts.map((acc) => (
                <MobileAccountInputRow
                  key={acc.id}
                  account={acc}
                  currency={currency}
                  value={mobileAccDraft[acc.id] ?? '0'}
                  onChange={(val) =>
                    setMobileAccDraft((prev) => ({ ...prev, [acc.id]: val }))
                  }
                />
              ))}
            </div>
          )}
        </CollapsibleMobileCard>

        {/* Mobile Section 2: Per-Portfolio Holdings */}
        {holdingsByPortfolio.length === 0 ? (
          <CollapsibleMobileCard
            title="Portfolios"
            count={0}
            collapsed={Boolean(collapsedSections['portfolio_empty'])}
            onToggle={() => toggleSection('portfolio_empty')}
          >
            <button
              type="button"
              onClick={() => setAddEtfOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint/12 text-sage-mint cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add your first holding</span>
            </button>
          </CollapsibleMobileCard>
        ) : (
          holdingsByPortfolio.map(([groupName, groupHoldings]) => {
            const secKey = `portfolio:${groupName}`;
            return (
              <CollapsibleMobileCard
                key={secKey}
                title={groupName}
                count={groupHoldings.length}
                collapsed={Boolean(collapsedSections[secKey])}
                onToggle={() => toggleSection(secKey)}
              >
                <div className="space-y-3">
                  {groupHoldings.map((h) => {
                    const draft = mobileEtfDraft[h.id] ?? {
                      shares: '0',
                      unitPrice: '0',
                    };
                    const total =
                      (Number.parseFloat(draft.shares) || 0) *
                      (Number.parseFloat(draft.unitPrice) || 0);
                    return (
                      <div
                        key={h.id}
                        className="rounded-2xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold">
                            {h.symbol}{' '}
                            <span className="text-[11px] font-normal text-ink-muted-light dark:text-ink-muted-dark">
                              {h.asset_class}
                            </span>
                          </span>
                          <TabularAmount
                            amount={total}
                            currency={currency}
                            className="text-sm font-semibold"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark mb-0.5">
                              Shares
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={draft.shares}
                              onChange={(e) =>
                                setMobileEtfDraft((prev) => ({
                                  ...prev,
                                  [h.id]: { ...draft, shares: e.target.value },
                                }))
                              }
                              className="w-full rounded-xl px-2.5 py-1.5 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark mb-0.5">
                              Unit Price ({currency})
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={draft.unitPrice}
                              onChange={(e) =>
                                setMobileEtfDraft((prev) => ({
                                  ...prev,
                                  [h.id]: { ...draft, unitPrice: e.target.value },
                                }))
                              }
                              className="w-full rounded-xl px-2.5 py-1.5 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CollapsibleMobileCard>
            );
          })
        )}

        {/* Mobile Section 3: Other Assets */}
        {assetAccounts.length > 0 && (
          <CollapsibleMobileCard
            title="Assets"
            count={assetAccounts.length}
            collapsed={Boolean(collapsedSections['assets'])}
            onToggle={() => toggleSection('assets')}
          >
            <div className="space-y-2.5">
              {assetAccounts.map((acc) => (
                <MobileAccountInputRow
                  key={acc.id}
                  account={acc}
                  currency={currency}
                  value={mobileAccDraft[acc.id] ?? '0'}
                  onChange={(val) =>
                    setMobileAccDraft((prev) => ({ ...prev, [acc.id]: val }))
                  }
                />
              ))}
            </div>
          </CollapsibleMobileCard>
        )}

        {/* Mobile Section 4: Liabilities */}
        {liabilityAccounts.length > 0 && (
          <CollapsibleMobileCard
            title="Liabilities"
            count={liabilityAccounts.length}
            tone="coral"
            collapsed={Boolean(collapsedSections['liabilities'])}
            onToggle={() => toggleSection('liabilities')}
          >
            <div className="space-y-2.5">
              {liabilityAccounts.map((acc) => (
                <MobileAccountInputRow
                  key={acc.id}
                  account={acc}
                  currency={currency}
                  value={mobileAccDraft[acc.id] ?? '0'}
                  onChange={(val) =>
                    setMobileAccDraft((prev) => ({ ...prev, [acc.id]: val }))
                  }
                />
              ))}
            </div>
          </CollapsibleMobileCard>
        )}

        {mobileSavedBanner && (
          <div className="flex justify-center">
            <PillBadge variant="mint" icon={<Check className="w-3.5 h-3.5" />}>
              Saved {mobileMonth} check-in
            </PillBadge>
          </div>
        )}

        <button
          type="button"
          disabled={savingMobile}
          onClick={handleSaveMobileCheckIn}
          className="w-full rounded-2xl py-3 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
        >
          {savingMobile ? 'Saving…' : `Save ${mobileMonth} Check-In`}
        </button>
      </div>

      {/* Desktop Holding Cell Editor Modal */}
      <BottomSheetOrModal
        open={Boolean(editingEtfCell)}
        onClose={() => setEditingEtfCell(null)}
        title={
          editingEtfCell
            ? `${editingEtfCell.holding.symbol} · ${editingEtfCell.yearMonth}`
            : ''
        }
        subtitle="Update shares and unit price for this month"
        maxWidthClass="sm:max-w-sm"
      >
        {editingEtfCell && (
          <form onSubmit={commitEtfCell} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                  Shares
                </label>
                <input
                  type="number"
                  step="any"
                  autoFocus
                  value={editingEtfCell.shares}
                  onChange={(e) =>
                    setEditingEtfCell({
                      ...editingEtfCell,
                      shares: e.target.value,
                    })
                  }
                  className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                  Unit Price ({currency})
                </label>
                <input
                  type="number"
                  step="any"
                  value={editingEtfCell.unitPrice}
                  onChange={(e) =>
                    setEditingEtfCell({
                      ...editingEtfCell,
                      unitPrice: e.target.value,
                    })
                  }
                  className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                />
              </div>
            </div>

            <div className="rounded-xl bg-surface-muted-light dark:bg-surface-muted-dark p-3 flex items-center justify-between">
              <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Computed Value
              </span>
              <TabularAmount
                amount={
                  (Number.parseFloat(editingEtfCell.shares) || 0) *
                  (Number.parseFloat(editingEtfCell.unitPrice) || 0)
                }
                currency={currency}
                className="text-base font-semibold"
              />
            </div>

            <button
              type="submit"
              className="w-full rounded-2xl py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
            >
              Save Position
            </button>
          </form>
        )}
      </BottomSheetOrModal>

      {/* Guided Desktop Monthly Check-In Modal */}
      <BottomSheetOrModal
        open={desktopCheckInOpen}
        onClose={() => setDesktopCheckInOpen(false)}
        title={`Monthly Check-In · ${mobileMonth}`}
        subtitle="Pre-filled from your latest balances — or copy last month in 1 click"
        maxWidthClass="sm:max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <input
              type="month"
              value={mobileMonth}
              onChange={(e) => setMobileMonth(e.target.value)}
              className="rounded-2xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
            />
            <button
              type="button"
              onClick={handlePrefillFromPrevMonth}
              className="rounded-full px-3.5 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-80 cursor-pointer"
            >
              Copy Previous Month
            </button>
          </div>

          <div className="rounded-2xl bg-sage-mint/[0.09] border border-sage-mint/20 p-3 flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
              Live Net Worth Preview
            </span>
            <TabularAmount
              amount={mobileTotals.nw}
              currency={currency}
              className="text-lg font-bold"
            />
          </div>

          {holdingsByPortfolio.map(([groupName, groupHoldings]) => (
            <div key={groupName} className="space-y-2">
              <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                {groupName}
              </span>
              {groupHoldings.map((h) => {
                const draft = mobileEtfDraft[h.id] ?? {
                  shares: '0',
                  unitPrice: '0',
                };
                return (
                  <div key={h.id} className="grid grid-cols-3 gap-2 items-center">
                    <span className="text-xs font-semibold truncate">{h.symbol}</span>
                    <input
                      type="number"
                      step="any"
                      placeholder="Shares"
                      value={draft.shares}
                      onChange={(e) =>
                        setMobileEtfDraft((prev) => ({
                          ...prev,
                          [h.id]: { ...draft, shares: e.target.value },
                        }))
                      }
                      className="rounded-xl px-2.5 py-1.5 text-xs tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                    />
                    <input
                      type="number"
                      step="any"
                      placeholder="Price"
                      value={draft.unitPrice}
                      onChange={(e) =>
                        setMobileEtfDraft((prev) => ({
                          ...prev,
                          [h.id]: { ...draft, unitPrice: e.target.value },
                        }))
                      }
                      className="rounded-xl px-2.5 py-1.5 text-xs tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                    />
                  </div>
                );
              })}
            </div>
          ))}

          {cashSavingsAccounts.length > 0 && (
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                Cash &amp; Savings
              </span>
              {cashSavingsAccounts.map((acc) => (
                <div key={acc.id} className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium truncate">{acc.name}</span>
                  <input
                    type="number"
                    step="any"
                    value={mobileAccDraft[acc.id] ?? ''}
                    onChange={(e) =>
                      setMobileAccDraft((prev) => ({
                        ...prev,
                        [acc.id]: e.target.value,
                      }))
                    }
                    className="w-32 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                  />
                </div>
              ))}
            </div>
          )}

          {assetAccounts.length > 0 && (
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                Assets
              </span>
              {assetAccounts.map((acc) => (
                <div key={acc.id} className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium truncate">{acc.name}</span>
                  <input
                    type="number"
                    step="any"
                    value={mobileAccDraft[acc.id] ?? ''}
                    onChange={(e) =>
                      setMobileAccDraft((prev) => ({
                        ...prev,
                        [acc.id]: e.target.value,
                      }))
                    }
                    className="w-32 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                  />
                </div>
              ))}
            </div>
          )}

          {liabilityAccounts.length > 0 && (
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-coral">
                Liabilities (owed balance)
              </span>
              {liabilityAccounts.map((acc) => (
                <div key={acc.id} className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-coral truncate">{acc.name}</span>
                  <input
                    type="number"
                    step="any"
                    value={mobileAccDraft[acc.id] ?? ''}
                    onChange={(e) =>
                      setMobileAccDraft((prev) => ({
                        ...prev,
                        [acc.id]: e.target.value,
                      }))
                    }
                    className="w-32 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                  />
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={savingMobile}
            onClick={async () => {
              await handleSaveMobileCheckIn();
              setDesktopCheckInOpen(false);
            }}
            className="w-full rounded-full py-3 text-sm font-semibold bg-sage-mint text-white shadow-sm hover:opacity-95 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
          >
            {savingMobile ? 'Saving…' : `Save ${mobileMonth} Snapshot`}
          </button>
        </div>
      </BottomSheetOrModal>

      {/* Add Account / Asset / Liability & Add Holding Modals */}
      <AddAccountModal
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
        onSubmit={onAddAccount}
      />
      <AddEtfModal
        open={addEtfOpen}
        onClose={() => setAddEtfOpen(false)}
        existingPortfolioGroups={existingPortfolioGroups}
        onSubmit={onAddEtf}
      />
      <RetireEntityModal
        open={retireTarget !== null}
        entity={retireTarget}
        onClose={() => setRetireTarget(null)}
        onSave={async (nextMeta) => {
          if (!retireTarget) return;
          if (retireTarget.kind === 'account') {
            await onUpdateAccountMetadata?.(retireTarget.account.id, nextMeta);
          } else {
            await onUpdateHoldingMetadata?.(retireTarget.holding.id, nextMeta);
          }
        }}
      />
    </div>
  );
};

interface CollapsibleMobileCardProps {
  title: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  tone?: 'default' | 'coral';
  children: React.ReactNode;
}

const CollapsibleMobileCard: React.FC<CollapsibleMobileCardProps> = ({
  title,
  count,
  collapsed,
  onToggle,
  tone = 'default',
  children,
}) => (
  <Card padding="md" className="space-y-3">
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-center justify-between text-left cursor-pointer"
    >
      <span
        className={[
          'text-sm font-semibold inline-flex items-center gap-1.5',
          tone === 'coral' ? 'text-coral' : '',
        ].join(' ')}
      >
        {collapsed ? (
          <ChevronRight className="w-4 h-4" />
        ) : (
          <ChevronDown className="w-4 h-4" />
        )}
        <span>{title}</span>
      </span>
      <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
        {count}
      </span>
    </button>
    {!collapsed && children}
  </Card>
);

interface MobileAccountInputRowProps {
  account: Account;
  currency: string;
  value: string;
  onChange: (val: string) => void;
}

const MobileAccountInputRow: React.FC<MobileAccountInputRowProps> = ({
  account,
  currency,
  value,
  onChange,
}) => (
  <div className="flex items-center justify-between gap-3">
    <label className="text-sm font-medium truncate flex-1">{account.name}</label>
    <div className="relative w-32">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-ink-muted-light dark:text-ink-muted-dark">
        {currency}
      </span>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl pl-7 pr-2.5 py-1.5 text-right text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
      />
    </div>
  </div>
);
