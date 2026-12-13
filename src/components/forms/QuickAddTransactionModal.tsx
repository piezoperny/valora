import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Delete, Link2, Plus, Split, Trash2, Users } from 'lucide-react';
import type { CreateCategoryInput } from '../../db/repositories';
import { evaluateAmountExpression } from '../../domain/amountExpression';
import type { Category, Transaction, TransactionType } from '../../types/models';
import {
  BottomSheetOrModal,
  DatePickerField,
  FilterChip,
  PillBadge,
  SegmentedControl,
  TabularAmount,
} from '../ui';
import {
  getCategoryColor,
  getCategoryIcon,
  pickNextCategoryColor,
  suggestIconKeyForName,
} from '../ui/CategoryIcon';

export interface QuickAddSplitLine {
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  amount: number; // signed: negative for withdrawal, positive for deposit
  notes: string;
}

export interface QuickAddTransactionPayload {
  id?: string;
  date: string;
  type: TransactionType;
  amount: number; // signed: negative for withdrawal, positive for deposit
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  notes: string;
  refund_of_tx_id?: string | null;
  exclude_from_stats?: number;
  splits?: QuickAddSplitLine[];
}

export interface QuickAddTransactionModalProps {
  open: boolean;
  onClose: () => void;
  categories: readonly Category[];
  transactions?: readonly Transaction[];
  currency?: string;
  initialTransaction?: Transaction | null;
  initialSplits?: readonly Transaction[];
  mode?: 'create' | 'edit' | 'duplicate';
  onSubmit: (payload: QuickAddTransactionPayload) => Promise<void> | void;
  onDelete?: (id: string) => Promise<void> | void;
  onDuplicate?: (tx: Transaction) => void;
  onCreateCategory?: (input: CreateCategoryInput) => Promise<Category | void>;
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
  '+',
  'BACK',
] as const;

const EMPTY_TRANSACTIONS: readonly Transaction[] = [];
const EMPTY_SPLITS: readonly Transaction[] = [];

