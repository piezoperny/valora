import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  EyeOff,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  addMonthsToYearMonth,
  buildNetWorthTimeline,
  type NetWorthTimelinePoint,
} from '../domain/analytics';
import { getHoldingSharesAtMonth } from '../domain/portfolio';
import {
  getEffectiveActiveFromYm,
  isEntityActiveInYear,
  parseLifecycleMeta,
} from '../domain/wealth';
import {
  LIABILITY_GROUP_TYPES,
  type Account,
  type AccountSnapshot,
  type Holding,
  type HoldingSnapshot,
  type HoldingTrade,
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
  holdingTrades?: readonly HoldingTrade[];
  transactions: readonly Transaction[];
  currency?: string;
  privacyMask?: boolean;
  onDisablePrivacyMask?: () => void;
  onSaveAccountSnapshot: (
    yearMonth: string,
    accountId: string,
    balance: number,
  ) => Promise<void> | void;
  onDeleteAccountSnapshot?: (
    yearMonth: string,
    accountId: string,
  ) => Promise<void> | void;
  onDeleteMonthlySnapshot?: (yearMonth: string) => Promise<void> | void;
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

type MatrixViewMode = 'CURRENT_1M' | 'ROLLING_6M' | 'FULL_YEAR';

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
const CURRENCY_CODE_BY_SYMBOL: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
  CHF: 'CHF',
};

function getCurrentYearMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatShareQty(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return String(Number(n.toFixed(6)));
}

function isLiabilityAccount(acc: Account): boolean {
  return acc.is_liability === 1 || LIABILITY_GROUP_TYPES.has(acc.group_type);
}

function isActiveInCol(
  metadataJson: string,
  colYm: string,
  inferredStartYm: string | null,
): boolean {
  const { retiredAfterYm } = parseLifecycleMeta(metadataJson);
  const start = getEffectiveActiveFromYm(metadataJson, inferredStartYm);
  if (start && colYm < start) return false;
  if (retiredAfterYm && colYm > retiredAfterYm) return false;
  return true;
}

const EMPTY_HOLDING_SNAPSHOTS: readonly HoldingSnapshot[] = [];
const EMPTY_HOLDING_TRADES: readonly HoldingTrade[] = [];

