import React from 'react';
import { RotateCcw, X } from 'lucide-react';

export interface LedgerActiveFilterBarProps {
  search: string;
  typeFilter: string;
  selectedYear: string;
  selectedMonth: string;
  dateFrom: string;
  dateTo: string;
  selectedCategories: readonly string[];
  onClearSearch: () => void;
  onClearTypeFilter: () => void;
  onClearYear: () => void;
  onClearMonth: () => void;
  onClearDateFrom: () => void;
  onClearDateTo: () => void;
  onRemoveCategory: (category: string) => void;
  onResetAll: () => void;
}

const TYPE_LABELS: Record<string, string> = {
  withdrawal: 'Withdrawals',
  deposit: 'Deposits',
  refund: 'Refunds',
  split: 'Splits',
  excluded: 'Excluded',
};

export const LedgerActiveFilterBar: React.FC<LedgerActiveFilterBarProps> = ({
  search,
  typeFilter,
  selectedYear,
  selectedMonth,
  dateFrom,
  dateTo,
  selectedCategories,
  onClearSearch,
  onClearTypeFilter,
  onClearYear,
  onClearMonth,
  onClearDateFrom,
  onClearDateTo,
  onRemoveCategory,
  onResetAll,
}) => {
  const chips: { key: string; label: string; onRemove: () => void }[] = [];

  if (search.trim()) {
    chips.push({
      key: 'search',
      label: `Search: “${search.trim()}”`,
      onRemove: onClearSearch,
    });
  }
  if (typeFilter !== 'all') {
    chips.push({
      key: 'type',
      label: `Type: ${TYPE_LABELS[typeFilter] ?? typeFilter}`,
      onRemove: onClearTypeFilter,
    });
  }
  if (selectedYear !== 'ALL') {
    chips.push({
      key: 'year',
      label: `Year: ${selectedYear}`,
      onRemove: onClearYear,
    });
  }
  if (selectedMonth !== 'ALL') {
    chips.push({
      key: 'month',
      label: `Month: ${selectedMonth}`,
      onRemove: onClearMonth,
    });
  }
  if (dateFrom) {
    chips.push({
      key: 'from',
      label: `From: ${dateFrom}`,
      onRemove: onClearDateFrom,
    });
  }
  if (dateTo) {
    chips.push({
      key: 'to',
      label: `To: ${dateTo}`,
      onRemove: onClearDateTo,
    });
  }
  for (const cat of selectedCategories) {
    chips.push({
      key: `cat-${cat}`,
      label: cat,
      onRemove: () => onRemoveCategory(cat),
    });
  }

  if (chips.length === 0) return null;

  return (
    <div
      data-testid="ledger-active-filter-bar"
      className="flex flex-wrap items-center gap-1.5"
    >
      {chips.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex items-center gap-1 rounded-full pl-2.5 pr-1.5 py-1 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-ink-dark border border-black/[0.06] dark:border-white/[0.08]"
        >
          <span className="max-w-[180px] truncate">{chip.label}</span>
          <button
            type="button"
            aria-label={`Remove filter ${chip.label}`}
            onClick={chip.onRemove}
            className="p-0.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-coral hover:bg-coral/10 transition-colors cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}

      {chips.length >= 2 && (
        <button
          type="button"
          data-testid="ledger-active-filter-clear-all"
          onClick={onResetAll}
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-coral hover:bg-coral/10 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Clear all</span>
        </button>
      )}
    </div>
  );
};