export const QuickAddTransactionModal: React.FC<QuickAddTransactionModalProps> = ({
  open,
  onClose,
  categories,
  transactions = EMPTY_TRANSACTIONS,
  currency = '€',
  initialTransaction = null,
  initialSplits = EMPTY_SPLITS,
  mode,
  onSubmit,
  onDelete,
  onDuplicate,
  onCreateCategory,
}) => {
  const resolvedMode: 'create' | 'edit' | 'duplicate' =
    mode ?? (initialTransaction ? 'edit' : 'create');
  const isEditing = Boolean(initialTransaction) && resolvedMode === 'edit';
  const isDuplicating = Boolean(initialTransaction) && resolvedMode === 'duplicate';
  const currentInitKey = open
    ? `${resolvedMode}:${initialTransaction?.id ?? 'new'}`
    : null;
  const [initializedFor, setInitializedFor] = useState<string | null>(null);

  const [txType, setTxType] = useState<'withdrawal' | 'deposit'>('withdrawal');
  const [amountStr, setAmountStr] = useState<string>('');
  const [date, setDate] = useState<string>('');
  const [dateError, setDateError] = useState<boolean>(false);
  const [dateShakeKey, setDateShakeKey] = useState<number>(0);
  const [datePickerOpen, setDatePickerOpen] = useState<boolean>(false);
  const [primaryCategory, setPrimaryCategory] = useState<string>('');
  const [secondaryCategory, setSecondaryCategory] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [showNumpad, setShowNumpad] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [splitPeopleEnabled, setSplitPeopleEnabled] = useState<boolean>(false);
  const [splitPeopleStr, setSplitPeopleStr] = useState<string>('2');
  const parsedPeople = Number.parseInt(splitPeopleStr, 10);
  const splitPeopleCount = Number.isFinite(parsedPeople)
    ? Math.max(2, Math.min(99, parsedPeople))
    : 2;

  // v2 advanced options (collapsible, leaving 2-tap top flow untouched)
  const [splitOpen, setSplitOpen] = useState<boolean>(false);
  const [splitLines, setSplitLines] = useState<
    Array<{
      categoryId: string | null;
      primary: string;
      secondary: string;
      amountStr: string;
      notes: string;
    }>
  >([]);
  const [refundOpen, setRefundOpen] = useState<boolean>(false);
  const [refundSearch, setRefundSearch] = useState<string>('');
  const [refundOfTxId, setRefundOfTxId] = useState<string | null>(null);
  const [excludeFromStats, setExcludeFromStats] = useState<boolean>(false);

  // Inline category creation state (must NOT use <form> inside outer <form>)
  const [creatingPrimary, setCreatingPrimary] = useState<boolean>(false);
  const [newPrimaryName, setNewPrimaryName] = useState<string>('');
  const [newPrimarySubName, setNewPrimarySubName] = useState<string>('');
  const [creatingSub, setCreatingSub] = useState<boolean>(false);
  const [newSubName, setNewSubName] = useState<string>('');
  const [inlineCatError, setInlineCatError] = useState<string | null>(null);
  const [savingInlineCat, setSavingInlineCat] = useState<boolean>(false);

  const activeCategories = useMemo(() => {
    const targetType = txType === 'deposit' ? 'income' : 'expense';
    return categories.filter(
      (c) => c.deleted_at_ms === null && c.is_archived === 0 && c.type === targetType,
    );
  }, [categories, txType]);

  const primaryList = useMemo(() => {
    const seen = new Set<string>();
    const list: { name: string; colorHex: string; iconKey: string }[] = [];
    for (const c of activeCategories) {
      if (!seen.has(c.primary_name)) {
        seen.add(c.primary_name);
        list.push({
          name: c.primary_name,
          colorHex: c.color_hex,
          iconKey: c.icon_key,
        });
      }
    }
    return list;
  }, [activeCategories]);

  const secondaryList = useMemo(() => {
    if (!primaryCategory) return [];
    return activeCategories.filter((c) => c.primary_name === primaryCategory);
  }, [activeCategories, primaryCategory]);

  const withdrawalCandidates = useMemo(() => {
    const q = refundSearch.trim().toLowerCase();
    return transactions
      .filter(
        (t) =>
          t.deleted_at_ms === null &&
          t.type === 'withdrawal' &&
          (!initialTransaction || t.id !== initialTransaction.id),
      )
      .filter((t) => {
        if (!q) return true;
        return (
          t.primary_category.toLowerCase().includes(q) ||
          t.secondary_category.toLowerCase().includes(q) ||
          t.notes.toLowerCase().includes(q) ||
          t.date.includes(q)
        );
      })
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 30);
  }, [transactions, refundSearch, initialTransaction]);

  const initializedForRef = useRef<string | null>(null);
  const pendingCreatedCatRef = useRef<{ primary: string; secondary: string } | null>(null);

  // Reset form ONLY when modal opens or switches to a different transaction/mode
  useEffect(() => {
    if (!open) {
      initializedForRef.current = null;
      pendingCreatedCatRef.current = null;
      setInitializedFor(null);
      return;
    }
    if (initializedForRef.current === currentInitKey) {
      return;
    }
    initializedForRef.current = currentInitKey;
    pendingCreatedCatRef.current = null;

    setErrorMsg(null);
    setDateError(false);
    setDateShakeKey(0);
    setDatePickerOpen(false);
    setCreatingPrimary(false);
    setNewPrimaryName('');
    setNewPrimarySubName('');
    setCreatingSub(false);
    setNewSubName('');
    setInlineCatError(null);
    setRefundSearch('');
    setSplitPeopleEnabled(false);
    setSplitPeopleStr('2');

    if (initialTransaction) {
      const inferredBaseType: 'withdrawal' | 'deposit' =
        initialTransaction.type === 'deposit' || initialTransaction.amount > 0
          ? 'deposit'
          : 'withdrawal';
      setTxType(inferredBaseType);
      setAmountStr(String(Math.abs(initialTransaction.amount)));
      setDate(isDuplicating ? '' : initialTransaction.date);
      setPrimaryCategory(initialTransaction.primary_category);
      setSecondaryCategory(initialTransaction.secondary_category);
      setNotes(initialTransaction.notes);
      setShowNumpad(false);
      setRefundOfTxId(isDuplicating ? null : (initialTransaction.refund_of_tx_id ?? null));
      setRefundOpen(isDuplicating ? false : Boolean(initialTransaction.refund_of_tx_id));
      setExcludeFromStats(initialTransaction.exclude_from_stats === 1);

      if (initialTransaction.type === 'split_parent' && initialSplits.length > 0) {
        setSplitOpen(true);
        setSplitLines(
          initialSplits.map((s) => ({
            categoryId: s.category_id,
            primary: s.primary_category,
            secondary: s.secondary_category,
            amountStr: String(Math.abs(s.amount)),
            notes: s.notes,
          })),
        );
      } else {
        setSplitOpen(false);
        setSplitLines([]);
      }
    } else {
      setTxType('withdrawal');
      setAmountStr('');
      setDate('');
      setPrimaryCategory('');
      setSecondaryCategory('');
      setNotes('');
      setSplitOpen(false);
      setSplitLines([]);
      setRefundOpen(false);
      setRefundOfTxId(null);
      setExcludeFromStats(false);
    }
    setInitializedFor(currentInitKey);
  }, [open, initialTransaction, initialSplits, isDuplicating, currentInitKey]);

  // Ensure valid default primary/secondary when type switches or categories load
  useEffect(() => {
    if (!open || initializedFor !== currentInitKey) return;
    const pending = pendingCreatedCatRef.current;
    if (pending) {
      const arrived = activeCategories.some(
        (c) =>
          c.primary_name === pending.primary &&
          c.secondary_name === pending.secondary,
      );
      if (arrived) {
        pendingCreatedCatRef.current = null;
      } else if (
        primaryCategory === pending.primary &&
        secondaryCategory === pending.secondary
      ) {
        // Wait for freshly created category to arrive in props before fallback reset
        return;
      } else {
        pendingCreatedCatRef.current = null;
      }
    }
    const initialBaseType: 'withdrawal' | 'deposit' | null = initialTransaction
      ? initialTransaction.type === 'deposit' || initialTransaction.amount > 0
        ? 'deposit'
        : 'withdrawal'
      : null;
    if (
      isEditing &&
      initialTransaction &&
      txType === initialBaseType &&
      primaryCategory === initialTransaction.primary_category &&
      secondaryCategory === initialTransaction.secondary_category
    ) {
      return;
    }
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
    initializedFor,
    currentInitKey,
    isEditing,
    initialTransaction,
    txType,
    primaryList,
    secondaryList,
    primaryCategory,
    secondaryCategory,
    activeCategories,
  ]);

  const handlePrimarySelect = (name: string) => {
    pendingCreatedCatRef.current = null;
    setPrimaryCategory(name);
    const firstSec = activeCategories.find((c) => c.primary_name === name);
    setSecondaryCategory(firstSec?.secondary_name ?? '');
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
      pendingCreatedCatRef.current = { primary: nextPrimary, secondary: nextSecondary };
      setPrimaryCategory(nextPrimary);
      setSecondaryCategory(nextSecondary);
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
      pendingCreatedCatRef.current = { primary: primaryCategory, secondary: nextSecondary };
      setSecondaryCategory(nextSecondary);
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

  const handleNumpadPress = (key: (typeof NUMPAD_KEYS)[number]) => {
    if (key === 'BACK') {
      setAmountStr((prev) => prev.slice(0, -1));
      return;
    }
    if (key === '+') {
      setAmountStr((prev) => {
        if (!prev || /[+\-*/]$/.test(prev)) return prev;
        return `${prev}+`;
      });
      return;
    }
    if (key === '.') {
      setAmountStr((prev) => {
        const lastSegment = prev.split(/[+\-*/]/).pop() ?? '';
        if (lastSegment.includes('.')) return prev;
        return lastSegment === '' ? `${prev}0.` : `${prev}.`;
      });
      return;
    }
    setAmountStr((prev) => {
      if (prev === '0') return key;
      const lastSegment = prev.split(/[+\-*/]/).pop() ?? '';
      const dotIdx = lastSegment.indexOf('.');
      if (dotIdx !== -1 && lastSegment.length - dotIdx > 2) return prev;
      return `${prev}${key}`;
    });
  };

  const exprResult = useMemo(
    () => evaluateAmountExpression(amountStr),
    [amountStr],
  );
  const baseAmountAbs = exprResult.value ?? 0;
  const effectivePeopleCount =
    splitPeopleEnabled && txType === 'withdrawal'
      ? Math.max(2, Math.round(splitPeopleCount) || 2)
      : 1;
  const totalAmountAbs =
    effectivePeopleCount > 1
      ? Math.round((baseAmountAbs / effectivePeopleCount) * 100) / 100
      : baseAmountAbs;

  const commitExpressionIfValid = () => {
    if (exprResult.isExpression && exprResult.value !== null && exprResult.value > 0) {
      setAmountStr(exprResult.value.toFixed(2).replace(/\.00$/, ''));
    }
  };

  const splitSumAbs = splitLines.reduce(
    (sum, line) => sum + (Number.parseFloat(line.amountStr.replace(',', '.')) || 0),
    0,
  );
  const splitRemaining = totalAmountAbs - splitSumAbs;

  const initDefaultSplits = (cats: readonly Category[] = activeCategories) => {
    const firstCat = cats[0];
    const secondCat = cats[1] ?? firstCat;
    const half = totalAmountAbs > 0 ? (totalAmountAbs / 2).toFixed(2) : '';
    const rest =
      totalAmountAbs > 0
        ? Math.max(0, totalAmountAbs - Number(half)).toFixed(2)
        : '';
    setSplitLines([
      {
        categoryId: firstCat?.id ?? null,
        primary: firstCat?.primary_name ?? 'Other',
        secondary: firstCat?.secondary_name ?? 'General',
        amountStr: half,
        notes: '',
      },
      {
        categoryId: secondCat?.id ?? null,
        primary: secondCat?.primary_name ?? 'Other',
        secondary: secondCat?.secondary_name ?? 'General',
        amountStr: rest,
        notes: '',
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const evaluated = evaluateAmountExpression(amountStr);
    if (evaluated.error) {
      setErrorMsg(evaluated.error);
      return;
    }
    const baseParsed = evaluated.value;
    if (baseParsed === null || !Number.isFinite(baseParsed) || baseParsed <= 0) {
      setErrorMsg('Enter an amount greater than 0.');
      return;
    }
    if (!date) {
      setDateError(true);
      setDateShakeKey((k) => k + 1);
      setDatePickerOpen(true);
      return;
    }

    const parsed =
      effectivePeopleCount > 1
        ? Math.round((baseParsed / effectivePeopleCount) * 100) / 100
        : baseParsed;
    if (parsed <= 0) {
      setErrorMsg('Split amount must be greater than 0.');
      return;
    }

    const splitSuffix =
      effectivePeopleCount > 1
        ? `(split 1/${effectivePeopleCount} of ${currency}${baseParsed.toFixed(2)})`
        : '';
    const trimmedNotes = notes.trim();
    const finalNotes =
      splitSuffix && !trimmedNotes.includes(splitSuffix)
        ? trimmedNotes
          ? `${trimmedNotes} ${splitSuffix}`
          : splitSuffix
        : trimmedNotes;

    const sign = txType === 'withdrawal' ? -1 : 1;
    const signedAmount = sign * Math.abs(parsed);
    const submitId = isEditing ? initialTransaction?.id : undefined;

    if (splitOpen) {
      if (splitLines.length < 2) {
        setErrorMsg('Add at least 2 split lines or disable Split across categories.');
        return;
      }
      const parsedSplits: QuickAddSplitLine[] = [];
      let sum = 0;
      for (const line of splitLines) {
        const lineAmt = Number.parseFloat(line.amountStr.replace(',', '.'));
        if (!Number.isFinite(lineAmt) || lineAmt <= 0) {
          setErrorMsg('Every split line must have an amount greater than 0.');
          return;
        }
        sum += lineAmt;
        parsedSplits.push({
          category_id: line.categoryId,
          primary_category: line.primary || 'Other',
          secondary_category: line.secondary || '',
          amount: sign * Math.abs(lineAmt),
          notes: line.notes.trim(),
        });
      }
      if (Math.abs(sum - parsed) > 0.01) {
        setErrorMsg(
          `Split lines sum (${currency}${sum.toFixed(2)}) must equal total (${currency}${parsed.toFixed(2)}).`,
        );
        return;
      }

      try {
        setSubmitting(true);
        await onSubmit({
          id: submitId,
          date,
          type: 'split_parent',
          amount: signedAmount,
          category_id: null,
          primary_category: 'Split',
          secondary_category: `${parsedSplits.length} items`,
          notes: finalNotes,
          refund_of_tx_id: null,
          exclude_from_stats: excludeFromStats ? 1 : 0,
          splits: parsedSplits,
        });
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to save split transaction');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const chosenPrimary = primaryCategory || 'Other';
    const matchedCat =
      activeCategories.find(
        (c) =>
          c.primary_name === chosenPrimary &&
          c.secondary_name === secondaryCategory,
      ) ??
      activeCategories.find((c) => c.primary_name === chosenPrimary) ??
      categories.find(
        (c) =>
          c.deleted_at_ms === null &&
          c.primary_name === chosenPrimary &&
          c.secondary_name === secondaryCategory,
      );

    try {
      setSubmitting(true);
      await onSubmit({
        id: submitId,
        date,
        type: txType,
        amount: signedAmount,
        category_id:
          matchedCat?.id ??
          (isEditing &&
          initialTransaction &&
          chosenPrimary === initialTransaction.primary_category
            ? initialTransaction.category_id
            : null),
        primary_category: chosenPrimary,
        secondary_category: secondaryCategory,
        notes: finalNotes,
        refund_of_tx_id: txType === 'deposit' ? refundOfTxId : null,
        exclude_from_stats: excludeFromStats ? 1 : 0,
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
      title={
        isEditing
          ? 'Edit Transaction'
          : isDuplicating
            ? 'Duplicate Transaction'
            : 'Quick Add Transaction'
      }
      subtitle={
        txType === 'withdrawal'
          ? 'Log an expense or purchase'
          : 'Log salary, refund, or income'
      }
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <SegmentedControl<'withdrawal' | 'deposit'>
          fullWidth
          ariaLabel="Transaction type"
          value={txType}
          onChange={(next) => {
            if (next === txType) return;
            setTxType(next);
            if (next === 'withdrawal') {
              setRefundOpen(false);
              setRefundOfTxId(null);
            }
            if (splitOpen) {
              const targetType = next === 'deposit' ? 'income' : 'expense';
              const nextCats = categories.filter(
                (c) =>
                  c.deleted_at_ms === null &&
                  c.is_archived === 0 &&
                  c.type === targetType,
              );
              initDefaultSplits(nextCats);
            }
          }}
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
            <div className="flex items-center gap-2.5">
              {txType === 'withdrawal' && (
                <button
                  type="button"
                  data-testid="tx-split-people-toggle"
                  onClick={() => setSplitPeopleEnabled((v) => !v)}
                  className={[
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer border',
                    splitPeopleEnabled
                      ? 'bg-coral text-white border-coral'
                      : 'bg-surface-light/80 dark:bg-surface-dark/80 text-ink-muted-light dark:text-ink-muted-dark border-black/[0.08] dark:border-white/[0.1] hover:text-ink-light dark:hover:text-ink-dark',
                  ].join(' ')}
                >
                  <Users className="w-3 h-3" />
                  <span>
                    {splitPeopleEnabled ? `Split ÷ ${effectivePeopleCount}` : 'Split ÷ people'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowNumpad((v) => !v)}
                className="text-[11px] font-semibold text-sage-mint hover:underline cursor-pointer"
              >
                {showNumpad ? 'Hide Numpad' : 'Show Numpad'}
              </button>
            </div>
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
              inputMode="text"
              autoFocus
              placeholder="0.00 or 1.7+2"
              value={amountStr}
              onChange={(e) => {
                const v = e.target.value;
                if (/^[0-9.,+\-*/()\u00D7\u00F7\u2212\u2013\s]*$/.test(v)) {
                  setAmountStr(v);
                }
              }}
              onBlur={commitExpressionIfValid}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  exprResult.isExpression &&
                  exprResult.value !== null &&
                  exprResult.value > 0
                ) {
                  e.preventDefault();
                  commitExpressionIfValid();
                }
              }}
              className="w-full min-w-0 bg-transparent text-4xl font-bold tabular-nums tracking-tight text-ink-light dark:text-ink-dark focus:outline-none"
            />
          </div>

          {exprResult.isExpression && (
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              {exprResult.value !== null ? (
                <span
                  data-testid="tx-amount-expr-preview"
                  className="inline-flex items-center rounded-full px-2.5 py-0.5 font-semibold bg-surface-light/80 dark:bg-surface-dark/80 text-ink-light dark:text-ink-dark tabular-nums"
                >
                  = {currency}
                  {exprResult.value.toFixed(2)}
                </span>
              ) : (
                <span className="text-coral/90 text-[11px]">
                  {exprResult.error ?? '…'}
                </span>
              )}
            </div>
          )}

          {splitPeopleEnabled && txType === 'withdrawal' && (
            <div
              data-testid="tx-split-people-panel"
              className="mt-3 pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark">
                  Split amongst
                </span>
                <div className="flex items-center gap-1.5">
                  {[2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSplitPeopleStr(String(n))}
                      className={[
                        'px-2.5 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer',
                        splitPeopleCount === n
                          ? 'bg-coral text-white'
                          : 'bg-surface-light dark:bg-surface-dark text-ink-light dark:text-ink-dark border border-black/[0.08] dark:border-white/[0.1]',
                      ].join(' ')}
                    >
                      {n}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={2}
                    max={99}
                    aria-label="Custom number of people"
                    data-testid="tx-split-people-custom"
                    value={splitPeopleStr}
                    onChange={(e) => setSplitPeopleStr(e.target.value)}
                    onBlur={() => setSplitPeopleStr(String(splitPeopleCount))}
                    className="w-14 rounded-full px-2.5 py-1 text-xs font-semibold text-center tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] focus:outline-none"
                  />
                </div>
              </div>
              {baseAmountAbs > 0 && (
                <p
                  data-testid="tx-split-people-preview"
                  className="text-xs font-semibold text-coral tabular-nums"
                >
                  {currency}
                  {baseAmountAbs.toFixed(2)} ÷ {effectivePeopleCount} = {currency}
                  {totalAmountAbs.toFixed(2)} (your share)
                </p>
              )}
            </div>
          )}

          {showNumpad && (
            <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
              {NUMPAD_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleNumpadPress(key)}
                  className={[
                    'h-11 rounded-2xl bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] text-base font-medium tabular-nums flex items-center justify-center active:scale-95 transition-transform cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.05]',
                    key === '+' ? 'text-sage-mint font-bold' : '',
                  ].join(' ')}
                >
                  {key === 'BACK' ? <Delete className="w-4 h-4" /> : key}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Custom Date Selector + Calendar Popover */}
        <DatePickerField
          id="tx-date-input"
          testId="tx-date-input"
          label="Date"
          placeholder="Select a date"
          value={date}
          onChange={(nextDate) => {
            setDate(nextDate);
            if (nextDate) {
              setDateError(false);
            }
          }}
          open={datePickerOpen}
          onOpenChange={setDatePickerOpen}
          error={dateError}
          errorMessage="Please select a date"
          shakeKey={dateShakeKey}
        />

        {/* Colorful M3 Expressive Category Icon Grid */}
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
                    onClick={() => setSecondaryCategory(s.secondary_name)}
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

        {/* Collapsible v2 Options: Split, Refund Link, Exclude */}
        <div className="space-y-2 rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-surface-muted-light/40 dark:bg-surface-muted-dark/40 p-3">
          {/* 1. Split across categories */}
          <div>
            <button
              type="button"
              onClick={() => {
                const next = !splitOpen;
                setSplitOpen(next);
                if (next && splitLines.length === 0) {
                  initDefaultSplits();
                }
                if (next) {
                  setRefundOpen(false);
                  setRefundOfTxId(null);
                }
              }}
              className="w-full flex items-center justify-between text-xs font-medium text-ink-light dark:text-ink-dark cursor-pointer py-0.5"
            >
              <span className="inline-flex items-center gap-1.5">
                <Split className="w-3.5 h-3.5 text-sage-mint" />
                <span>Split across categories</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                {splitOpen && (
                  <PillBadge variant={Math.abs(splitRemaining) < 0.01 ? 'mint' : 'amber'}>
                    {Math.abs(splitRemaining) < 0.01
                      ? 'Balanced'
                      : `Remaining ${currency}${splitRemaining.toFixed(2)}`}
                  </PillBadge>
                )}
                {splitOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light" />
                )}
              </span>
            </button>

            {splitOpen && (
              <div className="mt-2.5 space-y-2">
                {splitLines.map((line, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] p-2.5 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <select
                        value={line.categoryId ?? '__unmapped__'}
                        onChange={(e) => {
                          const cat = activeCategories.find(
                            (c) => c.id === e.target.value,
                          );
                          if (!cat) return;
                          setSplitLines((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    categoryId: cat.id,
                                    primary: cat.primary_name,
                                    secondary: cat.secondary_name,
                                  }
                                : item,
                            ),
                          );
                        }}
                        className="flex-1 min-w-0 rounded-lg px-2 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                      >
                        {(!line.categoryId ||
                          !activeCategories.some((c) => c.id === line.categoryId)) && (
                          <option value={line.categoryId ?? '__unmapped__'}>
                            {line.primary} · {line.secondary || 'General'} (Archived)
                          </option>
                        )}
                        {activeCategories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.primary_name} · {cat.secondary_name || 'General'}
                          </option>
                        ))}
                      </select>

                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={line.amountStr}
                        onChange={(e) =>
                          setSplitLines((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, amountStr: e.target.value } : item,
                            ),
                          )
                        }
                        className="w-24 rounded-lg px-2 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                      />

                      {splitLines.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSplitLines((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove split line"
                          className="p-1 text-coral hover:opacity-80 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      placeholder="Line note (optional)…"
                      value={line.notes}
                      onChange={(e) =>
                        setSplitLines((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, notes: e.target.value } : item,
                          ),
                        )
                      }
                      className="w-full rounded-lg px-2 py-1 text-[11px] bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.05] dark:border-white/[0.06]"
                    />
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() => {
                    const firstCat = activeCategories[0];
                    setSplitLines((prev) => [
                      ...prev,
                      {
                        categoryId: firstCat?.id ?? null,
                        primary: firstCat?.primary_name ?? primaryCategory ?? 'Other',
                        secondary: firstCat?.secondary_name ?? secondaryCategory ?? 'General',
                        amountStr: splitRemaining > 0 ? splitRemaining.toFixed(2) : '',
                        notes: '',
                      },
                    ]);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sage-mint hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add split line</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. Link as refund (only for deposits when not split) */}
          {txType === 'deposit' && !splitOpen && (
            <div className="pt-1.5 border-t border-black/[0.05] dark:border-white/[0.06]">
              <button
                type="button"
                onClick={() => setRefundOpen((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-ink-light dark:text-ink-dark cursor-pointer py-0.5"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-sage-mint" />
                  <span>Link as refund</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {refundOfTxId && <PillBadge variant="mint">Linked</PillBadge>}
                  {refundOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-ink-muted-light" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-ink-muted-light" />
                  )}
                </span>
              </button>

              {refundOpen && (
                <div className="mt-2 space-y-2">
                  <input
                    type="text"
                    placeholder="Search prior expenses by category, note, or date…"
                    value={refundSearch}
                    onChange={(e) => setRefundSearch(e.target.value)}
                    className="w-full rounded-xl px-3 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08]"
                  />

                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {refundOfTxId && (
                      <button
                        type="button"
                        onClick={() => setRefundOfTxId(null)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] text-coral hover:bg-coral/10 cursor-pointer"
                      >
                        Clear refund link
                      </button>
                    )}
                    {withdrawalCandidates.length === 0 ? (
                      <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark px-1">
                        No matching withdrawal transactions found.
                      </p>
                    ) : (
                      withdrawalCandidates.map((tx) => {
                        const selected = refundOfTxId === tx.id;
                        return (
                          <button
                            key={tx.id}
                            type="button"
                            onClick={() => setRefundOfTxId(tx.id)}
                            className={[
                              'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] border cursor-pointer transition-colors',
                              selected
                                ? 'border-sage-mint bg-sage-mint/12'
                                : 'border-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.05]',
                            ].join(' ')}
                          >
                            <div className="min-w-0">
                              <span className="font-medium block truncate">
                                {tx.primary_category}
                                {tx.notes ? ` · ${tx.notes}` : ''}
                              </span>
                              <span className="text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                                {tx.date}
                              </span>
                            </div>
                            <TabularAmount
                              amount={tx.amount}
                              currency={currency}
                              className="shrink-0 font-semibold"
                            />
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. Exclude from stats */}
          <div className="pt-1.5 border-t border-black/[0.05] dark:border-white/[0.06]">
            <label className="inline-flex items-center gap-2 text-xs text-ink-light dark:text-ink-dark cursor-pointer select-none">
              <input
                type="checkbox"
                checked={excludeFromStats}
                onChange={(e) => setExcludeFromStats(e.target.checked)}
                className="rounded border-black/20 text-sage-mint focus:ring-sage-mint"
              />
              <span>Exclude from stats (transfers, internal moves)</span>
            </label>
          </div>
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
          {isEditing && onDuplicate && initialTransaction && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => onDuplicate(initialTransaction)}
              aria-label="Duplicate transaction"
              data-testid="tx-duplicate-btn"
              className="inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-3 text-sm font-medium text-ink-light dark:text-ink-dark bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] active:scale-95 transition-all cursor-pointer disabled:opacity-50"
            >
              <Copy className="w-4 h-4" />
              <span>Duplicate</span>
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