export const SnapshotsMatrixScreen: React.FC<SnapshotsMatrixScreenProps> = ({
  accounts,
  holdings,
  monthlySnapshots,
  accountSnapshots,
  holdingSnapshots,
  etfSnapshots,
  holdingTrades = EMPTY_HOLDING_TRADES,
  transactions,
  currency = '€',
  privacyMask = false,
  onSaveAccountSnapshot,
  onDeleteAccountSnapshot,
  onDeleteMonthlySnapshot,
  onSaveEtfSnapshot,
  onSaveBatchCheckIn,
  onAddAccount,
  onAddEtf,
  onUpdateAccountMetadata,
  onUpdateHoldingMetadata,
  onDisablePrivacyMask,
}) => {
  const defaultCurrencyCode = CURRENCY_CODE_BY_SYMBOL[currency] ?? 'EUR';
  const resolvedHoldingSnapshots =
    holdingSnapshots ?? etfSnapshots ?? EMPTY_HOLDING_SNAPSHOTS;
  const currentYm = getCurrentYearMonth();
  const currentYear = Number(currentYm.slice(0, 4));
  const currentMonth = Number(currentYm.slice(5, 7));
  const [showRetired, setShowRetired] = useState(false);
  const [retireTarget, setRetireTarget] = useState<RetireEntityTarget | null>(null);
  const [confirmDeleteMonth, setConfirmDeleteMonth] = useState<string | null>(null);
  const [deletingMonth, setDeletingMonth] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const monthsWithSnapshotData = useMemo(() => {
    const set = new Set<string>();
    for (const s of monthlySnapshots) {
      if (s.deleted_at_ms === null) set.add(s.year_month);
    }
    for (const s of accountSnapshots) {
      if (s.deleted_at_ms === null) set.add(s.year_month);
    }
    for (const s of resolvedHoldingSnapshots) {
      if (s.deleted_at_ms === null) set.add(s.year_month);
    }
    return set;
  }, [monthlySnapshots, accountSnapshots, resolvedHoldingSnapshots]);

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
  const [matrixView, setMatrixView] = useState<MatrixViewMode>('CURRENT_1M');
  const handleYearChange = (yr: number) => {
    setSelectedYear(yr);
    setMatrixView(yr === currentYear ? 'CURRENT_1M' : 'FULL_YEAR');
  };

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
    initialValue: string;
    hadExisting: boolean;
  } | null>(null);
  const accCellCommittedRef = useRef(false);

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
  const draftDirtyRef = useRef(false);
  const lastDraftMonthRef = useRef<string | null>(null);
  const prevDesktopCheckInOpenRef = useRef(false);

  // Close inline/modal editors immediately when privacy mask is enabled
  useEffect(() => {
    if (privacyMask) {
      setEditingAccCell(null);
      setEditingEtfCell(null);
    }
  }, [privacyMask]);

  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.deleted_at_ms === null && a.is_archived === 0),
    [accounts],
  );
  const activeHoldings = useMemo(
    () => holdings.filter((h) => h.deleted_at_ms === null && h.is_archived === 0),
    [holdings],
  );

  const earliestAccSnapYm = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of accountSnapshots) {
      if (s.deleted_at_ms !== null) continue;
      const prev = map.get(s.account_id);
      if (!prev || s.year_month < prev) {
        map.set(s.account_id, s.year_month);
      }
    }
    return map;
  }, [accountSnapshots]);

  const earliestHoldingSnapYm = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of resolvedHoldingSnapshots) {
      if (s.deleted_at_ms !== null) continue;
      const prev = map.get(s.holding_id);
      if (!prev || s.year_month < prev) {
        map.set(s.holding_id, s.year_month);
      }
    }
    return map;
  }, [resolvedHoldingSnapshots]);

  const latestAccSnapYm = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of accountSnapshots) {
      if (s.deleted_at_ms !== null) continue;
      const prev = map.get(s.account_id);
      if (!prev || s.year_month > prev) {
        map.set(s.account_id, s.year_month);
      }
    }
    return map;
  }, [accountSnapshots]);

  const latestHoldingSnapYm = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of resolvedHoldingSnapshots) {
      if (s.deleted_at_ms !== null) continue;
      const prev = map.get(s.holding_id);
      if (!prev || s.year_month > prev) {
        map.set(s.holding_id, s.year_month);
      }
    }
    return map;
  }, [resolvedHoldingSnapshots]);

  const holdingsWithTrades = useMemo(() => {
    const set = new Set<string>();
    for (const t of holdingTrades) {
      if (t.deleted_at_ms === null) {
        set.add(t.holding_id);
      }
    }
    return set;
  }, [holdingTrades]);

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
      const inferred =
        selectedYear < currentYear ? earliestAccSnapYm.get(a.id) ?? null : null;
      if (
        !isEntityActiveInYear(a.metadata_json, selectedYear, inferred) &&
        !nonZeroAccInYearSet.has(a.id)
      ) {
        count++;
      }
    }
    for (const h of activeHoldings) {
      const inferred =
        selectedYear < currentYear
          ? earliestHoldingSnapYm.get(h.id) ?? null
          : null;
      if (
        !isEntityActiveInYear(h.metadata_json, selectedYear, inferred) &&
        !nonZeroHoldingInYearSet.has(h.id)
      ) {
        count++;
      }
    }
    return count;
  }, [
    activeAccounts,
    activeHoldings,
    selectedYear,
    currentYear,
    earliestAccSnapYm,
    earliestHoldingSnapYm,
    nonZeroAccInYearSet,
    nonZeroHoldingInYearSet,
  ]);

  const visibleDesktopAccounts = useMemo(
    () =>
      activeAccounts.filter((a) => {
        if (showRetired || nonZeroAccInYearSet.has(a.id)) return true;
        const inferred =
          selectedYear < currentYear ? earliestAccSnapYm.get(a.id) ?? null : null;
        return isEntityActiveInYear(a.metadata_json, selectedYear, inferred);
      }),
    [
      activeAccounts,
      showRetired,
      selectedYear,
      currentYear,
      earliestAccSnapYm,
      nonZeroAccInYearSet,
    ],
  );

  const visibleDesktopHoldings = useMemo(
    () =>
      activeHoldings.filter((h) => {
        if (showRetired || nonZeroHoldingInYearSet.has(h.id)) return true;
        const inferred =
          selectedYear < currentYear
            ? earliestHoldingSnapYm.get(h.id) ?? null
            : null;
        return isEntityActiveInYear(h.metadata_json, selectedYear, inferred);
      }),
    [
      activeHoldings,
      showRetired,
      selectedYear,
      currentYear,
      earliestHoldingSnapYm,
      nonZeroHoldingInYearSet,
    ],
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

  // Columns for matrixView: CURRENT_1M (single current month), ROLLING_6M (last 6 months across year boundaries), or FULL_YEAR (Prior Dec + Jan..Dec)
  const yearColumns = useMemo(() => {
    if (matrixView === 'CURRENT_1M') {
      return [
        {
          key: currentYm,
          label: `${MONTH_LABELS[currentMonth - 1]} ${String(currentYear).slice(2)}`,
          isPrior: false,
        },
      ];
    }

    if (matrixView === 'ROLLING_6M') {
      const cols: { key: string; label: string; isPrior: boolean }[] = [];
      for (let offset = -5; offset <= 0; offset++) {
        const ym = addMonthsToYearMonth(currentYm, offset);
        const y = Number(ym.slice(0, 4));
        const m = Number(ym.slice(5, 7));
        const label =
          y !== currentYear
            ? `${MONTH_LABELS[m - 1]} ${String(y).slice(2)}`
            : MONTH_LABELS[m - 1];
        cols.push({
          key: ym,
          label,
          isPrior: offset < 0 && y !== currentYear,
        });
      }
      return cols;
    }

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
  }, [selectedYear, matrixView, currentYm, currentMonth, currentYear]);

  const mobileYear = Number.parseInt(mobileMonth.slice(0, 4), 10) || currentYear;

  const mobileVisibleAccounts = useMemo(() => {
    const prefix = `${mobileYear}-`;
    const nonZeroInMobileYear = new Set<string>();
    for (const s of accountSnapshots) {
      if (s.deleted_at_ms === null && s.year_month.startsWith(prefix) && s.balance !== 0) {
        nonZeroInMobileYear.add(s.account_id);
      }
    }
    return activeAccounts.filter((a) => {
      if (showRetired || nonZeroInMobileYear.has(a.id)) return true;
      const inferred =
        mobileYear < currentYear ? earliestAccSnapYm.get(a.id) ?? null : null;
      return (
        isEntityActiveInYear(a.metadata_json, mobileYear, inferred) &&
        isActiveInCol(a.metadata_json, mobileMonth, inferred)
      );
    });
  }, [
    activeAccounts,
    accountSnapshots,
    mobileYear,
    mobileMonth,
    currentYear,
    showRetired,
    earliestAccSnapYm,
  ]);

  const mobileVisibleHoldings = useMemo(() => {
    const prefix = `${mobileYear}-`;
    const nonZeroInMobileYear = new Set<string>();
    for (const s of resolvedHoldingSnapshots) {
      if (
        s.deleted_at_ms === null &&
        s.year_month.startsWith(prefix) &&
        s.shares * s.unit_price !== 0
      ) {
        nonZeroInMobileYear.add(s.holding_id);
      }
    }
    return activeHoldings.filter((h) => {
      if (showRetired || nonZeroInMobileYear.has(h.id)) return true;
      const inferred =
        mobileYear < currentYear ? earliestHoldingSnapYm.get(h.id) ?? null : null;
      return (
        isEntityActiveInYear(h.metadata_json, mobileYear, inferred) &&
        isActiveInCol(h.metadata_json, mobileMonth, inferred)
      );
    });
  }, [
    activeHoldings,
    resolvedHoldingSnapshots,
    mobileYear,
    mobileMonth,
    currentYear,
    showRetired,
    earliestHoldingSnapYm,
  ]);

  const mobileCashSavingsAccounts = useMemo(
    () =>
      mobileVisibleAccounts.filter(
        (a) => !isLiabilityAccount(a) && CASH_SAVINGS_GROUPS.has(a.group_type),
      ),
    [mobileVisibleAccounts],
  );

  const mobileAssetAccounts = useMemo(
    () =>
      mobileVisibleAccounts.filter(
        (a) => !isLiabilityAccount(a) && OTHER_ASSET_GROUPS.has(a.group_type),
      ),
    [mobileVisibleAccounts],
  );

  const mobileLiabilityAccounts = useMemo(
    () => mobileVisibleAccounts.filter((a) => isLiabilityAccount(a)),
    [mobileVisibleAccounts],
  );

  const mobileHoldingsByPortfolio = useMemo(() => {
    const groups = new Map<string, Holding[]>();
    for (const h of mobileVisibleHoldings) {
      const groupName = h.portfolio_group?.trim() || 'Core Portfolio';
      const list = groups.get(groupName) ?? [];
      list.push(h);
      groups.set(groupName, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [mobileVisibleHoldings]);

  // Pre-fill drafts when mobileMonth changes, desktop check-in opens, or clean snapshots update
  useEffect(() => {
    const monthChanged = lastDraftMonthRef.current !== mobileMonth;
    const modalJustOpened = desktopCheckInOpen && !prevDesktopCheckInOpenRef.current;
    prevDesktopCheckInOpenRef.current = desktopCheckInOpen;

    if (!monthChanged && !modalJustOpened && draftDirtyRef.current) {
      // Preserve unsaved user edits during background DB reloads / auto-sync
      return;
    }

    lastDraftMonthRef.current = mobileMonth;
    draftDirtyRef.current = false;

    const prevYm = addMonthsToYearMonth(mobileMonth, -1);
    const nextAcc: Record<string, string> = {};
    for (const acc of mobileVisibleAccounts) {
      const curr = accSnapMap.get(`${mobileMonth}:${acc.id}`);
      const prev = accSnapMap.get(`${prevYm}:${acc.id}`);
      const val = curr ? curr.balance : prev ? prev.balance : 0;
      nextAcc[acc.id] = String(val);
    }
    setMobileAccDraft(nextAcc);

    const nextEtf: Record<string, { shares: string; unitPrice: string }> = {};
    for (const h of mobileVisibleHoldings) {
      const curr = holdingSnapMap.get(`${mobileMonth}:${h.id}`);
      const prev = holdingSnapMap.get(`${prevYm}:${h.id}`);
      const shares = holdingsWithTrades.has(h.id)
        ? getHoldingSharesAtMonth(
            h.id,
            mobileMonth,
            holdingTrades,
            resolvedHoldingSnapshots,
          )
        : curr
          ? curr.shares
          : prev
            ? prev.shares
            : 0;
      const price = curr ? curr.unit_price : prev ? prev.unit_price : 0;
      nextEtf[h.id] = {
        shares: formatShareQty(shares),
        unitPrice: String(price),
      };
    }
    setMobileEtfDraft(nextEtf);
    setMobileSavedBanner(false);
  }, [
    mobileMonth,
    desktopCheckInOpen,
    mobileVisibleAccounts,
    mobileVisibleHoldings,
    accSnapMap,
    holdingSnapMap,
    holdingsWithTrades,
    holdingTrades,
    resolvedHoldingSnapshots,
  ]);

  const handlePrefillFromPrevMonth = () => {
    if (privacyMask) return;
    draftDirtyRef.current = true;
    const prevYm = addMonthsToYearMonth(mobileMonth, -1);
    const nextAcc: Record<string, string> = {};
    for (const acc of mobileVisibleAccounts) {
      const prev = accSnapMap.get(`${prevYm}:${acc.id}`);
      nextAcc[acc.id] = String(prev ? prev.balance : 0);
    }
    setMobileAccDraft(nextAcc);

    const nextEtf: Record<string, { shares: string; unitPrice: string }> = {};
    for (const h of mobileVisibleHoldings) {
      const prev = holdingSnapMap.get(`${prevYm}:${h.id}`);
      const shares = holdingsWithTrades.has(h.id)
        ? getHoldingSharesAtMonth(
            h.id,
            mobileMonth,
            holdingTrades,
            resolvedHoldingSnapshots,
          )
        : prev
          ? prev.shares
          : 0;
      nextEtf[h.id] = {
        shares: formatShareQty(shares),
        unitPrice: String(prev ? prev.unit_price : 0),
      };
    }
    setMobileEtfDraft(nextEtf);
  };

  const mobileTotals = useMemo(() => {
    let cashAndSavings = 0;
    for (const acc of mobileCashSavingsAccounts) {
      cashAndSavings += Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0;
    }
    let otherAssets = 0;
    for (const acc of mobileAssetAccounts) {
      otherAssets += Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0;
    }
    let liabilities = 0;
    for (const acc of mobileLiabilityAccounts) {
      liabilities += Math.abs(Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0);
    }
    let portfolios = 0;
    for (const h of mobileVisibleHoldings) {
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
    mobileCashSavingsAccounts,
    mobileAssetAccounts,
    mobileLiabilityAccounts,
    mobileVisibleHoldings,
    mobileAccDraft,
    mobileEtfDraft,
  ]);

  const handleSaveMobileCheckIn = async (): Promise<boolean> => {
    if (privacyMask) return false;
    setSavingMobile(true);
    setSaveError(null);
    try {
      const accPayload = mobileVisibleAccounts.map((acc) => ({
        accountId: acc.id,
        balance: Number.parseFloat(mobileAccDraft[acc.id] || '0') || 0,
      }));
      const etfPayload = mobileVisibleHoldings.map((h) => {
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
      draftDirtyRef.current = false;
      setMobileSavedBanner(true);
      return true;
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save monthly check-in.',
      );
      return false;
    } finally {
      setSavingMobile(false);
    }
  };

  const commitAccCell = async () => {
    if (!editingAccCell || accCellCommittedRef.current) return;
    accCellCommittedRef.current = true;
    const { yearMonth, accountId, value, initialValue, hadExisting } = editingAccCell;
    setEditingAccCell(null);
    setSaveError(null);
    const trimmed = value.trim();
    try {
      if (trimmed === '') {
        if (hadExisting && onDeleteAccountSnapshot) {
          await onDeleteAccountSnapshot(yearMonth, accountId);
        }
        return;
      }
      const val = Number.parseFloat(trimmed.replace(',', '.'));
      if (!Number.isFinite(val)) return;
      if (hadExisting && initialValue !== '' && Number.parseFloat(initialValue) === val) {
        // No change — avoid unnecessary SQLite write / sync dirtying
        return;
      }
      await onSaveAccountSnapshot(yearMonth, accountId, val);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save account balance.',
      );
    }
  };

  const commitEtfCell = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEtfCell) return;
    const sh = holdingsWithTrades.has(editingEtfCell.holding.id)
      ? getHoldingSharesAtMonth(
          editingEtfCell.holding.id,
          editingEtfCell.yearMonth,
          holdingTrades,
          resolvedHoldingSnapshots,
        )
      : Number.parseFloat(editingEtfCell.shares) || 0;
    const pr = Number.parseFloat(editingEtfCell.unitPrice) || 0;
    const { yearMonth, holding } = editingEtfCell;
    setEditingEtfCell(null);
    setSaveError(null);
    try {
      await onSaveEtfSnapshot(yearMonth, holding.id, sh, pr, sh * pr);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : `Failed to save ${holding.symbol} snapshot.`,
      );
    }
  };

  // Helper to compute Avg across the displayed months
  const monthKeysOnly = yearColumns
    .filter((c) => matrixView !== 'FULL_YEAR' || !c.isPrior)
    .map((c) => c.key);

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
    list.map((acc) => {
      const inferredStart =
        selectedYear < currentYear ? earliestAccSnapYm.get(acc.id) ?? null : null;
      return (
        <tr key={acc.id} className="hover:bg-black/[0.015] dark:hover:bg-white/[0.02]">
          <td className="sticky left-0 z-10 bg-surface-light dark:bg-surface-dark px-3 py-2 font-medium border-r border-black/[0.06] dark:border-white/[0.08] max-w-[190px]">
            <div className="flex items-center justify-between gap-1.5">
              <span className={['truncate', isLiability ? 'text-coral' : ''].filter(Boolean).join(' ')}>
                {acc.name}
              </span>
              <button
                type="button"
                data-testid={`retire-account-${acc.id}`}
                onClick={() => setRetireTarget({ kind: 'account', account: acc })}
                title="Lifecycle / Retire"
                aria-label={`Lifecycle for ${acc.name}`}
                className="p-1 rounded-md text-ink-muted-light/60 dark:text-ink-muted-dark/60 hover:text-pine dark:hover:text-pine-text hover:bg-black/5 dark:hover:bg-white/5 shrink-0 transition-colors cursor-pointer"
              >
                <Archive className="w-3 h-3" />
              </button>
            </div>
          </td>
          {yearColumns.map((col) => {
            const snap = accSnapMap.get(`${col.key}:${acc.id}`);
            const activeInCol = isActiveInCol(acc.metadata_json, col.key, inferredStart);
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
            const isEditing =
              !privacyMask &&
              editingAccCell?.yearMonth === col.key &&
              editingAccCell?.accountId === acc.id;
            const openAccEditor = () => {
              if (privacyMask) return;
              accCellCommittedRef.current = false;
              const initVal = snap ? String(snap.balance) : '';
              setEditingAccCell({
                yearMonth: col.key,
                accountId: acc.id,
                value: initVal,
                initialValue: initVal,
                hadExisting: Boolean(snap),
              });
            };
            return (
              <td
                key={col.key}
                data-testid={`acc-cell-${acc.id}-${col.key}`}
                tabIndex={isEditing || privacyMask ? undefined : 0}
                role={isEditing ? undefined : 'button'}
                aria-disabled={privacyMask ? 'true' : undefined}
                aria-label={
                  privacyMask
                    ? `Disable privacy mode to edit ${acc.name} balance for ${col.key}`
                    : `Edit ${acc.name} balance for ${col.key}`
                }
                title={privacyMask ? 'Disable privacy mode to edit' : undefined}
                onClick={() => {
                  if (!isEditing) openAccEditor();
                }}
                onKeyDown={(e) => {
                  if (!isEditing && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    openAccEditor();
                  }
                }}
                className={[
                  'group px-1.5 py-1 text-right tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-sage-mint/60 rounded-lg',
                  privacyMask ? 'cursor-not-allowed' : 'cursor-pointer',
                ].join(' ')}
              >
                {isEditing ? (
                  <input
                    type="number"
                    step="any"
                    autoFocus
                    placeholder="0"
                    value={editingAccCell.value}
                    onChange={(e) =>
                      setEditingAccCell({
                        ...editingAccCell,
                        value: e.target.value,
                      })
                    }
                    onBlur={() => void commitAccCell()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void commitAccCell();
                      }
                      if (e.key === 'Escape') {
                        accCellCommittedRef.current = true;
                        setEditingAccCell(null);
                      }
                    }}
                    className="w-20 text-right rounded-md px-1.5 py-0.5 bg-surface-light dark:bg-surface-dark border border-sage-mint focus:outline-none tabular-nums"
                  />
                ) : (
                  <div className="inline-flex items-center justify-end gap-1 w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-surface-muted-light/45 dark:bg-surface-muted-dark/55 px-2 py-1 group-hover:border-sage-mint/60 group-hover:bg-sage-mint/[0.08] transition-colors">
                    {!privacyMask && (
                      <Pencil className="w-2.5 h-2.5 opacity-0 group-hover:opacity-75 text-sage-mint shrink-0 transition-opacity" />
                    )}
                    {snap ? (
                      <TabularAmount
                        amount={isLiability ? -Math.abs(snap.balance) : snap.balance}
                        currency={currency}
                        decimals={0}
                        privacyMask={privacyMask}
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
                  privacyMask={privacyMask}
                  className={isLiability ? 'text-coral' : undefined}
                />
              );
            })()}
          </td>
        </tr>
      );
    });

  const renderDesktopHoldingRows = (list: readonly Holding[]) =>
    list.map((h) => {
      const inferredStart =
        selectedYear < currentYear ? earliestHoldingSnapYm.get(h.id) ?? null : null;
      const isTradeTracked = holdingsWithTrades.has(h.id);
      return (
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
                data-testid={`retire-holding-${h.id}`}
                onClick={() => setRetireTarget({ kind: 'holding', holding: h })}
                title="Lifecycle / Retire"
                aria-label={`Lifecycle for ${h.symbol}`}
                className="p-1 rounded-md text-ink-muted-light/60 dark:text-ink-muted-dark/60 hover:text-pine dark:hover:text-pine-text hover:bg-black/5 dark:hover:bg-white/5 shrink-0 transition-colors cursor-pointer"
              >
                <Archive className="w-3 h-3" />
              </button>
            </div>
          </td>
          {yearColumns.map((col) => {
            const snap = holdingSnapMap.get(`${col.key}:${h.id}`);
            const snapValue = snap ? snap.shares * snap.unit_price : null;
            const activeInCol = isActiveInCol(h.metadata_json, col.key, inferredStart);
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
            const effectiveShares = isTradeTracked
              ? getHoldingSharesAtMonth(
                  h.id,
                  col.key,
                  holdingTrades,
                  resolvedHoldingSnapshots,
                )
              : (snap?.shares ?? 0);
            const openHoldingEditor = () => {
              if (privacyMask) return;
              setEditingEtfCell({
                yearMonth: col.key,
                holding: h,
                shares: formatShareQty(effectiveShares),
                unitPrice: String(snap?.unit_price ?? 0),
              });
            };
            return (
              <td
                key={col.key}
                data-testid={`holding-cell-${h.id}-${col.key}`}
                tabIndex={privacyMask ? undefined : 0}
                role="button"
                aria-disabled={privacyMask ? 'true' : undefined}
                aria-label={
                  privacyMask
                    ? `Disable privacy mode to edit ${h.symbol} position for ${col.key}`
                    : `Edit ${h.symbol} position for ${col.key}`
                }
                onClick={openHoldingEditor}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openHoldingEditor();
                  }
                }}
                className={[
                  'group px-1.5 py-1 text-right tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-sage-mint/60 rounded-lg',
                  privacyMask ? 'cursor-not-allowed' : 'cursor-pointer',
                ].join(' ')}
                title={
                  privacyMask
                    ? 'Disable privacy mode to edit'
                    : isTradeTracked
                      ? 'Click to edit unit price (shares auto-derived from trades)'
                      : 'Click to edit shares & price'
                }
              >
                <div className="inline-flex items-center justify-end gap-1 w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-surface-muted-light/45 dark:bg-surface-muted-dark/55 px-2 py-1 group-hover:border-sage-mint/60 group-hover:bg-sage-mint/[0.08] transition-colors">
                  <Pencil className="w-2.5 h-2.5 opacity-0 group-hover:opacity-75 text-sage-mint shrink-0 transition-opacity" />
                  {snapValue !== null ? (
                    <TabularAmount
                      amount={snapValue}
                      currency={currency}
                      decimals={0}
                      privacyMask={privacyMask}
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
              return (
                <TabularAmount
                  amount={avg}
                  currency={currency}
                  decimals={0}
                  privacyMask={privacyMask}
                />
              );
            })()}
          </td>
        </tr>
      );
    });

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
        tabIndex={0}
        role="button"
        aria-expanded={!isCollapsed}
        onClick={() => toggleSection(sectionKey)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleSection(sectionKey);
          }
        }}
        className="bg-surface-muted-light/55 dark:bg-surface-muted-dark/55 cursor-pointer hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sage-mint/60"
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
      {privacyMask && (
        <div
          data-testid="snapshots-privacy-lock-banner"
          className="rounded-2xl px-4 py-2.5 bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="inline-flex items-center gap-2 text-ink-muted-light dark:text-ink-muted-dark">
            <EyeOff className="w-3.5 h-3.5 text-coral shrink-0" />
            Privacy mode is on — snapshot editing is locked so balances stay hidden.
          </span>
          {onDisablePrivacyMask && (
            <button
              type="button"
              onClick={onDisablePrivacyMask}
              className="rounded-full px-3 py-1 text-[11px] font-semibold bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer"
            >
              Reveal to edit
            </button>
          )}
        </div>
      )}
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

      {saveError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-2xl border border-coral/30 bg-coral/10 px-3.5 py-2.5 text-xs text-coral font-medium"
        >
          <span>{saveError}</span>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* DESKTOP (>= 1024px): Spreadsheet Year Matrix                         */}
      {/* ===================================================================== */}
      <div className="hidden lg:block space-y-3" data-testid="desktop-year-matrix">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              {availableYears.map((yr) => (
                <FilterChip
                  key={yr}
                  label={String(yr)}
                  selected={selectedYear === yr}
                  onClick={() => handleYearChange(yr)}
                />
              ))}
              <FilterChip
                data-testid="toggle-show-retired"
                label={
                  showRetired
                    ? `Showing hidden / retired (${retiredCount})`
                    : `Show hidden / retired (${retiredCount})`
                }
                selected={showRetired}
                onClick={() => setShowRetired((v) => !v)}
              />
            </div>

            <div className="flex items-center gap-1.5" data-testid="matrix-view-control">
              {selectedYear === currentYear && (
                <button
                  type="button"
                  data-testid="snapshots-expand-6m-btn"
                  onClick={() =>
                    setMatrixView((prev) =>
                      prev === 'ROLLING_6M' ? 'CURRENT_1M' : 'ROLLING_6M',
                    )
                  }
                  className={[
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium border transition-all duration-200 cursor-pointer',
                    matrixView === 'ROLLING_6M'
                      ? 'bg-sage-mint/15 border-sage-mint/40 text-sage-mint'
                      : 'bg-surface-light dark:bg-surface-dark border-black/[0.08] dark:border-white/[0.1] text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark',
                  ].join(' ')}
                >
                  <Columns3 className="w-3.5 h-3.5" />
                  <span>
                    {matrixView === 'ROLLING_6M'
                      ? 'Collapse to current month'
                      : 'Expand last 6 months'}
                  </span>
                </button>
              )}
              <FilterChip
                data-testid="snapshots-full-year-btn"
                label="Full Year"
                selected={matrixView === 'FULL_YEAR'}
                onClick={() =>
                  setMatrixView((prev) =>
                    prev === 'FULL_YEAR'
                      ? selectedYear === currentYear
                        ? 'CURRENT_1M'
                        : 'FULL_YEAR'
                      : 'FULL_YEAR',
                  )
                }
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
                  {yearColumns.map((col) => {
                    const hasMonthData = monthsWithSnapshotData.has(col.key);
                    return (
                      <th
                        key={col.key}
                        className={[
                          'px-2.5 py-2.5 text-right font-medium whitespace-nowrap min-w-[78px] group',
                          col.isPrior
                            ? 'text-ink-muted-light dark:text-ink-muted-dark bg-black/[0.02] dark:bg-white/[0.02]'
                            : '',
                        ].join(' ')}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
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
                          {onDeleteMonthlySnapshot && hasMonthData && (
                            <button
                              type="button"
                              data-testid={`delete-month-btn-${col.key}`}
                              onClick={() => setConfirmDeleteMonth(col.key)}
                              title={`Delete ${col.key} snapshot`}
                              aria-label={`Delete ${col.key} snapshot`}
                              className="p-0.5 rounded text-ink-muted-light/50 dark:text-ink-muted-dark/50 hover:text-coral hover:bg-coral/10 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </th>
                    );
                  })}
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
                            privacyMask={privacyMask}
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
                        <TabularAmount amount={avg} currency={currency} decimals={0} privacyMask={privacyMask} />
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
                            privacyMask={privacyMask}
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
                          privacyMask={privacyMask}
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
                        {pct !== null
                          ? privacyMask
                            ? '••%'
                            : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`
                          : '—'}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right tabular-nums border-l border-black/[0.06] dark:border-white/[0.08]">
                    {(() => {
                      const avg = avgForMetric((p) => p.momChangePct);
                      return avg !== null
                        ? privacyMask
                          ? '••%'
                          : `${avg >= 0 ? '+' : ''}${avg.toFixed(1)}%`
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
                            privacyMask={privacyMask}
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
                        <TabularAmount amount={avg} currency={currency} decimals={0} privacyMask={privacyMask} />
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
                            privacyMask={privacyMask}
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
                        <TabularAmount amount={avg} currency={currency} decimals={0} privacyMask={privacyMask} />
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
                              privacyMask={privacyMask}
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
                          <TabularAmount amount={avg} currency={currency} decimals={0} privacyMask={privacyMask} />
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
                              privacyMask={privacyMask}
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
                            privacyMask={privacyMask}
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
                            privacyMask={privacyMask}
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
                        <TabularAmount amount={avg} currency={currency} decimals={0} privacyMask={privacyMask} />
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
                            privacyMask={privacyMask}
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
                        <TabularAmount amount={avg} currency={currency} decimals={0} privacyMask={privacyMask} />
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
                            privacyMask={privacyMask}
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
                          privacyMask={privacyMask}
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
                          <span>{privacyMask ? '••%' : `${p.savingsRatePct.toFixed(0)}%`}</span>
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
                      return avg !== null
                        ? privacyMask
                          ? '••%'
                          : `${avg.toFixed(0)}%`
                        : '—';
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

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
            <div>
              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Cash &amp; Savings
              </span>
              <TabularAmount
                amount={mobileTotals.cashAndSavings}
                currency={currency}
                decimals={0}
                privacyMask={privacyMask}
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
                privacyMask={privacyMask}
                className="block text-sm font-semibold mt-0.5"
              />
            </div>
            <div>
              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Other Assets
              </span>
              <TabularAmount
                amount={mobileTotals.otherAssets}
                currency={currency}
                decimals={0}
                privacyMask={privacyMask}
                className="block text-sm font-semibold mt-0.5"
              />
            </div>
            <div>
              <span className="text-[11px] text-coral">Liabilities</span>
              <TabularAmount
                amount={mobileTotals.liabilities > 0 ? -mobileTotals.liabilities : 0}
                currency={currency}
                decimals={0}
                privacyMask={privacyMask}
                className="block text-sm font-semibold text-coral mt-0.5"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Net Worth
              </span>
              <TabularAmount
                amount={mobileTotals.nw}
                currency={currency}
                decimals={0}
                privacyMask={privacyMask}
                className="block text-sm font-semibold text-sage-mint mt-0.5"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={privacyMask}
            onClick={handlePrefillFromPrevMonth}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Pre-fill from {addMonthsToYearMonth(mobileMonth, -1)}</span>
          </button>
        </Card>

        {/* Mobile Section 1: Cash & Savings */}
        <CollapsibleMobileCard
          title="Cash & Savings"
          count={mobileCashSavingsAccounts.length}
          collapsed={Boolean(collapsedSections['cash_savings'])}
          onToggle={() => toggleSection('cash_savings')}
        >
          {mobileCashSavingsAccounts.length === 0 ? (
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
              {mobileCashSavingsAccounts.map((acc) => (
                <MobileAccountInputRow
                  key={acc.id}
                  account={acc}
                  currency={currency}
                  privacyMask={privacyMask}
                  value={mobileAccDraft[acc.id] ?? '0'}
                  onChange={(val) => {
                    draftDirtyRef.current = true;
                    setMobileAccDraft((prev) => ({ ...prev, [acc.id]: val }));
                  }}
                  onRetire={() => setRetireTarget({ kind: 'account', account: acc })}
                />
              ))}
            </div>
          )}
        </CollapsibleMobileCard>

        {/* Mobile Section 2: Per-Portfolio Holdings */}
        {mobileHoldingsByPortfolio.length === 0 ? (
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
          mobileHoldingsByPortfolio.map(([groupName, groupHoldings]) => {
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
                    const isTradeTracked = holdingsWithTrades.has(h.id);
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
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold truncate">
                              {h.symbol}{' '}
                              <span className="text-[11px] font-normal text-ink-muted-light dark:text-ink-muted-dark">
                                {h.asset_class}
                              </span>
                            </span>
                            <button
                              type="button"
                              data-testid={`mobile-retire-holding-${h.id}`}
                              onClick={() =>
                                setRetireTarget({ kind: 'holding', holding: h })
                              }
                              title="Lifecycle / Retire"
                              aria-label={`Lifecycle for ${h.symbol}`}
                              className="p-1 rounded-md text-ink-muted-light/60 dark:text-ink-muted-dark/60 hover:text-pine dark:hover:text-pine-text hover:bg-black/5 dark:hover:bg-white/5 shrink-0 transition-colors cursor-pointer"
                            >
                              <Archive className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <TabularAmount
                            amount={total}
                            currency={currency}
                            privacyMask={privacyMask}
                            className="text-sm font-semibold shrink-0"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark mb-0.5">
                              Shares
                            </label>
                            {privacyMask ? (
                              <div className="w-full rounded-xl px-2.5 py-1.5 text-sm tabular-nums bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.06] dark:border-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark">
                                ••••
                              </div>
                            ) : (
                              <input
                                type="number"
                                step="any"
                                disabled={isTradeTracked}
                                value={draft.shares}
                                onChange={(e) => {
                                  if (isTradeTracked) return;
                                  draftDirtyRef.current = true;
                                  setMobileEtfDraft((prev) => ({
                                    ...prev,
                                    [h.id]: { ...draft, shares: e.target.value },
                                  }));
                                }}
                                className={[
                                  'w-full rounded-xl px-2.5 py-1.5 text-sm tabular-nums border border-black/[0.06] dark:border-white/[0.08]',
                                  isTradeTracked
                                    ? 'bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 text-ink-muted-light dark:text-ink-muted-dark cursor-not-allowed opacity-75'
                                    : 'bg-surface-light dark:bg-surface-dark',
                                ].join(' ')}
                              />
                            )}
                            <span className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark mt-0.5">
                              {isTradeTracked
                                ? 'Auto from Portfolio trades'
                                : 'Manual shares (no Portfolio trades)'}
                            </span>
                          </div>
                          <div>
                            <label className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark mb-0.5">
                              Unit Price ({currency})
                            </label>
                            {privacyMask ? (
                              <div className="w-full rounded-xl px-2.5 py-1.5 text-sm tabular-nums bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.06] dark:border-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark">
                                {currency}••••
                              </div>
                            ) : (
                              <input
                                type="number"
                                step="any"
                                value={draft.unitPrice}
                                onChange={(e) => {
                                  draftDirtyRef.current = true;
                                  setMobileEtfDraft((prev) => ({
                                    ...prev,
                                    [h.id]: { ...draft, unitPrice: e.target.value },
                                  }));
                                }}
                                className="w-full rounded-xl px-2.5 py-1.5 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
                              />
                            )}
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
        {mobileAssetAccounts.length > 0 && (
          <CollapsibleMobileCard
            title="Assets"
            count={mobileAssetAccounts.length}
            collapsed={Boolean(collapsedSections['assets'])}
            onToggle={() => toggleSection('assets')}
          >
            <div className="space-y-2.5">
              {mobileAssetAccounts.map((acc) => (
                <MobileAccountInputRow
                  key={acc.id}
                  account={acc}
                  currency={currency}
                  privacyMask={privacyMask}
                  value={mobileAccDraft[acc.id] ?? '0'}
                  onChange={(val) => {
                    draftDirtyRef.current = true;
                    setMobileAccDraft((prev) => ({ ...prev, [acc.id]: val }));
                  }}
                  onRetire={() => setRetireTarget({ kind: 'account', account: acc })}
                />
              ))}
            </div>
          </CollapsibleMobileCard>
        )}

        {/* Mobile Section 4: Liabilities */}
        {mobileLiabilityAccounts.length > 0 && (
          <CollapsibleMobileCard
            title="Liabilities"
            count={mobileLiabilityAccounts.length}
            tone="coral"
            collapsed={Boolean(collapsedSections['liabilities'])}
            onToggle={() => toggleSection('liabilities')}
          >
            <div className="space-y-2.5">
              {mobileLiabilityAccounts.map((acc) => (
                <MobileAccountInputRow
                  key={acc.id}
                  account={acc}
                  currency={currency}
                  privacyMask={privacyMask}
                  value={mobileAccDraft[acc.id] ?? '0'}
                  onChange={(val) => {
                    draftDirtyRef.current = true;
                    setMobileAccDraft((prev) => ({ ...prev, [acc.id]: val }));
                  }}
                  onRetire={() => setRetireTarget({ kind: 'account', account: acc })}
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
          disabled={savingMobile || privacyMask}
          onClick={handleSaveMobileCheckIn}
          className="w-full rounded-2xl py-3 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {privacyMask
            ? 'Disable privacy mode to save check-in'
            : savingMobile
              ? 'Saving…'
              : `Save ${mobileMonth} Check-In`}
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
        subtitle={
          editingEtfCell && holdingsWithTrades.has(editingEtfCell.holding.id)
            ? 'Shares are auto-derived from Portfolio trades — update unit price for this month'
            : 'Update shares and unit price for this month'
        }
        maxWidthClass="sm:max-w-sm"
      >
        {editingEtfCell && (() => {
          const isTradeTracked = holdingsWithTrades.has(editingEtfCell.holding.id);
          return (
            <form onSubmit={commitEtfCell} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                    Shares
                  </label>
                  <input
                    type="number"
                    step="any"
                    autoFocus={!isTradeTracked}
                    disabled={isTradeTracked}
                    value={editingEtfCell.shares}
                    onChange={(e) => {
                      if (isTradeTracked) return;
                      setEditingEtfCell({
                        ...editingEtfCell,
                        shares: e.target.value,
                      });
                    }}
                    className={[
                      'w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]',
                      isTradeTracked ? 'opacity-70 cursor-not-allowed' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  />
                  {isTradeTracked && (
                    <span className="block text-[11px] text-ink-muted-light dark:text-ink-muted-dark mt-1">
                      Auto from Portfolio trades
                    </span>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                    Unit Price ({currency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    autoFocus={isTradeTracked}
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
                  privacyMask={privacyMask}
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
          );
        })()}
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
              aria-label="Check-in month"
              onChange={(e) => {
                if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                  setMobileMonth(e.target.value);
                }
              }}
              className="rounded-2xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
            />
            <button
              type="button"
              disabled={privacyMask}
              onClick={handlePrefillFromPrevMonth}
              className="rounded-full px-3.5 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-80 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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
              privacyMask={privacyMask}
              className="text-lg font-bold"
            />
          </div>

          {privacyMask ? (
            <div className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.06] dark:border-white/[0.08] p-4 text-center space-y-2.5">
              <EyeOff className="w-5 h-5 text-coral mx-auto" />
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                Privacy mode is active — balances and holdings are hidden until you reveal them.
              </p>
              {onDisablePrivacyMask && (
                <button
                  type="button"
                  onClick={onDisablePrivacyMask}
                  className="rounded-full px-4 py-1.5 text-xs font-semibold bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer"
                >
                  Reveal to edit
                </button>
              )}
            </div>
          ) : (
            <>
              {mobileHoldingsByPortfolio.map(([groupName, groupHoldings]) => (
                <div key={groupName} className="space-y-2">
                  <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                    {groupName}
                  </span>
                  {groupHoldings.map((h) => {
                    const isTradeTracked = holdingsWithTrades.has(h.id);
                    const draft = mobileEtfDraft[h.id] ?? {
                      shares: '0',
                      unitPrice: '0',
                    };
                    return (
                      <div key={h.id} className="grid grid-cols-3 gap-2 items-center">
                        <div className="min-w-0">
                          <span className="block text-xs font-semibold truncate">{h.symbol}</span>
                          {isTradeTracked && (
                            <span className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark truncate">
                              Auto from Portfolio trades
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          step="any"
                          placeholder="Shares"
                          disabled={isTradeTracked}
                          title={
                            isTradeTracked ? 'Auto from Portfolio trades' : 'Shares'
                          }
                          value={draft.shares}
                          onChange={(e) => {
                            if (isTradeTracked) return;
                            draftDirtyRef.current = true;
                            setMobileEtfDraft((prev) => ({
                              ...prev,
                              [h.id]: { ...draft, shares: e.target.value },
                            }));
                          }}
                          className={[
                            'rounded-xl px-2.5 py-1.5 text-xs tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]',
                            isTradeTracked ? 'opacity-70 cursor-not-allowed' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        />
                        <input
                          type="number"
                          step="any"
                          placeholder="Price"
                          value={draft.unitPrice}
                          onChange={(e) => {
                            draftDirtyRef.current = true;
                            setMobileEtfDraft((prev) => ({
                              ...prev,
                              [h.id]: { ...draft, unitPrice: e.target.value },
                            }));
                          }}
                          className="rounded-xl px-2.5 py-1.5 text-xs tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                        />
                      </div>
                    );
                  })}
                </div>
              ))}

              {mobileCashSavingsAccounts.length > 0 && (
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                    Cash &amp; Savings
                  </span>
                  {mobileCashSavingsAccounts.map((acc) => (
                    <div key={acc.id} className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium truncate">{acc.name}</span>
                      <input
                        type="number"
                        step="any"
                        value={mobileAccDraft[acc.id] ?? ''}
                        onChange={(e) => {
                          draftDirtyRef.current = true;
                          setMobileAccDraft((prev) => ({
                            ...prev,
                            [acc.id]: e.target.value,
                          }));
                        }}
                        className="w-32 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                      />
                    </div>
                  ))}
                </div>
              )}

              {mobileAssetAccounts.length > 0 && (
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                    Assets
                  </span>
                  {mobileAssetAccounts.map((acc) => (
                    <div key={acc.id} className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium truncate">{acc.name}</span>
                      <input
                        type="number"
                        step="any"
                        value={mobileAccDraft[acc.id] ?? ''}
                        onChange={(e) => {
                          draftDirtyRef.current = true;
                          setMobileAccDraft((prev) => ({
                            ...prev,
                            [acc.id]: e.target.value,
                          }));
                        }}
                        className="w-32 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                      />
                    </div>
                  ))}
                </div>
              )}

              {mobileLiabilityAccounts.length > 0 && (
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-coral">
                    Liabilities (owed balance)
                  </span>
                  {mobileLiabilityAccounts.map((acc) => (
                    <div key={acc.id} className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-coral truncate">{acc.name}</span>
                      <input
                        type="number"
                        step="any"
                        value={mobileAccDraft[acc.id] ?? ''}
                        onChange={(e) => {
                          draftDirtyRef.current = true;
                          setMobileAccDraft((prev) => ({
                            ...prev,
                            [acc.id]: e.target.value,
                          }));
                        }}
                        className="w-32 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                      />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          <button
            type="button"
            disabled={savingMobile || privacyMask}
            onClick={async () => {
              const ok = await handleSaveMobileCheckIn();
              if (ok) setDesktopCheckInOpen(false);
            }}
            className="w-full rounded-full py-3 text-sm font-semibold bg-sage-mint text-white shadow-sm hover:opacity-95 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {savingMobile ? 'Saving…' : `Save ${mobileMonth} Snapshot`}
          </button>
        </div>
      </BottomSheetOrModal>

      {/* Add Account / Asset / Liability & Add Holding Modals */}
      <AddAccountModal
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
        defaultCurrency={defaultCurrencyCode}
        onSubmit={onAddAccount}
      />
      <AddEtfModal
        open={addEtfOpen}
        onClose={() => setAddEtfOpen(false)}
        defaultCurrency={defaultCurrencyCode}
        existingPortfolioGroups={existingPortfolioGroups}
        onSubmit={onAddEtf}
      />
      <RetireEntityModal
        open={retireTarget !== null}
        entity={retireTarget}
        lastSnapshotYm={
          retireTarget
            ? retireTarget.kind === 'account'
              ? latestAccSnapYm.get(retireTarget.account.id) ?? null
              : latestHoldingSnapYm.get(retireTarget.holding.id) ?? null
            : null
        }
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
      <BottomSheetOrModal
        open={confirmDeleteMonth !== null}
        onClose={() => {
          if (!deletingMonth) setConfirmDeleteMonth(null);
        }}
        title={confirmDeleteMonth ? `Delete ${confirmDeleteMonth} snapshot?` : 'Delete snapshot?'}
        subtitle="Clears all account and holding balances recorded for this month"
        maxWidthClass="sm:max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark leading-relaxed">
            This will remove the monthly snapshot for{' '}
            <span className="font-semibold text-ink-light dark:text-ink-dark">
              {confirmDeleteMonth}
            </span>{' '}
            along with all its account and holding entries so it no longer appears in analytics or projections.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={deletingMonth}
              onClick={() => setConfirmDeleteMonth(null)}
              className="rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="confirm-delete-month-btn"
              disabled={deletingMonth}
              onClick={async () => {
                if (!confirmDeleteMonth || !onDeleteMonthlySnapshot) return;
                setDeletingMonth(true);
                setSaveError(null);
                try {
                  await onDeleteMonthlySnapshot(confirmDeleteMonth);
                  setConfirmDeleteMonth(null);
                } catch (err) {
                  setSaveError(
                    err instanceof Error
                      ? err.message
                      : 'Failed to delete monthly snapshot.',
                  );
                } finally {
                  setDeletingMonth(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold bg-coral text-white hover:opacity-95 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deletingMonth ? 'Deleting…' : 'Delete Month'}</span>
            </button>
          </div>
        </div>
      </BottomSheetOrModal>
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
  privacyMask?: boolean;
  value: string;
  onChange: (val: string) => void;
  onRetire?: () => void;
}

const MobileAccountInputRow: React.FC<MobileAccountInputRowProps> = ({
  account,
  currency,
  privacyMask = false,
  value,
  onChange,
  onRetire,
}) => (
  <div className="flex items-center justify-between gap-2">
    <div className="flex items-center gap-1.5 min-w-0 flex-1">
      <label className="text-sm font-medium truncate">{account.name}</label>
      {onRetire && (
        <button
          type="button"
          data-testid={`mobile-retire-account-${account.id}`}
          onClick={onRetire}
          title="Lifecycle / Retire"
          aria-label={`Lifecycle for ${account.name}`}
          className="p-1 rounded-md text-ink-muted-light/60 dark:text-ink-muted-dark/60 hover:text-pine dark:hover:text-pine-text hover:bg-black/5 dark:hover:bg-white/5 shrink-0 transition-colors cursor-pointer"
        >
          <Archive className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
    <div className="relative w-32 shrink-0">
      {privacyMask ? (
        <div className="w-full rounded-xl px-2.5 py-1.5 text-right text-sm tabular-nums bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.06] dark:border-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark">
          {currency}••••
        </div>
      ) : (
        <>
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
        </>
      )}
    </div>
  </div>
);
