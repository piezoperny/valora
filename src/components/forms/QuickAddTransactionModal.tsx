import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, Copy, Trash2, Users } from 'lucide-react';
import type { CreateCategoryInput } from '../../db/repositories';
import { evaluateAmountExpression } from '../../domain/amountExpression';
import {
  buildQuickAddMemory,
  deleteQuickAddTemplate,
  findAutoMatchMemory,
  parseQuickAddTemplates,
  QUICK_ADD_TEMPLATES_SETTING_KEY,
  rankQuickAddSuggestions,
  reorderQuickAddTemplate,
  serializeQuickAddTemplates,
  upsertQuickAddTemplate,
  type QuickAddMemoryEntry,
  type QuickAddTemplate,
} from '../../domain/quickAddMemory';
import type { Category, Transaction, TransactionType } from '../../types/models';
import {
  BottomSheetOrModal,
  DatePickerField,
  SegmentedControl,
} from '../ui';
import { QuickAddCategoryPicker } from './quick-add/QuickAddCategoryPicker';
import { QuickAddNotesField } from './quick-add/QuickAddNotesField';
import { QuickAddNumpad, type NumpadKey } from './quick-add/QuickAddNumpad';
import {
  QuickAddSplitEditor,
  type SplitDraftLine,
} from './quick-add/QuickAddSplitEditor';
import { QuickAddTemplatesStrip } from './quick-add/QuickAddTemplatesStrip';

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
  privacyMask?: boolean;
  settings?: Record<string, string>;
  onSaveSetting?: (key: string, value: string) => Promise<void> | void;
  initialTransaction?: Transaction | null;
  initialSplits?: readonly Transaction[];
  mode?: 'create' | 'edit' | 'duplicate';
  onSubmit: (payload: QuickAddTransactionPayload) => Promise<void> | void;
  onDelete?: (id: string) => Promise<void> | void;
  onDuplicate?: (tx: Transaction) => void;
  onCreateCategory?: (input: CreateCategoryInput) => Promise<Category | void>;
}

const EMPTY_TRANSACTIONS: readonly Transaction[] = [];
const EMPTY_SPLITS: readonly Transaction[] = [];

function toLocalIsoToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const QuickAddTransactionModal: React.FC<QuickAddTransactionModalProps> = ({
  open,
  onClose,
  categories,
  transactions = EMPTY_TRANSACTIONS,
  currency = '€',
  privacyMask = false,
  settings,
  onSaveSetting,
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

  // Advanced options (collapsible)
  const [splitOpen, setSplitOpen] = useState<boolean>(false);
  const [splitLines, setSplitLines] = useState<SplitDraftLine[]>([]);
  const [refundOpen, setRefundOpen] = useState<boolean>(false);
  const [refundSearch, setRefundSearch] = useState<string>('');
  const [refundOfTxId, setRefundOfTxId] = useState<string | null>(null);
  const [excludeFromStats, setExcludeFromStats] = useState<boolean>(false);

  // Smart memory & pinned templates state
  const rawTemplatesSetting = settings?.[QUICK_ADD_TEMPLATES_SETTING_KEY];
  const [templates, setTemplates] = useState<QuickAddTemplate[]>(() =>
    parseQuickAddTemplates(rawTemplatesSetting),
  );
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [autoMatchedHint, setAutoMatchedHint] = useState<string | null>(null);
  const [pinPanelOpen, setPinPanelOpen] = useState<boolean>(false);
  const [pinLabelDraft, setPinLabelDraft] = useState<string>('');
  const [pinIncludeAmount, setPinIncludeAmount] = useState<boolean>(true);
  const [pinSavedToast, setPinSavedToast] = useState<boolean>(false);
  const [savedAnotherCount, setSavedAnotherCount] = useState<number>(0);

  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const categoryManuallyPickedRef = useRef<boolean>(false);
  const initializedForRef = useRef<string | null>(null);
  const pendingCreatedCatRef = useRef<{ primary: string; secondary: string } | null>(null);

  useEffect(() => {
    setTemplates(parseQuickAddTemplates(rawTemplatesSetting));
  }, [rawTemplatesSetting]);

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

  const quickAddMemory = useMemo(
    () => buildQuickAddMemory(transactions, categories),
    [transactions, categories],
  );

  const noteSuggestions = useMemo(
    () => rankQuickAddSuggestions(quickAddMemory, notes, { limit: 5, txType }),
    [quickAddMemory, notes, txType],
  );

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
    setRefundSearch('');
    setSplitPeopleEnabled(false);
    setSplitPeopleStr('2');
    setActiveTemplateId(null);
    setAutoMatchedHint(null);
    setPinPanelOpen(false);
    setPinLabelDraft('');
    setPinSavedToast(false);
    setSavedAnotherCount(0);

    if (initialTransaction) {
      const inferredBaseType: 'withdrawal' | 'deposit' =
        initialTransaction.type === 'deposit' || initialTransaction.amount > 0
          ? 'deposit'
          : 'withdrawal';
      categoryManuallyPickedRef.current = true;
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
      categoryManuallyPickedRef.current = false;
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

  const persistTemplates = (next: QuickAddTemplate[]) => {
    setTemplates(next);
    void onSaveSetting?.(
      QUICK_ADD_TEMPLATES_SETTING_KEY,
      serializeQuickAddTemplates(next),
    );
  };

  const applyMemoryEntry = (
    entry: QuickAddMemoryEntry,
    options: { lockCategory: boolean; updateNotes: boolean },
  ) => {
    const targetCatType = entry.type === 'deposit' ? 'income' : 'expense';
    const matchingCats = categories.filter(
      (c) => c.deleted_at_ms === null && c.is_archived === 0 && c.type === targetCatType,
    );
    const hasPrimary = matchingCats.some((c) => c.primary_name === entry.primary_category);
    if (options.updateNotes) {
      setNotes(entry.note);
    }
    if (!hasPrimary) return;

    const matchingSub = matchingCats.find(
      (c) =>
        c.primary_name === entry.primary_category &&
        c.secondary_name === entry.secondary_category,
    );
    const fallbackSub = matchingCats.find(
      (c) => c.primary_name === entry.primary_category,
    );
    const nextSecondary = matchingSub?.secondary_name ?? fallbackSub?.secondary_name ?? '';

    if (entry.type !== txType) {
      setTxType(entry.type);
      if (entry.type === 'withdrawal') {
        setRefundOpen(false);
        setRefundOfTxId(null);
      }
    }
    setPrimaryCategory(entry.primary_category);
    setSecondaryCategory(nextSecondary);
    setAutoMatchedHint(
      nextSecondary
        ? `${entry.primary_category} · ${nextSecondary}`
        : entry.primary_category,
    );
    if (options.lockCategory) {
      categoryManuallyPickedRef.current = true;
    }
  };

  const handleNotesChange = (nextNotes: string) => {
    setNotes(nextNotes);
    if (nextNotes.trim().length < 2) {
      setAutoMatchedHint(null);
      return;
    }
    if (!categoryManuallyPickedRef.current && !splitOpen && !isEditing) {
      const match = findAutoMatchMemory(quickAddMemory, nextNotes);
      if (match) {
        applyMemoryEntry(match, { lockCategory: false, updateNotes: false });
      }
    }
  };

  const handleSelectNoteSuggestion = (entry: QuickAddMemoryEntry) => {
    applyMemoryEntry(entry, { lockCategory: true, updateNotes: true });
  };

  const handleSelectTemplate = (tpl: QuickAddTemplate) => {
    setActiveTemplateId(tpl.id);
    setErrorMsg(null);
    setAutoMatchedHint(null);
    setSplitOpen(false);
    setSplitLines([]);
    setRefundOpen(false);
    setRefundOfTxId(null);
    setSplitPeopleEnabled(false);
    categoryManuallyPickedRef.current = true;

    setTxType(tpl.type);
    setPrimaryCategory(tpl.primary_category);
    setSecondaryCategory(tpl.secondary_category);
    setNotes(tpl.notes);
    setAmountStr(tpl.amount !== null ? String(tpl.amount) : '');

    if (!date) {
      setDate(toLocalIsoToday());
      setDateError(false);
    }

    if (tpl.amount === null) {
      requestAnimationFrame(() => {
        amountInputRef.current?.focus();
      });
    }
  };

  const handlePrimarySelect = (name: string) => {
    pendingCreatedCatRef.current = null;
    categoryManuallyPickedRef.current = true;
    setAutoMatchedHint(null);
    setPrimaryCategory(name);
    const firstSec = activeCategories.find((c) => c.primary_name === name);
    setSecondaryCategory(firstSec?.secondary_name ?? '');
  };

  const handleSecondarySelect = (name: string) => {
    categoryManuallyPickedRef.current = true;
    setAutoMatchedHint(null);
    setSecondaryCategory(name);
  };

  const handleNumpadPress = (key: NumpadKey) => {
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

  const handleOpenPinPanel = () => {
    const nextOpen = !pinPanelOpen;
    setPinPanelOpen(nextOpen);
    setPinSavedToast(false);
    if (nextOpen) {
      const defaultLabel =
        notes.trim() || secondaryCategory || primaryCategory || 'Preset';
      setPinLabelDraft(defaultLabel);
      setPinIncludeAmount(totalAmountAbs > 0);
    }
  };

  const handleSaveTemplate = () => {
    const label =
      pinLabelDraft.trim() || notes.trim() || secondaryCategory || primaryCategory;
    if (!label || !primaryCategory) return;
    const matchedCat =
      activeCategories.find(
        (c) =>
          c.primary_name === primaryCategory &&
          c.secondary_name === secondaryCategory,
      ) ?? activeCategories.find((c) => c.primary_name === primaryCategory);

    const next = upsertQuickAddTemplate(templates, {
      label,
      type: txType,
      amount: pinIncludeAmount && totalAmountAbs > 0 ? totalAmountAbs : null,
      category_id: matchedCat?.id ?? null,
      primary_category: primaryCategory,
      secondary_category: secondaryCategory,
      notes: notes.trim(),
    });
    persistTemplates(next);
    setPinPanelOpen(false);
    setPinSavedToast(true);
  };

  const resetFormForAnother = () => {
    categoryManuallyPickedRef.current = false;
    setAmountStr('');
    setNotes('');
    setSplitOpen(false);
    setSplitLines([]);
    setRefundOpen(false);
    setRefundSearch('');
    setRefundOfTxId(null);
    setExcludeFromStats(false);
    setSplitPeopleEnabled(false);
    setSplitPeopleStr('2');
    setActiveTemplateId(null);
    setAutoMatchedHint(null);
    setPinPanelOpen(false);
    setPinSavedToast(false);
    setErrorMsg(null);
    setSavedAnotherCount((c) => c + 1);
    window.requestAnimationFrame(() => {
      amountInputRef.current?.focus();
    });
  };

  const submitForm = async (keepOpen: boolean) => {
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
        if (keepOpen && !isEditing) {
          resetFormForAnother();
        } else {
          onClose();
        }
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
      if (keepOpen && !isEditing) {
        resetFormForAnother();
      } else {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save transaction');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitForm(false);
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

  const modalFooter = (
    <div className="space-y-2">
      {errorMsg && (
        <p className="text-xs text-coral font-medium">{errorMsg}</p>
      )}
      {savedAnotherCount > 0 && !isEditing && (
        <p
          data-testid="tx-saved-another-status"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-sage-mint"
        >
          <Check className="w-3.5 h-3.5" />
          <span>
            {savedAnotherCount === 1
              ? 'Saved · ready for next'
              : `Saved ${savedAnotherCount} · ready for next`}
          </span>
        </p>
      )}
      <div className="flex items-center gap-2">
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
        {!isEditing && (
          <button
            type="button"
            disabled={submitting}
            data-testid="tx-save-another-btn"
            onClick={() => void submitForm(true)}
            className="inline-flex items-center justify-center rounded-full px-4 py-3 text-sm font-medium text-ink-light dark:text-ink-dark bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 shrink-0"
          >
            Save &amp; another
          </button>
        )}
        <button
          type="button"
          disabled={submitting}
          data-testid="tx-submit-btn"
          onClick={() => void submitForm(false)}
          className={[
            'flex-1 rounded-full px-5 py-3 text-sm font-semibold text-white shadow-sm hover:opacity-95 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50',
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
    </div>
  );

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
      footer={modalFooter}
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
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

        {/* 1-Tap Pinned Templates Strip (create mode) */}
        {!isEditing && (
          <QuickAddTemplatesStrip
            templates={templates}
            categories={categories}
            currency={currency}
            privacyMask={privacyMask}
            activeTemplateId={activeTemplateId}
            onSelectTemplate={handleSelectTemplate}
            onReorderTemplate={
              onSaveSetting
                ? (id, dir) =>
                    persistTemplates(reorderQuickAddTemplate(templates, id, dir))
                : undefined
            }
            onDeleteTemplate={
              onSaveSetting
                ? (id) => {
                    persistTemplates(deleteQuickAddTemplate(templates, id));
                    if (activeTemplateId === id) setActiveTemplateId(null);
                  }
                : undefined
            }
          />
        )}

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
              ref={amountInputRef}
              id="tx-amount-input"
              data-testid="tx-amount-input"
              type="text"
              inputMode="text"
              autoFocus
              placeholder="0.00"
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

          {showNumpad && <QuickAddNumpad onPress={handleNumpadPress} />}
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

        {/* Smart Notes Field (placed above Category so typing auto-prefills Category) */}
        <QuickAddNotesField
          value={notes}
          onChange={handleNotesChange}
          suggestions={noteSuggestions}
          categories={categories}
          autoMatchedHint={autoMatchedHint}
          onSelectSuggestion={handleSelectNoteSuggestion}
        />

        {/* Category & Subcategory Grid */}
        <QuickAddCategoryPicker
          txType={txType}
          categories={categories}
          primaryList={primaryList}
          secondaryList={secondaryList}
          primaryCategory={primaryCategory}
          secondaryCategory={secondaryCategory}
          onSelectPrimary={handlePrimarySelect}
          onSelectSecondary={handleSecondarySelect}
          onCreateCategory={onCreateCategory}
          onCreatedCategory={(nextPrimary, nextSecondary) => {
            pendingCreatedCatRef.current = {
              primary: nextPrimary,
              secondary: nextSecondary,
            };
            categoryManuallyPickedRef.current = true;
            setAutoMatchedHint(null);
            setPrimaryCategory(nextPrimary);
            setSecondaryCategory(nextSecondary);
          }}
        />

        {/* Collapsible Split / Refund / Exclude Options */}
        <QuickAddSplitEditor
          txType={txType}
          currency={currency}
          privacyMask={privacyMask}
          activeCategories={activeCategories}
          primaryCategory={primaryCategory}
          secondaryCategory={secondaryCategory}
          splitOpen={splitOpen}
          onToggleSplitOpen={() => {
            const next = !splitOpen;
            setSplitOpen(next);
            if (next && splitLines.length === 0) {
              initDefaultSplits();
            }
            if (next) {
              setRefundOpen(false);
              setRefundOfTxId(null);
              setPinPanelOpen(false);
            }
          }}
          splitLines={splitLines}
          onChangeSplitLines={setSplitLines}
          splitRemaining={splitRemaining}
          refundOpen={refundOpen}
          onToggleRefundOpen={() => setRefundOpen((v) => !v)}
          refundSearch={refundSearch}
          onChangeRefundSearch={setRefundSearch}
          refundOfTxId={refundOfTxId}
          onSelectRefundOfTxId={setRefundOfTxId}
          withdrawalCandidates={withdrawalCandidates}
          excludeFromStats={excludeFromStats}
          onChangeExcludeFromStats={setExcludeFromStats}
        />

        {/* Inline Pin as Template Action */}
        {onSaveSetting && !splitOpen && primaryCategory && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="tx-pin-template-toggle"
                onClick={handleOpenPinPanel}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark hover:text-sage-mint cursor-pointer transition-colors"
              >
                <BookmarkPlus className="w-3.5 h-3.5 text-sage-mint" />
                <span>{pinPanelOpen ? 'Cancel pinning' : 'Pin as template'}</span>
              </button>
              {pinSavedToast && (
                <span
                  data-testid="tx-pin-template-saved"
                  className="inline-flex items-center gap-1 text-xs font-medium text-sage-mint"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Pinned</span>
                </span>
              )}
            </div>

            {pinPanelOpen && (
              <div
                data-testid="tx-pin-template-panel"
                className="rounded-2xl border border-sage-mint/30 bg-sage-mint/[0.06] p-3 space-y-2.5"
              >
                <div>
                  <label
                    htmlFor="tx-pin-label-input"
                    className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
                  >
                    Template label
                  </label>
                  <input
                    id="tx-pin-label-input"
                    data-testid="tx-pin-label-input"
                    type="text"
                    placeholder="e.g. Groceries, Rent, Coffee…"
                    value={pinLabelDraft}
                    onChange={(e) => setPinLabelDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveTemplate();
                      }
                    }}
                    className="w-full rounded-xl px-3 py-1.5 text-xs bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-ink-light dark:text-ink-dark cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="tx-pin-include-amount"
                      checked={pinIncludeAmount}
                      disabled={totalAmountAbs <= 0}
                      onChange={(e) => setPinIncludeAmount(e.target.checked)}
                      className="rounded border-black/20 text-sage-mint focus:ring-sage-mint disabled:opacity-40"
                    />
                    <span>
                      {totalAmountAbs > 0
                        ? `Include amount (${privacyMask ? '••••' : `${currency}${totalAmountAbs.toFixed(2)}`})`
                        : 'Leave amount blank (enter each time)'}
                    </span>
                  </label>
                  <button
                    type="button"
                    data-testid="tx-pin-template-save"
                    onClick={handleSaveTemplate}
                    className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint text-white hover:opacity-95 cursor-pointer"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    <span>Save template</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

      </form>
    </BottomSheetOrModal>
  );
};
