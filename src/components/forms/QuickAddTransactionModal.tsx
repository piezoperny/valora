import React, { useEffect, useMemo, useState } from 'react';
import { Delete, Trash2 } from 'lucide-react';
import type { Category, Transaction, TransactionType } from '../../types/models';
import { BottomSheetOrModal, FilterChip, SegmentedControl } from '../ui';
import { getCategoryColor, getCategoryIcon } from '../ui/CategoryIcon';

export interface QuickAddTransactionPayload {
  id?: string;
  date: string;
  type: TransactionType;
  amount: number; // signed: negative for withdrawal, positive for deposit
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  notes: string;
}

export interface QuickAddTransactionModalProps {
  open: boolean;
  onClose: () => void;
  categories: readonly Category[];
  currency?: string;
  initialTransaction?: Transaction | null;
  onSubmit: (payload: QuickAddTransactionPayload) => Promise<void> | void;
  onDelete?: (id: string) => Promise<void> | void;
}

function getTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getYesterdayIso(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const NUMPAD_KEYS = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '.',
  '0',
  'BACK',
] as const;

export const QuickAddTransactionModal: React.FC<QuickAddTransactionModalProps> = ({
  open,
  onClose,
  categories,
  currency = '€',
  initialTransaction = null,
  onSubmit,
  onDelete,
}) => {
  const isEditing = Boolean(initialTransaction);

  const [txType, setTxType] = useState<TransactionType>('withdrawal');
  const [amountStr, setAmountStr] = useState<string>('');
  const [date, setDate] = useState<string>(getTodayIso());
  const [primaryCategory, setPrimaryCategory] = useState<string>('');
  const [secondaryCategory, setSecondaryCategory] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [showNumpad, setShowNumpad] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeCategories = useMemo(() => {
    const targetType = txType === 'deposit' ? 'income' : 'expense';
    return categories.filter(
      (c) => c.deleted_at_ms === null && c.is_archived === 0 && c.type === targetType,
    );
  }, [categories, txType]);

  const primaryList = useMemo(() => {
    const seen = new Set<string>();
    const list: { name: string; colorHex: string }[] = [];
    for (const c of activeCategories) {
      if (!seen.has(c.primary_name)) {
        seen.add(c.primary_name);
        list.push({ name: c.primary_name, colorHex: c.color_hex });
      }
    }
    return list;
  }, [activeCategories]);

  const secondaryList = useMemo(() => {
    if (!primaryCategory) return [];
    return activeCategories.filter((c) => c.primary_name === primaryCategory);
  }, [activeCategories, primaryCategory]);

  // Reset form when modal opens or initialTransaction changes
  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (initialTransaction) {
      setTxType(initialTransaction.type);
      setAmountStr(String(Math.abs(initialTransaction.amount)));
      setDate(initialTransaction.date);
      setPrimaryCategory(initialTransaction.primary_category);
      setSecondaryCategory(initialTransaction.secondary_category);
      setNotes(initialTransaction.notes);
      setShowNumpad(false);
    } else {
      setTxType('withdrawal');
      setAmountStr('');
      setDate(getTodayIso());
      setPrimaryCategory('');
      setSecondaryCategory('');
      setNotes('');
    }
  }, [open, initialTransaction]);

  // Ensure valid default primary/secondary when type switches or categories load
  useEffect(() => {
    if (!open) return;
    if (primaryList.length === 0) {
      setPrimaryCategory('');
      setSecondaryCategory('');
      return;
    }
    const primaryExists = primaryList.some((p) => p.name === primaryCategory);
    if (!primaryExists) {
      const firstPrimary = primaryList[0].name;
      setPrimaryCategory(firstPrimary);
      const firstSec = activeCategories.find(
        (c) => c.primary_name === firstPrimary,
      );
      setSecondaryCategory(firstSec?.secondary_name ?? '');
    } else if (secondaryList.length > 0) {
      const secExists = secondaryList.some(
        (s) => s.secondary_name === secondaryCategory,
      );
      if (!secExists) {
        setSecondaryCategory(secondaryList[0].secondary_name);
      }
    }
  }, [
    open,
    primaryList,
    secondaryList,
    primaryCategory,
    secondaryCategory,
    activeCategories,
  ]);

  const handlePrimarySelect = (name: string) => {
    setPrimaryCategory(name);
    const firstSec = activeCategories.find((c) => c.primary_name === name);
    setSecondaryCategory(firstSec?.secondary_name ?? '');
  };

  const handleNumpadPress = (key: (typeof NUMPAD_KEYS)[number]) => {
    if (key === 'BACK') {
      setAmountStr((prev) => prev.slice(0, -1));
      return;
    }
    if (key === '.') {
      setAmountStr((prev) => {
        if (prev.includes('.')) return prev;
        return prev === '' ? '0.' : `${prev}.`;
      });
      return;
    }
    setAmountStr((prev) => {
      if (prev === '0') return key;
      const dotIdx = prev.indexOf('.');
      if (dotIdx !== -1 && prev.length - dotIdx > 2) return prev;
      return `${prev}${key}`;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const parsed = Number.parseFloat(amountStr.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setErrorMsg('Enter an amount greater than 0.');
      return;
    }
    if (!date) {
      setErrorMsg('Please select a date.');
      return;
    }
    const chosenPrimary = primaryCategory || 'Other';
    const matchedCat =
      activeCategories.find(
        (c) =>
          c.primary_name === chosenPrimary &&
          c.secondary_name === secondaryCategory,
      ) ?? activeCategories.find((c) => c.primary_name === chosenPrimary);

    const signedAmount =
      txType === 'withdrawal' ? -Math.abs(parsed) : Math.abs(parsed);

    try {
      setSubmitting(true);
      await onSubmit({
        id: initialTransaction?.id,
        date,
        type: txType,
        amount: signedAmount,
        category_id: matchedCat?.id ?? null,
        primary_category: chosenPrimary,
        secondary_category: secondaryCategory,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save transaction');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!initialTransaction || !onDelete) return;
    try {
      setSubmitting(true);
      await onDelete(initialTransaction.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title={isEditing ? 'Edit Transaction' : 'Quick Add Transaction'}
      subtitle={
        txType === 'withdrawal'
          ? 'Log an expense or purchase'
          : 'Log salary, refund, or income'
      }
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <SegmentedControl<TransactionType>
          fullWidth
          ariaLabel="Transaction type"
          value={txType}
          onChange={setTxType}
          options={[
            { value: 'withdrawal', label: 'Expense' },
            { value: 'deposit', label: 'Income' },
          ]}
        />

        {/* Expressive Hero Amount Card */}
        <div
          className={[
            'rounded-3xl p-4 border transition-colors',
            txType === 'withdrawal'
              ? 'bg-coral/[0.08] border-coral/20'
              : 'bg-sage-mint/[0.10] border-sage-mint/25',
          ].join(' ')}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor="tx-amount-input"
              className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark"
            >
              Amount
            </label>
            <button
              type="button"
              onClick={() => setShowNumpad((v) => !v)}
              className="text-[11px] font-semibold text-sage-mint hover:underline cursor-pointer"
            >
              {showNumpad ? 'Hide Numpad' : 'Show Numpad'}
            </button>
          </div>
          <div className="flex items-baseline gap-1.5 flex-nowrap">
            <span
              className={[
                'text-3xl font-bold shrink-0 whitespace-nowrap select-none',
                txType === 'withdrawal' ? 'text-coral' : 'text-sage-mint',
              ].join(' ')}
            >
              {txType === 'withdrawal' ? '-' : '+'}
              {currency}
            </span>
            <input
              id="tx-amount-input"
              data-testid="tx-amount-input"
              type="text"
              inputMode="decimal"
              autoFocus
              placeholder="0.00"
              value={amountStr}
              onChange={(e) => {
                const v = e.target.value.replace(',', '.');
                if (/^\d*\.?\d{0,2}$/.test(v)) {
                  setAmountStr(v);
                }
              }}
              className="w-full min-w-0 bg-transparent text-4xl font-bold tabular-nums tracking-tight text-ink-light dark:text-ink-dark focus:outline-none"
            />
          </div>

          {showNumpad && (
            <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
              {NUMPAD_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleNumpadPress(key)}
                  className="h-11 rounded-2xl bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] text-base font-medium tabular-nums flex items-center justify-center active:scale-95 transition-transform cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
                >
                  {key === 'BACK' ? <Delete className="w-4 h-4" /> : key}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quick Date Pills + Picker */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
              Date
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDate(getTodayIso())}
                className={[
                  'px-3 py-1 rounded-full text-xs font-medium transition-all active:scale-95 cursor-pointer',
                  date === getTodayIso()
                    ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                    : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark',
                ].join(' ')}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setDate(getYesterdayIso())}
                className={[
                  'px-3 py-1 rounded-full text-xs font-medium transition-all active:scale-95 cursor-pointer',
                  date === getYesterdayIso()
                    ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                    : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark',
                ].join(' ')}
              >
                Yesterday
              </button>
            </div>
          </div>
          <input
            id="tx-date-input"
            data-testid="tx-date-input"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full rounded-2xl px-3.5 py-2.5 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
          />
        </div>

        {/* Colorful M3 Expressive Category Icon Grid */}
        <div className="space-y-2.5">
          <div>
            <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-2">
              Category
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {primaryList.map((p) => {
                const Icon = getCategoryIcon(p.name);
                const color = getCategoryColor(p.name, p.colorHex);
                const selected = primaryCategory === p.name;
                return (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => handlePrimarySelect(p.name)}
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
            </div>
          </div>

          {secondaryList.length > 0 && (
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
                    onClick={() => setSecondaryCategory(s.secondary_name)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Notes */}
        <div>
          <label
            htmlFor="tx-notes-input"
            className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
          >
            Notes
          </label>
          <input
            id="tx-notes-input"
            data-testid="tx-notes-input"
            type="text"
            placeholder="Merchant, description, or tag…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-2xl px-3.5 py-2.5 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
          />
        </div>

        {errorMsg && (
          <p className="text-xs text-coral font-medium">{errorMsg}</p>
        )}

        {/* Oversized Pill Actions */}
        <div className="flex items-center gap-2 pt-1">
          {isEditing && onDelete && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleDelete}
              aria-label="Delete transaction"
              className="inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-3 text-sm font-medium text-coral bg-coral/10 hover:bg-coral/20 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete</span>
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            data-testid="tx-submit-btn"
            className={[
              'flex-1 rounded-full px-5 py-3.5 text-sm font-semibold text-white shadow-sm hover:opacity-95 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50',
              txType === 'withdrawal' ? 'bg-coral' : 'bg-sage-mint',
            ].join(' ')}
          >
            {submitting
              ? 'Saving…'
              : isEditing
                ? 'Update Transaction'
                : txType === 'withdrawal'
                  ? 'Save Expense'
                  : 'Save Income'}
          </button>
        </div>
      </form>
    </BottomSheetOrModal>
  );
};
