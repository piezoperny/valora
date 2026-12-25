import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import type { Category, Transaction } from '../../types/models';
import { getCategoryColor, getCategoryIcon } from '../ui/CategoryIcon';
import { formatCategoryLabel } from '../ui/categoryLabel';

export interface LedgerInlineCategoryPopoverProps {
  tx: Transaction;
  categories: readonly Category[];
  color: string;
  variant: 'list' | 'table';
  onSelectCategory: (
    tx: Transaction,
    category: {
      category_id: string | null;
      primary_category: string;
      secondary_category: string;
    },
  ) => Promise<void> | void;
}

export const LedgerInlineCategoryPopover: React.FC<
  LedgerInlineCategoryPopoverProps
> = ({ tx, categories, color, variant, onSelectCategory }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const expectedType: 'income' | 'expense' =
    tx.type === 'deposit' || tx.amount > 0 ? 'income' : 'expense';

  const matchingCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories
      .filter(
        (c) =>
          c.deleted_at_ms === null &&
          c.is_archived === 0 &&
          c.type === expectedType,
      )
      .filter((c) => {
        if (!q) return true;
        return (
          c.primary_name.toLowerCase().includes(q) ||
          c.secondary_name.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        `${a.primary_name}::${a.secondary_name}`.localeCompare(
          `${b.primary_name}::${b.secondary_name}`,
        ),
      );
  }, [categories, expectedType, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    window.requestAnimationFrame(() => {
      searchRef.current?.focus();
    });
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handlePick = async (cat: Category) => {
    if (saving) return;
    setSaving(true);
    try {
      await onSelectCategory(tx, {
        category_id: cat.id,
        primary_category: cat.primary_name,
        secondary_category: cat.secondary_name,
      });
      setOpen(false);
    } catch (err) {
      console.error('Failed to update category inline:', err);
    } finally {
      setSaving(false);
    }
  };

  const Icon = getCategoryIcon(tx.primary_category);

  return (
    <div
      ref={containerRef}
      className="relative inline-flex items-center min-w-0"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        data-testid={`ledger-inline-cat-trigger-${tx.id}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Quick-change category"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={
          variant === 'list'
            ? 'group inline-flex items-center gap-1.5 min-w-0 rounded-lg -mx-1 px-1 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer text-left'
            : 'group inline-flex items-center gap-1.5 font-medium text-ink-light dark:text-ink-dark rounded-lg -mx-1 px-1 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer'
        }
      >
        {variant === 'table' && (
          <span
            className="w-5 h-5 rounded-md flex items-center justify-center shrink-0"
            style={{ backgroundColor: `${color}1C`, color }}
          >
            <Icon className="w-3 h-3" />
          </span>
        )}
        <span
          className={
            variant === 'list'
              ? 'text-sm font-semibold text-ink-light dark:text-ink-dark truncate'
              : 'truncate'
          }
        >
          {formatCategoryLabel(tx.primary_category)}
        </span>
        <ChevronDown className="w-3 h-3 text-ink-muted-light dark:text-ink-muted-dark opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity shrink-0" />
      </button>

      {open && (
        <div
          role="listbox"
          data-testid={`ledger-inline-cat-popover-${tx.id}`}
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 top-full mt-1.5 w-60 rounded-2xl bg-surface-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.1] shadow-xl p-2 z-40 space-y-1.5 text-xs"
        >
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find category…"
              aria-label="Filter categories"
              className="w-full rounded-xl pl-8 pr-2.5 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-dark text-ink-light dark:text-ink-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>

          <div className="max-h-52 overflow-y-auto space-y-0.5">
            {matchingCategories.length === 0 ? (
              <p className="px-2 py-2 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                No matching categories
              </p>
            ) : (
              matchingCategories.map((cat) => {
                const isCurrent =
                  cat.primary_name === tx.primary_category &&
                  cat.secondary_name === tx.secondary_category;
                const catColor =
                  cat.color_hex || getCategoryColor(cat.primary_name);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="option"
                    aria-selected={isCurrent}
                    disabled={saving}
                    onClick={() => void handlePick(cat)}
                    className={[
                      'w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl text-left transition-colors cursor-pointer disabled:opacity-50',
                      isCurrent
                        ? 'bg-sage-mint/15 text-ink-light dark:text-ink-dark font-semibold'
                        : 'hover:bg-surface-muted-light dark:hover:bg-white/[0.08] text-ink-light dark:text-ink-dark',
                    ].join(' ')}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: catColor }}
                      />
                      <span className="truncate">
                        {cat.primary_name}
                        {cat.secondary_name ? (
                          <span className="text-ink-muted-light dark:text-ink-muted-dark font-normal">
                            {' '}
                            · {cat.secondary_name}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    {isCurrent && (
                      <Check className="w-3.5 h-3.5 text-sage-mint shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
