import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  EyeOff,
  GitBranch,
  LayoutList,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table2,
  Tags,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { normalizeLedger } from '../domain/ledger';
import type { Category, Transaction } from '../types/models';
import {
  BottomSheetOrModal,
  Card,
  DatePickerField,
  PillBadge,
  SegmentedControl,
  TabularAmount,
} from '../components/ui';
import { getCategoryColor, getCategoryIcon } from '../components/ui/CategoryIcon';
import {
  CsvImportModal,
  type CsvImportRowInput,
} from '../components/forms/CsvImportModal';

export interface LedgerScreenProps {
  transactions: readonly Transaction[];
  categories: readonly Category[];
  currency?: string;
  privacyMask?: boolean;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onAddTransaction: () => void;
  onEditTransaction: (tx: Transaction) => void;
  onDuplicateTransaction?: (tx: Transaction) => void;
  onDeleteTransaction: (id: string) => Promise<void> | void;
  onManageCategories?: () => void;
  onImportCsv?: (rows: CsvImportRowInput[]) => Promise<void> | void;
  onBulkUpdateCategory?: (
    ids: string[],
    category: {
      category_id: string | null;
      primary_category: string;
      secondary_category: string;
    },
  ) => Promise<void> | void;
  onBulkToggleExclude?: (ids: string[], exclude: boolean) => Promise<void> | void;
  onBulkMoveToTrash?: (ids: string[]) => Promise<void> | void;
  onRestoreTransaction?: (id: string) => Promise<void> | void;
  onHardDeleteTransaction?: (id: string) => Promise<void> | void;
  settings?: Record<string, string>;
  onSaveSetting?: (key: string, value: string) => Promise<void> | void;
}

type ViewMode = 'list' | 'table';
type TypeBadgeFilter =
  | 'all'
  | 'withdrawal'
  | 'deposit'
  | 'refund'
  | 'split'
  | 'excluded';

interface SavedLedgerView {
  id: string;
  name: string;
  search: string;
  typeFilter: TypeBadgeFilter;
  selectedYear: string;
  selectedMonth: string;
  dateFrom: string;
  dateTo: string;
  selectedCategories: string[];
  viewMode: ViewMode;
}

const LEDGER_PAGE_STEP = 100;

function toLocalIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDateLocal(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatDayHeaderLabel(iso: string): string {
  const d = parseIsoDateLocal(iso);
  if (!d) return iso;
  const now = new Date();
  const todayIso = toLocalIso(now);
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const yesterdayIso = toLocalIso(yest);

  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(d);
  const day = d.getDate();
  const month = new Intl.DateTimeFormat('en-US', { month: 'short' }).format(d);
  if (iso === todayIso) return `Today · ${weekday}, ${day} ${month}`;
  if (iso === yesterdayIso) return `Yesterday · ${weekday}, ${day} ${month}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${weekday}, ${day} ${month}`;
  }
  return `${weekday}, ${day} ${month} ${d.getFullYear()}`;
}

function formatDatePill(iso: string): string {
  const d = parseIsoDateLocal(iso);
  if (!d) return iso;
  const day = String(d.getDate()).padStart(2, '0');
  const month = new Intl.DateTimeFormat('en-US', { month: 'short' }).format(d);
  return `${day} ${month} ${d.getFullYear()}`;
}

function parseSavedViews(raw: string | undefined): SavedLedgerView[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedLedgerView[]) : [];
  } catch {
    return [];
  }
}

