import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import type { CreateCategoryInput } from '../../../db/repositories';
import type { Category } from '../../../types/models';
import { FilterChip } from '../../ui';
import {
  getCategoryColor,
  getCategoryIcon,
  pickNextCategoryColor,
  suggestIconKeyForName,
} from '../../ui/CategoryIcon';

export interface PrimaryCategoryItem {
  name: string;
  colorHex: string;
  iconKey: string;
}

export interface QuickAddCategoryPickerProps {
  txType: 'withdrawal' | 'deposit';
  categories: readonly Category[];
  primaryList: readonly PrimaryCategoryItem[];
  secondaryList: readonly Category[];
  primaryCategory: string;
  secondaryCategory: string;
  onSelectPrimary: (name: string) => void;
  onSelectSecondary: (name: string) => void;
  onCreateCategory?: (input: CreateCategoryInput) => Promise<Category | void>;
  onCreatedCategory?: (primary: string, secondary: string) => void;
}

export const QuickAddCategoryPicker: React.FC<QuickAddCategoryPickerProps> = ({
  txType,
  categories,
  primaryList,
  secondaryList,
  primaryCategory,
  secondaryCategory,
  onSelectPrimary,
  onSelectSecondary,
  onCreateCategory,
  onCreatedCategory,
}) => {
  const [creatingPrimary, setCreatingPrimary] = useState(false);
  const [newPrimaryName, setNewPrimaryName] = useState('');
  const [newPrimarySubName, setNewPrimarySubName] = useState('');
  const [creatingSub, setCreatingSub] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [inlineCatError, setInlineCatError] = useState<string | null>(null);
  const [savingInlineCat, setSavingInlineCat] = useState(false);

  const handlePrimaryClick = (name: string) => {
    onSelectPrimary(name);
    setCreatingSub(false);
    setInlineCatError(null);
  };

  const handleCreatePrimaryInline = async () => {
    if (!onCreateCategory) return;
    setInlineCatError(null);
    const trimmedPrimary = newPrimaryName.trim();
    if (!trimmedPrimary) {
      setInlineCatError('Enter a category name.');
      return;
    }
    const trimmedSub = newPrimarySubName.trim() || 'General';
    const categoryType = txType === 'deposit' ? 'income' : 'expense';
    const dup = categories.find(
      (c) =>
        c.deleted_at_ms === null &&
        c.type === categoryType &&
        c.primary_name.trim().toLowerCase() === trimmedPrimary.toLowerCase() &&
        c.secondary_name.trim().toLowerCase() === trimmedSub.toLowerCase(),
    );
    if (dup) {
      setInlineCatError(`"${trimmedPrimary} · ${trimmedSub}" already exists.`);
      return;
    }

    const colorHex = pickNextCategoryColor(categories, trimmedPrimary);
    const iconKey = suggestIconKeyForName(trimmedPrimary);

    try {
      setSavingInlineCat(true);
      const created = await onCreateCategory({
        primary_name: trimmedPrimary,
        secondary_name: trimmedSub,
        type: categoryType,
        icon_key: iconKey,
        color_hex: colorHex,
      });
      const nextPrimary = created?.primary_name ?? trimmedPrimary;
      const nextSecondary = created?.secondary_name ?? trimmedSub;
      onCreatedCategory?.(nextPrimary, nextSecondary);
      setNewPrimaryName('');
      setNewPrimarySubName('');
      setCreatingPrimary(false);
    } catch (err) {
      setInlineCatError(
        err instanceof Error ? err.message : 'Failed to create category.',
      );
    } finally {
      setSavingInlineCat(false);
    }
  };

  const handleCreateSubInline = async () => {
    if (!onCreateCategory || !primaryCategory) return;
    setInlineCatError(null);
    const trimmedSub = newSubName.trim();
    if (!trimmedSub) {
      setInlineCatError('Enter a subcategory name.');
      return;
    }
    const categoryType = txType === 'deposit' ? 'income' : 'expense';
    const dup = categories.find(
      (c) =>
        c.deleted_at_ms === null &&
        c.type === categoryType &&
        c.primary_name.trim().toLowerCase() === primaryCategory.trim().toLowerCase() &&
        c.secondary_name.trim().toLowerCase() === trimmedSub.toLowerCase(),
    );
    if (dup) {
      setInlineCatError(`"${primaryCategory} · ${trimmedSub}" already exists.`);
      return;
    }

    const parent = primaryList.find((p) => p.name === primaryCategory);
    const colorHex = getCategoryColor(primaryCategory, parent?.colorHex);
    const iconKey = parent?.iconKey || suggestIconKeyForName(primaryCategory);

    try {
      setSavingInlineCat(true);
      const created = await onCreateCategory({
        primary_name: primaryCategory,
        secondary_name: trimmedSub,
        type: categoryType,
        icon_key: iconKey,
        color_hex: colorHex,
      });
      const nextSecondary = created?.secondary_name ?? trimmedSub;
      onCreatedCategory?.(primaryCategory, nextSecondary);
      setNewSubName('');
      setCreatingSub(false);
    } catch (err) {
      setInlineCatError(
        err instanceof Error ? err.message : 'Failed to create subcategory.',
      );
    } finally {
      setSavingInlineCat(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div>
        <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-2">
          Category
        </span>

        {primaryList.length === 0 && !onCreateCategory ? (
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            No {txType === 'deposit' ? 'income' : 'expense'} categories yet.
          </p>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {primaryList.map((p) => {
              const Icon = getCategoryIcon(p.name, p.iconKey);
              const color = getCategoryColor(p.name, p.colorHex);
              const selected = primaryCategory === p.name;
              return (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => handlePrimaryClick(p.name)}
                  className={[
                    'flex flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2.5 text-center transition-all active:scale-95 cursor-pointer border',
                    selected
                      ? 'bg-surface-light dark:bg-surface-dark border-ink-light/30 dark:border-ink-dark/40 shadow-sm'
                      : 'bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border-transparent hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark',
                  ].join(' ')}
                >
                  <span
                    className="w-8 h-8 rounded-xl flex items-center justify-center"
                    style={{
                      backgroundColor: `${color}${selected ? '30' : '18'}`,
                      color,
                    }}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="text-[11px] font-medium capitalize leading-tight line-clamp-1">
                    {p.name}
                  </span>
                </button>
              );
            })}

            {onCreateCategory && primaryList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCreatingPrimary((v) => !v);
                  setCreatingSub(false);
                  setInlineCatError(null);
                }}
                className={[
                  'flex flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2.5 text-center transition-all active:scale-95 cursor-pointer border border-dashed',
                  creatingPrimary
                    ? 'border-sage-mint bg-sage-mint/10 text-sage-mint'
                    : 'border-black/[0.14] dark:border-white/[0.16] text-ink-muted-light dark:text-ink-muted-dark hover:border-sage-mint/60 hover:text-sage-mint',
                ].join(' ')}
              >
                <span className="w-8 h-8 rounded-xl flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06]">
                  <Plus className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-medium leading-tight">
                  + New
                </span>
              </button>
            )}
          </div>
        )}

        {/* Inline Primary Category Creator (div, not form!) */}
        {onCreateCategory && (primaryList.length === 0 || creatingPrimary) && (
          <div className="mt-2.5 rounded-2xl border border-sage-mint/30 bg-sage-mint/[0.06] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-light dark:text-ink-dark">
                {primaryList.length === 0
                  ? `Create your first ${txType === 'deposit' ? 'income' : 'expense'} category`
                  : 'New primary category'}
              </span>
              {primaryList.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCreatingPrimary(false);
                    setInlineCatError(null);
                  }}
                  className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark hover:underline cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Category name (e.g. Food)"
                value={newPrimaryName}
                onChange={(e) => setNewPrimaryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreatePrimaryInline();
                  }
                }}
                className="w-full rounded-xl px-3 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
              <input
                type="text"
                placeholder="Subcategory (default: General)"
                value={newPrimarySubName}
                onChange={(e) => setNewPrimarySubName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreatePrimaryInline();
                  }
                }}
                className="w-full rounded-xl px-3 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>
            {inlineCatError && creatingPrimary && (
              <p className="text-[11px] text-coral font-medium">{inlineCatError}</p>
            )}
            {inlineCatError && primaryList.length === 0 && !creatingPrimary && (
              <p className="text-[11px] text-coral font-medium">{inlineCatError}</p>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingInlineCat}
                onClick={() => void handleCreatePrimaryInline()}
                className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint text-white hover:opacity-95 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{savingInlineCat ? 'Adding…' : 'Create Category'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {primaryCategory && (secondaryList.length > 0 || onCreateCategory) && (
        <div>
          <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
            Subcategory
          </span>
          <div className="flex flex-wrap gap-1.5">
            {secondaryList.map((s) => (
              <FilterChip
                key={s.id}
                label={s.secondary_name || 'General'}
                selected={secondaryCategory === s.secondary_name}
                onClick={() => onSelectSecondary(s.secondary_name)}
              />
            ))}
            {onCreateCategory && (
              <FilterChip
                label="+ New"
                selected={creatingSub}
                onClick={() => {
                  setCreatingSub((v) => !v);
                  setCreatingPrimary(false);
                  setInlineCatError(null);
                }}
                className="border-dashed"
              />
            )}
          </div>

          {onCreateCategory && creatingSub && (
            <div className="mt-2 rounded-xl border border-sage-mint/30 bg-sage-mint/[0.06] p-2.5 space-y-1.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder={`New subcategory under ${primaryCategory}…`}
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleCreateSubInline();
                    }
                  }}
                  className="flex-1 min-w-0 rounded-xl px-3 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
                />
                <button
                  type="button"
                  disabled={savingInlineCat}
                  onClick={() => void handleCreateSubInline()}
                  className="rounded-full px-3 py-1.5 text-xs font-semibold bg-sage-mint text-white hover:opacity-95 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {savingInlineCat ? 'Adding…' : 'Add'}
                </button>
              </div>
              {inlineCatError && (
                <p className="text-[11px] text-coral font-medium">{inlineCatError}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
