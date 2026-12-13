import React, { useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Check, Plus, X } from 'lucide-react';
import type { CreateCategoryInput } from '../../db/repositories';
import type { Category, CategoryType } from '../../types/models';
import { BottomSheetOrModal, PillBadge, SegmentedControl } from '../ui';
import {
  CATEGORY_COLOR_PALETTE,
  CATEGORY_ICON_OPTIONS,
  getCategoryColor,
  getCategoryIcon,
  pickNextCategoryColor,
  suggestIconKeyForName,
} from '../ui/CategoryIcon';

export interface ManageCategoriesModalProps {
  open: boolean;
  onClose: () => void;
  categories: readonly Category[];
  onCreateCategory: (input: CreateCategoryInput) => Promise<Category | void>;
  onToggleArchiveCategory: (category: Category) => Promise<void>;
}

interface PrimaryGroup {
  primaryName: string;
  colorHex: string;
  iconKey: string;
  items: Category[];
}

export const ManageCategoriesModal: React.FC<ManageCategoriesModalProps> = ({
  open,
  onClose,
  categories,
  onCreateCategory,
  onToggleArchiveCategory,
}) => {
  const [activeType, setActiveType] = useState<CategoryType>('expense');

  // Create Primary Category state
  const [showCreatePrimary, setShowCreatePrimary] = useState(false);
  const [newPrimaryName, setNewPrimaryName] = useState('');
  const [newPrimarySubName, setNewPrimarySubName] = useState('');
  const [selectedColor, setSelectedColor] = useState<string>(CATEGORY_COLOR_PALETTE[0]);
  const [colorManuallyPicked, setColorManuallyPicked] = useState(false);
  const [selectedIconKey, setSelectedIconKey] = useState<string>('tag');
  const [iconManuallyPicked, setIconManuallyPicked] = useState(false);
  const [primaryError, setPrimaryError] = useState<string | null>(null);
  const [savingPrimary, setSavingPrimary] = useState(false);

  // Inline Add Subcategory state
  const [addingSubForPrimary, setAddingSubForPrimary] = useState<string | null>(null);
  const [newSubName, setNewSubName] = useState('');
  const [subError, setSubError] = useState<string | null>(null);
  const [savingSub, setSavingSub] = useState(false);

  // Archive toggle loading id
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const groupedPrimaries = useMemo<PrimaryGroup[]>(() => {
    const filtered = categories.filter(
      (c) => c.deleted_at_ms === null && c.type === activeType,
    );
    const map = new Map<string, PrimaryGroup>();
    for (const c of filtered) {
      const existing = map.get(c.primary_name);
      if (existing) {
        existing.items.push(c);
      } else {
        map.set(c.primary_name, {
          primaryName: c.primary_name,
          colorHex: getCategoryColor(c.primary_name, c.color_hex),
          iconKey: c.icon_key,
          items: [c],
        });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.primaryName.localeCompare(b.primaryName),
    );
  }, [categories, activeType]);

  // Reset transient state when modal opens
  useEffect(() => {
    if (!open) return;
    setGlobalError(null);
    setPrimaryError(null);
    setSubError(null);
    setAddingSubForPrimary(null);
    setNewSubName('');
    setNewPrimaryName('');
    setNewPrimarySubName('');
    setColorManuallyPicked(false);
    setIconManuallyPicked(false);
    setSelectedColor(pickNextCategoryColor(categories));
    setSelectedIconKey('tag');
  }, [open]);

  // Auto-open primary creator if the selected type has no categories yet
  useEffect(() => {
    if (open && groupedPrimaries.length === 0) {
      setShowCreatePrimary(true);
    }
  }, [open, groupedPrimaries.length]);

  // Auto-pick color and icon as user types primary name (unless manually overridden)
  useEffect(() => {
    if (!showCreatePrimary) return;
    if (!iconManuallyPicked) {
      setSelectedIconKey(suggestIconKeyForName(newPrimaryName));
    }
    if (!colorManuallyPicked) {
      setSelectedColor(pickNextCategoryColor(categories, newPrimaryName || undefined));
    }
  }, [
    newPrimaryName,
    showCreatePrimary,
    iconManuallyPicked,
    colorManuallyPicked,
    categories,
  ]);

  const findDuplicate = (primaryName: string, secondaryName: string): Category | undefined => {
    const pNorm = primaryName.trim().toLowerCase();
    const sNorm = secondaryName.trim().toLowerCase();
    return categories.find(
      (c) =>
        c.deleted_at_ms === null &&
        c.type === activeType &&
        c.primary_name.trim().toLowerCase() === pNorm &&
        c.secondary_name.trim().toLowerCase() === sNorm,
    );
  };

  const handleCreatePrimary = async (e: React.FormEvent) => {
    e.preventDefault();
    setPrimaryError(null);

    const trimmedPrimary = newPrimaryName.trim();
    if (!trimmedPrimary) {
      setPrimaryError('Enter a primary category name.');
      return;
    }
    const trimmedSub = newPrimarySubName.trim() || 'General';

    const dup = findDuplicate(trimmedPrimary, trimmedSub);
    if (dup) {
      if (dup.is_archived === 1 && dup.deleted_at_ms === null) {
        setPrimaryError(
          `"${trimmedPrimary} · ${trimmedSub}" already exists (archived). Unarchive it below instead.`,
        );
      } else {
        setPrimaryError(`"${trimmedPrimary} · ${trimmedSub}" already exists.`);
      }
      return;
    }

    try {
      setSavingPrimary(true);
      await onCreateCategory({
        primary_name: trimmedPrimary,
        secondary_name: trimmedSub,
        type: activeType,
        icon_key: selectedIconKey,
        color_hex: selectedColor,
      });
      setNewPrimaryName('');
      setNewPrimarySubName('');
      setColorManuallyPicked(false);
      setIconManuallyPicked(false);
      setShowCreatePrimary(false);
    } catch (err) {
      setPrimaryError(
        err instanceof Error ? err.message : 'Failed to create category.',
      );
    } finally {
      setSavingPrimary(false);
    }
  };

  const handleCreateSubcategory = async (group: PrimaryGroup) => {
    setSubError(null);
    const trimmedSub = newSubName.trim();
    if (!trimmedSub) {
      setSubError('Enter a subcategory name.');
      return;
    }

    const dup = findDuplicate(group.primaryName, trimmedSub);
    if (dup) {
      if (dup.is_archived === 1 && dup.deleted_at_ms === null) {
        setSubError(
          `"${group.primaryName} · ${trimmedSub}" already exists (archived). Unarchive it instead.`,
        );
      } else {
        setSubError(`"${group.primaryName} · ${trimmedSub}" already exists.`);
      }
      return;
    }

    try {
      setSavingSub(true);
      await onCreateCategory({
        primary_name: group.primaryName,
        secondary_name: trimmedSub,
        type: activeType,
        icon_key: group.iconKey || suggestIconKeyForName(group.primaryName),
        color_hex: group.colorHex,
      });
      setNewSubName('');
      setAddingSubForPrimary(null);
    } catch (err) {
      setSubError(
        err instanceof Error ? err.message : 'Failed to add subcategory.',
      );
    } finally {
      setSavingSub(false);
    }
  };

  const handleToggleArchive = async (cat: Category) => {
    setGlobalError(null);
    try {
      setTogglingId(cat.id);
      await onToggleArchiveCategory(cat);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : 'Failed to update category.',
      );
    } finally {
      setTogglingId(null);
    }
  };

  const PreviewIcon = getCategoryIcon(newPrimaryName || 'Category', selectedIconKey);

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title="Manage Categories"
      subtitle="Organize primary categories, subcategories, colors, and icons"
      maxWidthClass="sm:max-w-xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl<CategoryType>
            ariaLabel="Category type"
            value={activeType}
            onChange={(val) => {
              setActiveType(val);
              setAddingSubForPrimary(null);
              setPrimaryError(null);
              setSubError(null);
            }}
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
            ]}
          />

          <button
            type="button"
            onClick={() => {
              setShowCreatePrimary((v) => !v);
              setPrimaryError(null);
              if (!showCreatePrimary) {
                setSelectedColor(pickNextCategoryColor(categories));
                setColorManuallyPicked(false);
                setIconManuallyPicked(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint text-white shadow-xs hover:opacity-95 active:scale-95 transition-all cursor-pointer"
          >
            {showCreatePrimary ? (
              <>
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>New Primary Category</span>
              </>
            )}
          </button>
        </div>

        {globalError && (
          <p className="text-xs text-coral font-medium">{globalError}</p>
        )}

        {/* Create Primary Category Form */}
        {showCreatePrimary && (
          <form
            onSubmit={handleCreatePrimary}
            className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 p-3.5 space-y-3"
          >
            <div className="flex items-center gap-2.5">
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: `${selectedColor}24`,
                  color: selectedColor,
                }}
              >
                <PreviewIcon className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink-light dark:text-ink-dark">
                  Create {activeType === 'expense' ? 'Expense' : 'Income'} Category
                </p>
                <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                  Color and icon are auto-suggested and customizable
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="manage-cat-primary-name"
                  className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
                >
                  Primary name
                </label>
                <input
                  id="manage-cat-primary-name"
                  type="text"
                  placeholder="e.g. Subscriptions, Pets"
                  value={newPrimaryName}
                  onChange={(e) => setNewPrimaryName(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-sm bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
                />
              </div>
              <div>
                <label
                  htmlFor="manage-cat-sub-name"
                  className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
                >
                  First subcategory (optional)
                </label>
                <input
                  id="manage-cat-sub-name"
                  type="text"
                  placeholder="General"
                  value={newPrimarySubName}
                  onChange={(e) => setNewPrimarySubName(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-sm bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
                />
              </div>
            </div>

            {/* Color Palette Swatch Strip */}
            <div>
              <span className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
                Color
              </span>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORY_COLOR_PALETTE.map((hex) => {
                  const isSelected = selectedColor.toUpperCase() === hex.toUpperCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Select color ${hex}`}
                      onClick={() => {
                        setSelectedColor(hex);
                        setColorManuallyPicked(true);
                      }}
                      className={[
                        'w-6 h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer',
                        isSelected
                          ? 'ring-2 ring-offset-2 ring-ink-light dark:ring-ink-dark dark:ring-offset-surface-dark scale-110'
                          : 'hover:scale-105',
                      ].join(' ')}
                      style={{ backgroundColor: hex }}
                    >
                      {isSelected && <Check className="w-3 h-3 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Icon Picker */}
            <div>
              <span className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
                Icon
              </span>
              <div className="grid grid-cols-8 sm:grid-cols-10 gap-1.5 max-h-28 overflow-y-auto p-0.5">
                {CATEGORY_ICON_OPTIONS.map((opt) => {
                  const IconComp = opt.icon;
                  const isSelected = selectedIconKey === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      title={opt.label}
                      aria-label={`Select icon ${opt.label}`}
                      onClick={() => {
                        setSelectedIconKey(opt.key);
                        setIconManuallyPicked(true);
                      }}
                      className={[
                        'h-8 rounded-lg flex items-center justify-center transition-all cursor-pointer border',
                        isSelected
                          ? 'border-ink-light/40 dark:border-ink-dark/40 shadow-xs'
                          : 'border-transparent bg-surface-light/70 dark:bg-surface-dark/70 hover:bg-surface-light dark:hover:bg-surface-dark',
                      ].join(' ')}
                      style={
                        isSelected
                          ? {
                              backgroundColor: `${selectedColor}24`,
                              color: selectedColor,
                            }
                          : undefined
                      }
                    >
                      <IconComp className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>
            </div>

            {primaryError && (
              <p className="text-xs text-coral font-medium">{primaryError}</p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowCreatePrimary(false);
                  setPrimaryError(null);
                }}
                className="rounded-full px-3.5 py-1.5 text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPrimary}
                className="rounded-full px-4 py-1.5 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                {savingPrimary ? 'Creating…' : 'Create Category'}
              </button>
            </div>
          </form>
        )}

        {/* Grouped Primary & Subcategory List */}
        {groupedPrimaries.length === 0 ? (
          <div className="py-8 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
            No {activeType} categories yet. Use the form above to create your first one.
          </div>
        ) : (
          <div className="space-y-2.5">
            {groupedPrimaries.map((group) => {
              const GroupIcon = getCategoryIcon(group.primaryName, group.iconKey);
              const isAddingSub = addingSubForPrimary === group.primaryName;
              const activeCount = group.items.filter((i) => i.is_archived === 0).length;

              return (
                <div
                  key={group.primaryName}
                  className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-surface-light dark:bg-surface-dark overflow-hidden"
                >
                  {/* Primary Header */}
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-surface-muted-light/45 dark:bg-surface-muted-dark/45">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `${group.colorHex}20`,
                          color: group.colorHex,
                        }}
                      >
                        <GroupIcon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-ink-light dark:text-ink-dark truncate">
                          {group.primaryName}
                        </p>
                        <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                          {activeCount} active
                          {group.items.length > activeCount
                            ? ` · ${group.items.length - activeCount} archived`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (isAddingSub) {
                          setAddingSubForPrimary(null);
                          setSubError(null);
                        } else {
                          setAddingSubForPrimary(group.primaryName);
                          setNewSubName('');
                          setSubError(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Subcategory</span>
                    </button>
                  </div>

                  {/* Inline Add Subcategory Row */}
                  {isAddingSub && (
                    <div className="px-3.5 py-2.5 border-t border-black/[0.05] dark:border-white/[0.06] bg-sage-mint/[0.05] space-y-1.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          autoFocus
                          placeholder={`New subcategory under ${group.primaryName}…`}
                          value={newSubName}
                          onChange={(e) => setNewSubName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleCreateSubcategory(group);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              setAddingSubForPrimary(null);
                              setSubError(null);
                            }
                          }}
                          className="flex-1 min-w-0 rounded-xl px-3 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
                        />
                        <button
                          type="button"
                          disabled={savingSub}
                          onClick={() => void handleCreateSubcategory(group)}
                          className="rounded-full px-3 py-1.5 text-xs font-semibold bg-sage-mint text-white hover:opacity-95 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {savingSub ? 'Adding…' : 'Add'}
                        </button>
                      </div>
                      {subError && (
                        <p className="text-[11px] text-coral font-medium">{subError}</p>
                      )}
                    </div>
                  )}

                  {/* Subcategories List */}
                  <div className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
                    {group.items.map((cat) => {
                      const CatIcon = getCategoryIcon(cat.primary_name, cat.icon_key);
                      const catColor = getCategoryColor(cat.primary_name, cat.color_hex);
                      const isArchived = cat.is_archived === 1;
                      const isToggling = togglingId === cat.id;

                      return (
                        <div
                          key={cat.id}
                          className={[
                            'flex items-center justify-between gap-2 px-3.5 py-2',
                            isArchived ? 'opacity-60' : '',
                          ].join(' ')}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                              style={{
                                backgroundColor: `${catColor}18`,
                                color: catColor,
                              }}
                            >
                              <CatIcon className="w-3.5 h-3.5" />
                            </span>
                            <span className="text-xs font-medium text-ink-light dark:text-ink-dark truncate">
                              {cat.secondary_name || 'General'}
                            </span>
                            {isArchived && (
                              <PillBadge size="sm" variant="neutral">
                                Archived
                              </PillBadge>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={isToggling}
                            onClick={() => void handleToggleArchive(cat)}
                            aria-label={
                              isArchived
                                ? `Unarchive ${cat.primary_name} ${cat.secondary_name}`
                                : `Archive ${cat.primary_name} ${cat.secondary_name}`
                            }
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            {isArchived ? (
                              <>
                                <ArchiveRestore className="w-3 h-3" />
                                <span>Restore</span>
                              </>
                            ) : (
                              <>
                                <Archive className="w-3 h-3" />
                                <span>Archive</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheetOrModal>
  );
};