export const LedgerScreen: React.FC<LedgerScreenProps> = ({
  transactions,
  categories,
  currency = '€',
  privacyMask = false,
  searchInputRef,
  onAddTransaction,
  onEditTransaction,
  onDuplicateTransaction,
  onDeleteTransaction,
  onManageCategories,
  onImportCsv,
  onBulkUpdateCategory,
  onBulkToggleExclude,
  onBulkMoveToTrash,
  onRestoreTransaction,
  onHardDeleteTransaction,
  settings,
  onSaveSetting,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeBadgeFilter>('all');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [visibleCount, setVisibleCount] = useState<number>(LEDGER_PAGE_STEP);

  // Dropdowns & Drawers
  const [catDropdownOpen, setCatDropdownOpen] = useState(false);
  const [viewsDropdownOpen, setViewsDropdownOpen] = useState(false);
  const catDropdownRef = useRef<HTMLDivElement>(null);
  const viewsDropdownRef = useRef<HTMLDivElement>(null);
  const bulkCatPickerRef = useRef<HTMLDivElement>(null);
  const [savedViews, setSavedViews] = useState<SavedLedgerView[]>(() =>
    parseSavedViews(settings?.ledger_saved_views_json),
  );
  useEffect(() => {
    setSavedViews(parseSavedViews(settings?.ledger_saved_views_json));
  }, [settings?.ledger_saved_views_json]);
  useEffect(() => {
    setVisibleCount(LEDGER_PAGE_STEP);
  }, [
    search,
    typeFilter,
    selectedYear,
    selectedMonth,
    dateFrom,
    dateTo,
    selectedCategories,
    viewMode,
  ]);
  const [newViewName, setNewViewName] = useState('');
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Multi-select & Bulk Actions
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCatPickerOpen, setBulkCatPickerOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [trashBusyId, setTrashBusyId] = useState<string | null>(null);
  const [trashError, setTrashError] = useState<string | null>(null);
  const [confirmHardDeleteId, setConfirmHardDeleteId] = useState<string | null>(
    null,
  );

  useEffect(() => {
    if (!catDropdownOpen && !viewsDropdownOpen && !bulkCatPickerOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (catDropdownOpen && catDropdownRef.current && !catDropdownRef.current.contains(target)) {
        setCatDropdownOpen(false);
      }
      if (viewsDropdownOpen && viewsDropdownRef.current && !viewsDropdownRef.current.contains(target)) {
        setViewsDropdownOpen(false);
      }
      if (bulkCatPickerOpen && bulkCatPickerRef.current && !bulkCatPickerRef.current.contains(target)) {
        setBulkCatPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (catDropdownOpen || viewsDropdownOpen || bulkCatPickerOpen)) {
        e.stopPropagation();
        setCatDropdownOpen(false);
        setViewsDropdownOpen(false);
        setBulkCatPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [catDropdownOpen, viewsDropdownOpen, bulkCatPickerOpen]);

  const activeTxs = useMemo(
    () =>
      transactions
        .filter((t) => t.deleted_at_ms === null)
        .sort((a, b) =>
          b.date !== a.date
            ? b.date.localeCompare(a.date)
            : b.created_at_ms - a.created_at_ms,
        ),
    [transactions],
  );

  const trashedTxs = useMemo(
    () =>
      transactions
        .filter((t) => t.deleted_at_ms !== null)
        .sort((a, b) => (b.deleted_at_ms ?? 0) - (a.deleted_at_ms ?? 0)),
    [transactions],
  );

  // Keep selectedIds pruned to activeTxs
  useEffect(() => {
    const activeSet = new Set(activeTxs.map((t) => t.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (activeSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [activeTxs]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const t of activeTxs) {
      if (t.date.length >= 4) years.add(t.date.slice(0, 4));
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [activeTxs]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    for (const t of activeTxs) {
      if (t.date.length >= 7) {
        if (selectedYear === 'ALL' || t.date.startsWith(selectedYear)) {
          months.add(t.date.slice(0, 7));
        }
      }
    }
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [activeTxs, selectedYear]);

  const primaryCategories = useMemo(() => {
    const seen = new Set<string>();
    for (const t of activeTxs) {
      if (t.primary_category) seen.add(t.primary_category);
    }
    for (const c of categories) {
      if (c.deleted_at_ms === null && c.is_archived === 0 && c.primary_name) {
        seen.add(c.primary_name);
      }
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [activeTxs, categories]);

  const activeCategoryRows = useMemo(
    () =>
      categories
        .filter((c) => c.deleted_at_ms === null && c.is_archived === 0)
        .slice()
        .sort(
          (a, b) =>
            a.sort_order - b.sort_order ||
            a.primary_name.localeCompare(b.primary_name) ||
            a.secondary_name.localeCompare(b.secondary_name),
        ),
    [categories],
  );

  const categoryMetaMap = useMemo(() => {
    const primaryMap = new Map<string, { color: string; iconKey: string }>();
    const exactMap = new Map<string, { color: string; iconKey: string }>();
    for (const c of categories) {
      const color = getCategoryColor(c.primary_name, c.color_hex);
      const entry = { color, iconKey: c.icon_key };
      if (!primaryMap.has(c.primary_name)) {
        primaryMap.set(c.primary_name, entry);
      }
      exactMap.set(`${c.primary_name}::${c.secondary_name}`, entry);
    }
    return { primaryMap, exactMap };
  }, [categories]);

  const selectedCategorySet = useMemo(
    () => new Set(selectedCategories),
    [selectedCategories],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeTxs.filter((t) => {
      if (typeFilter === 'withdrawal' && t.type !== 'withdrawal') return false;
      if (typeFilter === 'deposit' && t.type !== 'deposit') return false;
      if (typeFilter === 'refund' && t.refund_of_tx_id === null) return false;
      if (
        typeFilter === 'split' &&
        t.type !== 'split_parent' &&
        t.parent_tx_id === null
      ) {
        return false;
      }
      if (typeFilter === 'excluded' && t.exclude_from_stats !== 1) return false;

      if (dateFrom && t.date < dateFrom) return false;
      if (dateTo && t.date > dateTo) return false;

      if (!dateFrom && !dateTo) {
        if (selectedMonth !== 'ALL') {
          if (!t.date.startsWith(selectedMonth)) return false;
        } else if (selectedYear !== 'ALL') {
          if (!t.date.startsWith(selectedYear)) return false;
        }
      }

      if (
        selectedCategorySet.size > 0 &&
        !selectedCategorySet.has(t.primary_category)
      ) {
        return false;
      }

      if (q) {
        const hay =
          `${t.primary_category} ${t.secondary_category} ${t.notes} ${t.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    activeTxs,
    typeFilter,
    dateFrom,
    dateTo,
    selectedMonth,
    selectedYear,
    selectedCategorySet,
    search,
  ]);

  const displayedTxs = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );

  // Route summary math through normalizeLedger so split_parent is never double-counted,
  // refund_of_tx_id nets against expenses, and exclude_from_stats === 1 is excluded.
  const fullLedger = useMemo(() => normalizeLedger(activeTxs), [activeTxs]);

  const summary = useMemo(() => {
    const filteredIds = new Set(filtered.map((t) => t.id));
    let income = 0;
    let expenses = 0;
    for (const entry of fullLedger.leafEntries) {
      if (!filteredIds.has(entry.tx.id)) continue;
      if (entry.kind === 'income') {
        income += entry.netAmount;
      } else {
        expenses += entry.netAmount;
      }
    }
    const saved = income - expenses;
    const savedPct = income > 0 ? (saved / income) * 100 : 0;
    return { income, expenses, saved, savedPct };
  }, [filtered, fullLedger]);

  const hasActiveFilters =
    search !== '' ||
    typeFilter !== 'all' ||
    selectedYear !== 'ALL' ||
    selectedMonth !== 'ALL' ||
    dateFrom !== '' ||
    dateTo !== '' ||
    selectedCategories.length > 0;

  const activeSheetFilterCount =
    (selectedYear !== 'ALL' ? 1 : 0) +
    (selectedMonth !== 'ALL' ? 1 : 0) +
    (dateFrom !== '' || dateTo !== '' ? 1 : 0) +
    selectedCategories.length;

  const handleResetFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setSelectedYear('ALL');
    setSelectedMonth('ALL');
    setDateFrom('');
    setDateTo('');
    setSelectedCategories([]);
  };

  const handleSaveCurrentView = () => {
    const trimmed = newViewName.trim();
    if (!trimmed) return;
    const nextView: SavedLedgerView = {
      id: `${Date.now()}`,
      name: trimmed,
      search,
      typeFilter,
      selectedYear,
      selectedMonth,
      dateFrom,
      dateTo,
      selectedCategories,
      viewMode,
    };
    const updated = [nextView, ...savedViews];
    setSavedViews(updated);
    onSaveSetting?.('ledger_saved_views_json', JSON.stringify(updated));
    setNewViewName('');
    setViewsDropdownOpen(false);
  };

  const handleApplyView = (view: SavedLedgerView) => {
    setSearch(view.search);
    setTypeFilter(view.typeFilter);
    setSelectedYear(view.selectedYear);
    setSelectedMonth(view.selectedMonth);
    setDateFrom(view.dateFrom);
    setDateTo(view.dateTo);
    setSelectedCategories(view.selectedCategories);
    setViewMode(view.viewMode);
    setViewsDropdownOpen(false);
  };

  const handleDeleteSavedView = (id: string) => {
    const updated = savedViews.filter((v) => v.id !== id);
    setSavedViews(updated);
    onSaveSetting?.('ledger_saved_views_json', JSON.stringify(updated));
  };

  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);

  const handleRowSelect = (
    tx: Transaction,
    e: React.MouseEvent | React.ChangeEvent,
    source: 'row' | 'checkbox',
  ) => {
    const mouseEvent = e as React.MouseEvent;
    const isShift = Boolean(mouseEvent.shiftKey);
    const isCtrlOrMeta = Boolean(mouseEvent.ctrlKey || mouseEvent.metaKey);

    if (isShift) {
      e.preventDefault?.();
      const clickedIdx = displayedTxs.findIndex((t) => t.id === tx.id);
      const anchorIdx = selectionAnchorId
        ? displayedTxs.findIndex((t) => t.id === selectionAnchorId)
        : -1;
      const start = anchorIdx >= 0 ? Math.min(anchorIdx, clickedIdx) : clickedIdx;
      const end = anchorIdx >= 0 ? Math.max(anchorIdx, clickedIdx) : clickedIdx;
      if (clickedIdx >= 0) {
        setSelectedIds((prev) => {
          const next = isCtrlOrMeta ? new Set(prev) : new Set<string>();
          for (let i = start; i <= end; i++) {
            next.add(displayedTxs[i].id);
          }
          return next;
        });
        if (anchorIdx < 0) setSelectionAnchorId(tx.id);
      }
      return;
    }

    if (source === 'checkbox' || isCtrlOrMeta) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(tx.id)) next.delete(tx.id);
        else next.add(tx.id);
        return next;
      });
      setSelectionAnchorId(tx.id);
      return;
    }

    // Plain row click: open Edit when nothing is selected; otherwise single-select
    if (selectedIds.size === 0) {
      onEditTransaction(tx);
    } else {
      setSelectedIds(new Set([tx.id]));
      setSelectionAnchorId(tx.id);
    }
  };

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((t) => selectedIds.has(t.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
      setSelectionAnchorId(null);
    } else {
      setSelectedIds(new Set(filtered.map((t) => t.id)));
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        csvImportOpen ||
        trashOpen ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);
      if (isEditable) return;

      if (e.key === 'Escape' && selectedIds.size > 0) {
        setSelectedIds(new Set());
        setSelectionAnchorId(null);
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'a' &&
        filtered.length > 0
      ) {
        e.preventDefault();
        setSelectedIds(new Set(filtered.map((t) => t.id)));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedIds.size, filtered, csvImportOpen, trashOpen]);

  const groupedDisplayedTxs = useMemo(() => {
    const displayedIdSet = new Set(displayedTxs.map((t) => t.id));
    const leafNetByDate = new Map<string, number>();
    for (const entry of fullLedger.leafEntries) {
      if (!displayedIdSet.has(entry.tx.id)) continue;
      const signed = entry.kind === 'income' ? entry.netAmount : -entry.netAmount;
      leafNetByDate.set(
        entry.tx.date,
        (leafNetByDate.get(entry.tx.date) ?? 0) + signed,
      );
    }

    const groups: { date: string; txs: Transaction[]; netTotal: number }[] = [];
    const map = new Map<string, { date: string; txs: Transaction[]; netTotal: number }>();
    for (const tx of displayedTxs) {
      let grp = map.get(tx.date);
      if (!grp) {
        grp = {
          date: tx.date,
          txs: [],
          netTotal: leafNetByDate.get(tx.date) ?? 0,
        };
        map.set(tx.date, grp);
        groups.push(grp);
      }
      grp.txs.push(tx);
    }
    return groups;
  }, [displayedTxs, fullLedger]);

  const handleBulkCategoryApply = async (cat: Category) => {
    if (!onBulkUpdateCategory || selectedIds.size === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      await onBulkUpdateCategory(Array.from(selectedIds), {
        category_id: cat.id,
        primary_category: cat.primary_name,
        secondary_category: cat.secondary_name,
      });
      setBulkCatPickerOpen(false);
      setSelectedIds(new Set());
    } catch (err) {
      setBulkError(
        err instanceof Error ? err.message : 'Failed to update category.',
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkExcludeToggle = async () => {
    if (!onBulkToggleExclude || selectedIds.size === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const selectedTxs = activeTxs.filter((t) => selectedIds.has(t.id));
      const allExcluded = selectedTxs.every((t) => t.exclude_from_stats === 1);
      await onBulkToggleExclude(Array.from(selectedIds), !allExcluded);
      setSelectedIds(new Set());
    } catch (err) {
      setBulkError(
        err instanceof Error ? err.message : 'Failed to toggle exclude state.',
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkTrash = async () => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const ids = Array.from(selectedIds);
      if (onBulkMoveToTrash) {
        await onBulkMoveToTrash(ids);
      } else {
        for (const id of ids) {
          await onDeleteTransaction(id);
        }
      }
      setSelectedIds(new Set());
    } catch (err) {
      setBulkError(
        err instanceof Error ? err.message : 'Failed to move transactions to trash.',
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const renderTxBadges = (tx: Transaction) => {
    const isSplit = tx.type === 'split_parent' || tx.parent_tx_id !== null;
    const isRefund = tx.refund_of_tx_id !== null;
    const isExcluded = tx.exclude_from_stats === 1;
    if (!isSplit && !isRefund && !isExcluded) return null;

    return (
      <span className="inline-flex items-center gap-1 flex-wrap">
        {isSplit && (
          <PillBadge size="sm" variant="lavender">
            <GitBranch className="w-2.5 h-2.5" />
            <span>{tx.type === 'split_parent' ? 'Split' : 'Split item'}</span>
          </PillBadge>
        )}
        {isRefund && (
          <PillBadge size="sm" variant="mint">
            <Undo2 className="w-2.5 h-2.5" />
            <span>Refund</span>
          </PillBadge>
        )}
        {isExcluded && (
          <PillBadge size="sm" variant="amber">
            <EyeOff className="w-2.5 h-2.5" />
            <span>Excluded</span>
          </PillBadge>
        )}
      </span>
    );
  };

  return (
    <div className="space-y-4 pb-16" data-testid="ledger-screen">
      {/* Header (flat on canvas) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Transactions</h1>
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
            {filtered.length > visibleCount
              ? `Showing ${visibleCount} of ${filtered.length} transactions`
              : `${filtered.length} transaction${filtered.length === 1 ? '' : 's'}`}
            {dateFrom || dateTo
              ? ` (${dateFrom || '…'} to ${dateTo || '…'})`
              : selectedMonth !== 'ALL'
                ? ` in ${selectedMonth}`
                : selectedYear !== 'ALL'
                  ? ` in ${selectedYear}`
                  : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* List / Table Toggle */}
          <div className="inline-flex rounded-full p-0.5 bg-surface-muted-light dark:bg-canvas-dark/80 border border-black/[0.05] dark:border-white/[0.04]">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="List view"
              data-testid="ledger-view-list"
              className={[
                'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                viewMode === 'list'
                  ? 'bg-surface-light dark:bg-surface-muted-dark text-ink-light dark:text-white shadow-2xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                  : 'text-ink-muted-light dark:text-ink-muted-dark',
              ].join(' ')}
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              data-testid="ledger-view-table"
              className={[
                'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                viewMode === 'table'
                  ? 'bg-surface-light dark:bg-surface-muted-dark text-ink-light dark:text-white shadow-2xs dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                  : 'text-ink-muted-light dark:text-ink-muted-dark',
              ].join(' ')}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Table</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setTrashOpen(true)}
            data-testid="ledger-trash-btn"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark transition-colors cursor-pointer tabular-nums"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Trash ({trashedTxs.length})</span>
            <span className="sm:hidden">{trashedTxs.length}</span>
          </button>

          {onManageCategories && (
            <button
              type="button"
              onClick={onManageCategories}
              aria-label="Categories"
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark transition-colors cursor-pointer"
            >
              <Tags className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Categories</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setCsvImportOpen(true)}
            data-testid="ledger-import-csv-btn"
            aria-label="Import CSV"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Import CSV</span>
          </button>

          <button
            type="button"
            onClick={onAddTransaction}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 sm:py-2 text-xs font-semibold bg-sage-mint text-white hover:bg-pine-deep transition-colors cursor-pointer shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add transaction</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs (flat on canvas, 3-up on all viewports) */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Card padding="sm" className="rounded-2xl">
          <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Income
          </span>
          {privacyMask ? (
            <span className="block text-sm sm:text-lg font-semibold text-sage-mint dark:text-pine-text mt-0.5 tabular-nums">
              {currency}••••
            </span>
          ) : (
            <TabularAmount
              amount={summary.income}
              currency={currency}
              className="block text-sm sm:text-lg font-semibold text-sage-mint dark:text-pine-text mt-0.5"
            />
          )}
        </Card>
        <Card padding="sm" className="rounded-2xl">
          <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Expenses (net)
          </span>
          {privacyMask ? (
            <span className="block text-sm sm:text-lg font-semibold text-coral mt-0.5 tabular-nums">
              {currency}••••
            </span>
          ) : (
            <TabularAmount
              amount={summary.expenses}
              currency={currency}
              className="block text-sm sm:text-lg font-semibold text-coral mt-0.5"
            />
          )}
        </Card>
        <Card padding="sm" className="rounded-2xl">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              Saved
            </span>
            <PillBadge
              size="sm"
              variant={summary.savedPct >= 0 ? 'mint' : 'coral'}
              className="hidden sm:inline-flex"
            >
              <span className="tabular-nums">
                {privacyMask ? '••%' : `${summary.savedPct.toFixed(0)}%`}
              </span>
            </PillBadge>
          </div>
          {privacyMask ? (
            <span className="block text-sm sm:text-lg font-semibold mt-0.5 tabular-nums">
              {currency}••••
            </span>
          ) : (
            <TabularAmount
              amount={summary.saved}
              currency={currency}
              showSign
              className="block text-sm sm:text-lg font-semibold mt-0.5"
            />
          )}
        </Card>
      </div>

      {/* Search, Quick-Type Filters & Mobile Filters Pill (Desktop keeps inline controls) */}
      <div className="space-y-2.5">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="flex items-center gap-2 flex-1">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted-light dark:text-ink-muted-dark" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notes, categories, or dates… (press /)"
                data-testid="ledger-search-input"
                className="w-full rounded-full pl-9 pr-8 py-2 text-sm bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Mobile compact Filters pill */}
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              data-testid="ledger-mobile-filters-btn"
              className={[
                'lg:hidden inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium border transition-colors cursor-pointer shrink-0',
                activeSheetFilterCount > 0
                  ? 'bg-surface-light dark:bg-surface-muted-dark text-ink-light dark:text-white border-black/[0.1] dark:border-white/[0.1]'
                  : 'bg-surface-light dark:bg-surface-dark text-ink-muted-light dark:text-ink-muted-dark border-black/[0.06] dark:border-white/[0.04]',
              ].join(' ')}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filters</span>
              {activeSheetFilterCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold tabular-nums bg-sage-mint text-white">
                  {activeSheetFilterCount}
                </span>
              )}
            </button>
          </div>

          <div className="overflow-x-auto no-scrollbar">
            <SegmentedControl<TypeBadgeFilter>
              size="sm"
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'withdrawal', label: 'Withdrawals' },
                { value: 'deposit', label: 'Deposits' },
                { value: 'refund', label: 'Refunds' },
                { value: 'split', label: 'Splits' },
                { value: 'excluded', label: 'Excluded' },
              ]}
            />
          </div>
        </div>

        {/* Desktop Inline Filter Controls (hidden on mobile < lg) */}
        <div className="hidden lg:flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by year"
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(e.target.value);
              setSelectedMonth('ALL');
              setDateFrom('');
              setDateTo('');
            }}
            className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] cursor-pointer"
          >
            <option value="ALL">All Years</option>
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by month"
            value={selectedMonth}
            onChange={(e) => {
              setSelectedMonth(e.target.value);
              setDateFrom('');
              setDateTo('');
            }}
            className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] cursor-pointer"
          >
            <option value="ALL">All Months</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          {/* Custom From - To Date Range */}
          <div className="inline-flex flex-wrap items-center gap-2 max-w-full text-xs">
            <div className="w-36">
              <DatePickerField
                id="ledger-filter-from-desktop"
                testId="ledger-filter-from"
                label=""
                placeholder="From date"
                value={dateFrom}
                onChange={setDateFrom}
                showQuickPills={false}
                clearable
                compact
                popoverOverlay
              />
            </div>
            <span className="text-ink-muted-light dark:text-ink-muted-dark">to</span>
            <div className="w-36">
              <DatePickerField
                id="ledger-filter-to-desktop"
                testId="ledger-filter-to"
                label=""
                placeholder="To date"
                value={dateTo}
                onChange={setDateTo}
                showQuickPills={false}
                clearable
                compact
                popoverOverlay
              />
            </div>
          </div>

          {/* Category Multi-Select */}
          <div className="relative" ref={catDropdownRef}>
            <button
              type="button"
              aria-expanded={catDropdownOpen}
              onClick={() => {
                setCatDropdownOpen((v) => !v);
                setViewsDropdownOpen(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] cursor-pointer"
            >
              <span>
                {selectedCategories.length === 0
                  ? 'Categories: All'
                  : `Categories (${selectedCategories.length})`}
              </span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {catDropdownOpen && (
              <div className="absolute left-0 mt-1.5 w-60 max-h-64 overflow-y-auto rounded-2xl bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08] shadow-lg p-2 z-30 space-y-1">
                <div className="flex items-center justify-between px-2 py-1 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  <span>Filter categories</span>
                  {selectedCategories.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCategories([])}
                      className="text-sage-mint hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {primaryCategories.map((cat) => {
                  const checked = selectedCategorySet.has(cat);
                  return (
                    <label
                      key={cat}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedCategories((prev) =>
                            checked
                              ? prev.filter((c) => c !== cat)
                              : [...prev, cat],
                          )
                        }
                        className="accent-sage-mint rounded"
                      />
                      <span className="truncate">{cat}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Saved Views Dropdown */}
          <div className="relative" ref={viewsDropdownRef}>
            <button
              type="button"
              aria-expanded={viewsDropdownOpen}
              onClick={() => {
                setViewsDropdownOpen((v) => !v);
                setCatDropdownOpen(false);
              }}
              data-testid="ledger-views-btn"
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.04] cursor-pointer"
            >
              <Bookmark className="w-3 h-3 text-sage-mint" />
              <span>Views ({savedViews.length})</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {viewsDropdownOpen && (
              <div className="absolute left-0 mt-1.5 w-64 rounded-2xl bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.08] shadow-lg p-2.5 z-30 space-y-2.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newViewName}
                    onChange={(e) => setNewViewName(e.target.value)}
                    placeholder="Save current filter…"
                    className="flex-1 rounded-lg px-2.5 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.06] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCurrentView}
                    disabled={!newViewName.trim()}
                    className="rounded-lg px-2.5 py-1.5 text-xs font-medium bg-sage-mint text-white disabled:opacity-40 cursor-pointer"
                  >
                    Save
                  </button>
                </div>

                {savedViews.length === 0 ? (
                  <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark px-1">
                    No saved views yet.
                  </p>
                ) : (
                  <div className="space-y-1 max-h-44 overflow-y-auto">
                    {savedViews.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyView(v)}
                          className="flex-1 text-left truncate font-medium cursor-pointer"
                        >
                          {v.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedView(v.id)}
                          aria-label={`Delete view ${v.name}`}
                          className="p-1 text-ink-muted-light hover:text-coral cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium text-coral hover:bg-coral/10 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile Filters Bottom Sheet */}
      <BottomSheetOrModal
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        title="Filters"
        subtitle="Narrow transactions by date, category, or saved views"
        footer={
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleResetFilters}
              disabled={!hasActiveFilters}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium text-coral hover:bg-coral/10 disabled:opacity-40 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset all</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(false)}
              className="rounded-full px-5 py-2 text-xs font-semibold bg-sage-mint text-white hover:bg-pine-deep transition-colors cursor-pointer"
            >
              Done ({filtered.length})
            </button>
          </div>
        }
      >
        <div className="space-y-4 text-xs">
          {/* Year & Month */}
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark block">
                Year
              </span>
              <select
                aria-label="Filter by year (mobile)"
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(e.target.value);
                  setSelectedMonth('ALL');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="w-full rounded-xl px-3 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.06]"
              >
                <option value="ALL">All Years</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark block">
                Month
              </span>
              <select
                aria-label="Filter by month (mobile)"
                value={selectedMonth}
                onChange={(e) => {
                  setSelectedMonth(e.target.value);
                  setDateFrom('');
                  setDateTo('');
                }}
                className="w-full rounded-xl px-3 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.06]"
              >
                <option value="ALL">All Months</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Custom Date Range */}
          <div className="space-y-2.5">
            <DatePickerField
              id="ledger-filter-from-mobile"
              testId="ledger-filter-from-mobile"
              label="From date"
              placeholder="Any start date"
              value={dateFrom}
              onChange={setDateFrom}
              showQuickPills={false}
              clearable
              compact
            />
            <DatePickerField
              id="ledger-filter-to-mobile"
              testId="ledger-filter-to-mobile"
              label="To date"
              placeholder="Any end date"
              value={dateTo}
              onChange={setDateTo}
              showQuickPills={false}
              clearable
              compact
            />
          </div>

          {/* Categories */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark">
                Categories {selectedCategories.length > 0 ? `(${selectedCategories.length})` : ''}
              </span>
              {selectedCategories.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className="text-[11px] text-sage-mint hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
              {primaryCategories.map((cat) => {
                const checked = selectedCategorySet.has(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      setSelectedCategories((prev) =>
                        checked
                          ? prev.filter((c) => c !== cat)
                          : [...prev, cat],
                      )
                    }
                    className={[
                      'rounded-full px-3 py-1 text-xs font-medium border transition-colors cursor-pointer',
                      checked
                        ? 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-white border-black/[0.15] dark:border-white/[0.2]'
                        : 'bg-transparent text-ink-muted-light dark:text-ink-muted-dark border-black/[0.06] dark:border-white/[0.06]',
                    ].join(' ')}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Saved Views */}
          <div className="space-y-2 pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
            <span className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark block">
              Saved Views ({savedViews.length})
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                placeholder="Save current filter…"
                className="flex-1 rounded-xl px-3 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.06] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveCurrentView}
                disabled={!newViewName.trim()}
                className="rounded-xl px-3 py-1.5 text-xs font-semibold bg-sage-mint text-white disabled:opacity-40 cursor-pointer"
              >
                Save
              </button>
            </div>
            {savedViews.length > 0 && (
              <div className="space-y-1">
                {savedViews.map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/60"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        handleApplyView(v);
                        setMobileFiltersOpen(false);
                      }}
                      className="flex-1 text-left truncate font-medium cursor-pointer"
                    >
                      {v.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedView(v.id)}
                      aria-label={`Delete view ${v.name}`}
                      className="p-1 text-ink-muted-light hover:text-coral cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </BottomSheetOrModal>

      {/* Transactions List or Dense Multi-Column Table */}
      <Card padding="none">
        {activeTxs.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-ink-light dark:text-ink-dark">
                No transactions yet
              </p>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark max-w-xs mx-auto">
                Start tracking your spending and income by logging your first transaction or importing a CSV.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={onAddTransaction}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold bg-sage-mint text-white shadow-xs hover:opacity-95 transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add first transaction</span>
              </button>
              <button
                type="button"
                onClick={() => setCsvImportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import CSV</span>
              </button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <p className="text-sm font-medium text-ink-light dark:text-ink-dark">
              No matching transactions
            </p>
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              Try clearing your filters or add a new transaction.
            </p>
          </div>
        ) : viewMode === 'table' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] dark:border-white/[0.08] bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-ink-muted-light dark:text-ink-muted-dark">
                  <th className="py-2.5 pl-4 pr-2 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all visible transactions"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="accent-sage-mint rounded cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-2.5 font-medium whitespace-nowrap">Date</th>
                  <th className="py-2.5 px-2.5 font-medium whitespace-nowrap">Category</th>
                  <th className="py-2.5 px-2.5 font-medium whitespace-nowrap">Subcategory</th>
                  <th className="py-2.5 px-2.5 font-medium whitespace-nowrap">Badges</th>
                  <th className="py-2.5 px-2.5 font-medium text-right whitespace-nowrap">Amount</th>
                  <th className="py-2.5 px-2.5 font-medium">Notes</th>
                  <th className="py-2.5 pl-2.5 pr-4 font-medium text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {displayedTxs.map((tx) => {
                  const meta =
                    categoryMetaMap.exactMap.get(
                      `${tx.primary_category}::${tx.secondary_category}`,
                    ) ?? categoryMetaMap.primaryMap.get(tx.primary_category);
                  const color = meta?.color ?? getCategoryColor(tx.primary_category);
                  const Icon = getCategoryIcon(tx.primary_category, meta?.iconKey);
                  const isSelected = selectedIds.has(tx.id);

                  return (
                    <tr
                      key={tx.id}
                      onClick={(e) => handleRowSelect(tx, e, 'row')}
                      onDoubleClick={() => onEditTransaction(tx)}
                      className={[
                        'hover:bg-surface-muted-light/50 dark:hover:bg-surface-muted-dark/50 transition-colors cursor-pointer select-none',
                        isSelected ? 'bg-sage-mint/[0.08]' : '',
                        tx.exclude_from_stats === 1 ? 'opacity-70' : '',
                      ].join(' ')}
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <input
                          type="checkbox"
                          aria-label={`Select transaction ${tx.notes || tx.primary_category}`}
                          checked={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRowSelect(tx, e, 'checkbox');
                          }}
                          onChange={() => {}}
                          className="accent-sage-mint rounded cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-ink-dark border border-black/[0.05] dark:border-white/[0.06]">
                          {formatDatePill(tx.date)}
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-medium text-ink-light dark:text-ink-dark">
                          <span
                            className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
                            style={{ backgroundColor: `${color}1C`, color }}
                          >
                            <Icon className="w-3 h-3" />
                          </span>
                          <span>{tx.primary_category}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap text-ink-muted-light dark:text-ink-muted-dark">
                        {tx.secondary_category || '—'}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        {renderTxBadges(tx) ?? (
                          <span className="text-ink-muted-light/50 dark:text-ink-muted-dark/50">
                            —
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        {privacyMask ? (
                          <span className="tabular-nums font-semibold">
                            {currency}••••
                          </span>
                        ) : (
                          <TabularAmount
                            amount={tx.amount}
                            currency={currency}
                            showSign
                            colorize
                            className="font-semibold"
                          />
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 max-w-[220px] truncate text-ink-muted-light dark:text-ink-muted-dark">
                        {tx.notes || '—'}
                      </td>
                      <td className="py-2.5 pl-2.5 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {onDuplicateTransaction && (
                            <button
                              type="button"
                              title="Duplicate"
                              aria-label={`Duplicate transaction ${tx.notes || tx.primary_category}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDuplicateTransaction(tx);
                              }}
                              className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-sage-mint hover:bg-sage-mint/10 transition-colors cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Edit"
                            aria-label={`Edit transaction ${tx.notes || tx.primary_category}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditTransaction(tx);
                            }}
                            className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Delete"
                            aria-label={`Delete transaction ${tx.notes || tx.primary_category}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              Promise.resolve(onDeleteTransaction(tx.id)).catch((err) => {
                                console.error('Failed to delete transaction:', err);
                              });
                            }}
                            className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-coral hover:bg-coral/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
            {groupedDisplayedTxs.map((group) => (
              <div key={group.date}>
                {/* Prominent Day Group Header */}
                <div
                  data-testid={`ledger-day-header-${group.date}`}
                  className="px-4 py-2 bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border-b border-black/[0.05] dark:border-white/[0.06] flex items-center justify-between gap-3"
                >
                  <span className="text-xs font-semibold tracking-tight text-ink-light dark:text-ink-dark">
                    {formatDayHeaderLabel(group.date)}
                  </span>
                  <div className="flex items-center gap-2 text-[11px] tabular-nums">
                    <span className="text-ink-muted-light dark:text-ink-muted-dark">
                      {group.txs.length} {group.txs.length === 1 ? 'item' : 'items'}
                    </span>
                    <span className="text-ink-muted-light/50 dark:text-ink-muted-dark/50">·</span>
                    {privacyMask ? (
                      <span className="font-semibold">{currency}••••</span>
                    ) : (
                      <TabularAmount
                        amount={group.netTotal}
                        currency={currency}
                        showSign
                        colorize
                        className="font-semibold"
                      />
                    )}
                  </div>
                </div>

                <div className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
                  {group.txs.map((tx) => {
                    const meta =
                      categoryMetaMap.exactMap.get(
                        `${tx.primary_category}::${tx.secondary_category}`,
                      ) ?? categoryMetaMap.primaryMap.get(tx.primary_category);
                    const color = meta?.color ?? getCategoryColor(tx.primary_category);
                    const Icon = getCategoryIcon(tx.primary_category, meta?.iconKey);
                    const isSelected = selectedIds.has(tx.id);

                    return (
                      <div
                        key={tx.id}
                        tabIndex={0}
                        role="button"
                        aria-label={`Edit transaction ${tx.notes || tx.primary_category}`}
                        onClick={(e) => handleRowSelect(tx, e, 'row')}
                        onDoubleClick={() => onEditTransaction(tx)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            onEditTransaction(tx);
                          } else if (e.key === ' ') {
                            e.preventDefault();
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(tx.id)) next.delete(tx.id);
                              else next.add(tx.id);
                              return next;
                            });
                            setSelectionAnchorId(tx.id);
                          }
                        }}
                        className={[
                          'px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-muted-light/50 dark:hover:bg-surface-muted-dark/50 transition-colors cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sage-mint/60',
                          isSelected ? 'bg-sage-mint/[0.08]' : '',
                          tx.exclude_from_stats === 1 ? 'opacity-75' : '',
                        ].join(' ')}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            aria-label={`Select transaction ${tx.notes || tx.primary_category}`}
                            checked={isSelected}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRowSelect(tx, e, 'checkbox');
                            }}
                            onChange={() => {}}
                            className="accent-sage-mint rounded shrink-0 cursor-pointer"
                          />
                          <span
                            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: `${color}1C`,
                              color,
                            }}
                          >
                            <Icon className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-ink-light dark:text-ink-dark truncate">
                                {tx.primary_category}
                              </span>
                              {tx.secondary_category && (
                                <span
                                  className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium truncate max-w-[160px]"
                                  style={{
                                    backgroundColor: `${color}16`,
                                    color,
                                  }}
                                >
                                  {tx.secondary_category}
                                </span>
                              )}
                              {renderTxBadges(tx)}
                            </div>
                            {tx.notes ? (
                              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark truncate mt-0.5">
                                {tx.notes}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {privacyMask ? (
                            <span className="text-sm font-semibold tabular-nums mr-1">
                              {currency}••••
                            </span>
                          ) : (
                            <TabularAmount
                              amount={tx.amount}
                              currency={currency}
                              showSign
                              colorize
                              className="text-sm font-semibold mr-1"
                            />
                          )}
                          {onDuplicateTransaction && (
                            <button
                              type="button"
                              title="Duplicate"
                              aria-label={`Duplicate transaction ${tx.notes || tx.primary_category}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDuplicateTransaction(tx);
                              }}
                              className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-sage-mint hover:bg-sage-mint/10 transition-colors cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Delete"
                            aria-label={`Delete transaction ${tx.notes || tx.primary_category}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              Promise.resolve(onDeleteTransaction(tx.id)).catch((err) => {
                                console.error('Failed to delete transaction:', err);
                              });
                            }}
                            className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-coral hover:bg-coral/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        {visibleCount < filtered.length && (
          <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-3 border-t border-black/10 dark:border-white/10">
            <button
              type="button"
              onClick={() =>
                setVisibleCount((c) =>
                  Math.min(filtered.length, c + LEDGER_PAGE_STEP),
                )
              }
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 transition-colors cursor-pointer"
            >
              Load {LEDGER_PAGE_STEP} more
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount(filtered.length)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              Show all ({filtered.length - visibleCount} left)
            </button>
          </div>
        )}
      </Card>

      {/* Floating Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div
          data-testid="ledger-bulk-bar"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-40 max-w-[95vw] rounded-2xl bg-ink-light dark:bg-surface-dark text-surface-light dark:text-ink-dark border border-white/10 shadow-xl px-4 py-2.5 flex flex-wrap items-center gap-2.5"
        >
          <span className="text-xs font-semibold tabular-nums pr-1">
            {selectedIds.size} selected
          </span>

          {bulkError && (
            <span className="text-[11px] text-coral font-medium">{bulkError}</span>
          )}

          {onBulkUpdateCategory && (
            <div className="relative" ref={bulkCatPickerRef}>
              <button
                type="button"
                disabled={bulkBusy}
                aria-expanded={bulkCatPickerOpen}
                onClick={() => setBulkCatPickerOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Tags className="w-3.5 h-3.5" />
                <span>Change Category</span>
              </button>

              {bulkCatPickerOpen && (
                <div className="absolute bottom-full mb-2 left-0 w-60 max-h-60 overflow-y-auto rounded-2xl bg-surface-light dark:bg-surface-dark text-ink-light dark:text-ink-dark border border-black/[0.08] dark:border-white/[0.1] shadow-xl p-1.5 space-y-0.5">
                  {activeCategoryRows.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkCategoryApply(cat)}
                      className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark text-xs flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <span className="truncate font-medium">
                        {cat.primary_name}
                        {cat.secondary_name ? ` · ${cat.secondary_name}` : ''}
                      </span>
                      <Check className="w-3 h-3 opacity-0 group-hover:opacity-100" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {onBulkToggleExclude && (
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkExcludeToggle()}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 transition-colors cursor-pointer disabled:opacity-50"
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>Toggle Exclude</span>
            </button>
          )}

          <button
            type="button"
            disabled={bulkBusy}
            onClick={() => void handleBulkTrash()}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium bg-coral text-white hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{bulkBusy ? 'Working…' : 'Move to Trash'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedIds(new Set());
              setBulkCatPickerOpen(false);
              setBulkError(null);
            }}
            aria-label="Clear selection"
            className="p-1.5 rounded-full hover:bg-white/15 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* CSV Import Modal */}
      <CsvImportModal
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        categories={categories}
        existingTransactions={transactions}
        currency={currency}
        onImport={async (rows) => {
          if (onImportCsv) {
            await onImportCsv(rows);
          }
          setCsvImportOpen(false);
        }}
      />

      {/* Trash Drawer */}
      <BottomSheetOrModal
        open={trashOpen}
        onClose={() => {
          setTrashOpen(false);
          setConfirmHardDeleteId(null);
          setTrashError(null);
        }}
        title={`Trash (${trashedTxs.length})`}
        subtitle="Restore deleted transactions or purge them permanently."
        maxWidthClass="max-w-xl"
      >
        {trashError && (
          <p className="mb-2 text-xs text-coral font-medium">{trashError}</p>
        )}
        {trashedTxs.length === 0 ? (
          <div className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
            Trash is empty.
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08] max-h-[60vh] overflow-y-auto">
            {trashedTxs.map((tx) => {
              const isRowBusy = trashBusyId === tx.id;
              return (
                <div
                  key={tx.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {tx.primary_category}
                      {tx.secondary_category ? ` · ${tx.secondary_category}` : ''}
                    </p>
                    <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark truncate tabular-nums">
                      {tx.date}
                      {tx.notes ? ` · ${tx.notes}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {privacyMask ? (
                      <span className="text-xs font-semibold tabular-nums">
                        {currency}••••
                      </span>
                    ) : (
                      <TabularAmount
                        amount={tx.amount}
                        currency={currency}
                        showSign
                        colorize
                        className="text-xs font-semibold"
                      />
                    )}

                    {onRestoreTransaction && (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={async () => {
                          setTrashBusyId(tx.id);
                          setTrashError(null);
                          try {
                            await onRestoreTransaction(tx.id);
                          } catch (err) {
                            setTrashError(
                              err instanceof Error
                                ? err.message
                                : 'Failed to restore transaction.',
                            );
                          } finally {
                            setTrashBusyId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium bg-sage-mint/15 text-sage-mint hover:bg-sage-mint/25 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Undo2 className="w-3 h-3" />
                        <span>{isRowBusy ? 'Restoring…' : 'Restore'}</span>
                      </button>
                    )}

                    {onHardDeleteTransaction &&
                      (confirmHardDeleteId === tx.id ? (
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={async () => {
                            setTrashBusyId(tx.id);
                            setTrashError(null);
                            try {
                              await onHardDeleteTransaction(tx.id);
                              setConfirmHardDeleteId(null);
                            } catch (err) {
                              setTrashError(
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to permanently delete transaction.',
                              );
                            } finally {
                              setTrashBusyId(null);
                            }
                          }}
                          className="rounded-full px-2.5 py-1 text-xs font-semibold bg-coral text-white cursor-pointer disabled:opacity-50"
                        >
                          {isRowBusy ? 'Deleting…' : 'Confirm Purge'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => setConfirmHardDeleteId(tx.id)}
                          className="rounded-full px-2.5 py-1 text-xs font-medium text-coral hover:bg-coral/10 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Delete Permanently
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </BottomSheetOrModal>
    </div>
  );
};
