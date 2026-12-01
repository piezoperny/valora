import React, { useMemo, useState } from 'react';
import { Plus, Search, Tags, Trash2, X } from 'lucide-react';
import type { Category, Transaction } from '../types/models';
import {
  Card,
  FilterChip,
  PillBadge,
  SegmentedControl,
  TabularAmount,
} from '../components/ui';
import { getCategoryColor, getCategoryIcon } from '../components/ui/CategoryIcon';

export interface LedgerScreenProps {
  transactions: readonly Transaction[];
  categories: readonly Category[];
  currency?: string;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onAddTransaction: () => void;
  onEditTransaction: (tx: Transaction) => void;
  onDeleteTransaction: (id: string) => Promise<void> | void;
  onManageCategories?: () => void;
}

type TypeFilter = 'all' | 'withdrawal' | 'deposit';

export const LedgerScreen: React.FC<LedgerScreenProps> = ({
  transactions,
  categories,
  currency = '€',
  searchInputRef,
  onAddTransaction,
  onEditTransaction,
  onDeleteTransaction,
  onManageCategories,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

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
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [activeTxs]);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeTxs.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (selectedMonth !== 'ALL') {
        if (!t.date.startsWith(selectedMonth)) return false;
      } else if (selectedYear !== 'ALL') {
        if (!t.date.startsWith(selectedYear)) return false;
      }
      if (selectedCategory !== 'ALL' && t.primary_category !== selectedCategory) {
        return false;
      }
      if (q) {
        const hay = `${t.primary_category} ${t.secondary_category} ${t.notes} ${t.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeTxs, typeFilter, selectedMonth, selectedYear, selectedCategory, search]);

  const summary = useMemo(() => {
    let income = 0;
    let expenses = 0;
    for (const t of filtered) {
      if (t.type === 'deposit' || t.amount > 0) {
        income += Math.abs(t.amount);
      } else {
        expenses += Math.abs(t.amount);
      }
    }
    const saved = income - expenses;
    const savedPct = income > 0 ? (saved / income) * 100 : 0;
    return { income, expenses, saved, savedPct };
  }, [filtered]);

  return (
    <div className="space-y-4" data-testid="ledger-screen">
      {/* Header Summary Card */}
      <Card padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Ledger</h1>
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              {filtered.length} transaction{filtered.length === 1 ? '' : 's'}
              {selectedMonth !== 'ALL'
                ? ` in ${selectedMonth}`
                : selectedYear !== 'ALL'
                  ? ` in ${selectedYear}`
                  : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onManageCategories && (
              <button
                type="button"
                onClick={onManageCategories}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] text-ink-light dark:text-ink-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <Tags className="w-3.5 h-3.5" />
                <span>Categories</span>
              </button>
            )}
            <button
              type="button"
              onClick={onAddTransaction}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 transition-opacity cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Transaction</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-2xl bg-surface-muted-light/80 dark:bg-surface-muted-dark/80 p-3">
            <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              Income
            </span>
            <TabularAmount
              amount={summary.income}
              currency={currency}
              className="block text-base sm:text-lg font-semibold text-sage-mint mt-0.5"
            />
          </div>
          <div className="rounded-2xl bg-surface-muted-light/80 dark:bg-surface-muted-dark/80 p-3">
            <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              Expenses
            </span>
            <TabularAmount
              amount={summary.expenses}
              currency={currency}
              className="block text-base sm:text-lg font-semibold text-coral mt-0.5"
            />
          </div>
          <div className="rounded-2xl bg-surface-muted-light/80 dark:bg-surface-muted-dark/80 p-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Saved
              </span>
              <PillBadge
                size="sm"
                variant={summary.savedPct >= 0 ? 'mint' : 'coral'}
              >
                {summary.savedPct.toFixed(0)}%
              </PillBadge>
            </div>
            <TabularAmount
              amount={summary.saved}
              currency={currency}
              showSign
              className="block text-base sm:text-lg font-semibold mt-0.5"
            />
          </div>
        </div>
      </Card>

      {/* Search & Filters */}
      <Card padding="sm" className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted-light dark:text-ink-muted-dark" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes, categories, or dates… (press /)"
              data-testid="ledger-search-input"
              className="w-full rounded-full pl-9 pr-8 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.05] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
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

          <SegmentedControl<TypeFilter>
            size="sm"
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'withdrawal', label: 'Withdrawals' },
              { value: 'deposit', label: 'Deposits' },
            ]}
          />
        </div>

        {/* Year / Month / Category Filter Chips */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by year"
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(e.target.value);
              setSelectedMonth('ALL');
            }}
            className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] cursor-pointer"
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
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="rounded-full px-3 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] cursor-pointer"
          >
            <option value="ALL">All Months</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            <FilterChip
              label="All Categories"
              selected={selectedCategory === 'ALL'}
              onClick={() => setSelectedCategory('ALL')}
            />
            {primaryCategories.map((cat) => {
              const meta = categoryMetaMap.primaryMap.get(cat);
              const color = meta?.color ?? getCategoryColor(cat);
              const Icon = getCategoryIcon(cat, meta?.iconKey);
              const isSelected = selectedCategory === cat;
              return (
                <FilterChip
                  key={cat}
                  label={cat}
                  selected={isSelected}
                  accentColor={color}
                  icon={
                    <Icon
                      className="w-3 h-3"
                      style={{ color: isSelected ? 'currentColor' : color }}
                    />
                  }
                  onClick={() =>
                    setSelectedCategory((prev) => (prev === cat ? 'ALL' : cat))
                  }
                />
              );
            })}
          </div>
        </div>
      </Card>

      {/* Transactions List */}
      <Card padding="none">
        {activeTxs.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-ink-light dark:text-ink-dark">
                No transactions yet
              </p>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark max-w-xs mx-auto">
                Start tracking your spending and income by logging your first transaction.
              </p>
            </div>
            <button
              type="button"
              onClick={onAddTransaction}
              className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold bg-sage-mint text-white shadow-xs hover:opacity-95 active:scale-95 transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add first transaction</span>
            </button>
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
        ) : (
          <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {filtered.map((tx) => {
              const meta =
                categoryMetaMap.exactMap.get(
                  `${tx.primary_category}::${tx.secondary_category}`,
                ) ?? categoryMetaMap.primaryMap.get(tx.primary_category);
              const color = meta?.color ?? getCategoryColor(tx.primary_category);
              const Icon = getCategoryIcon(tx.primary_category, meta?.iconKey);
              return (
                <div
                  key={tx.id}
                  onClick={() => onEditTransaction(tx)}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-muted-light/50 dark:hover:bg-surface-muted-dark/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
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
                        <span className="text-sm font-medium text-ink-light dark:text-ink-dark truncate">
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
                      </div>
                      <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark truncate mt-0.5">
                        <span className="tabular-nums">{tx.date}</span>
                        {tx.notes ? ` · ${tx.notes}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <TabularAmount
                      amount={tx.amount}
                      currency={currency}
                      showSign
                      colorize
                      className="text-sm font-semibold"
                    />
                    <button
                      type="button"
                      aria-label={`Delete transaction ${tx.notes || tx.primary_category}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteTransaction(tx.id);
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
        )}
      </Card>
    </div>
  );
};
