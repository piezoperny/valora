import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import {
  mapCsvRowsToTransactions,
  parseCsvRows,
  suggestColumnMapping,
  type CsvColumnMapping,
  type CsvDatePreference,
  type CsvDelimiter,
} from '../../importers/csvImporter';
import type { Category, Transaction, TransactionType } from '../../types/models';
import { BottomSheetOrModal, PillBadge, SegmentedControl, TabularAmount } from '../ui';

export interface CsvImportRowInput {
  date: string;
  type: TransactionType;
  amount: number;
  category_id: string | null;
  primary_category: string;
  secondary_category: string;
  notes: string;
}

export interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  categories: readonly Category[];
  existingTransactions: readonly Transaction[];
  currency?: string;
  onImport: (rows: CsvImportRowInput[]) => Promise<void> | void;
}

type ImportStep = 'upload' | 'map' | 'preview';

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  open,
  onClose,
  categories,
  existingTransactions,
  currency = '€',
  onImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<ImportStep>('upload');
  const [rawText, setRawText] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [delimiterMode, setDelimiterMode] = useState<'auto' | CsvDelimiter>('auto');
  const [datePreference, setDatePreference] = useState<CsvDatePreference>('auto');
  const [mapping, setMapping] = useState<CsvColumnMapping>({
    dateCol: null,
    amountMode: 'single',
    amountCol: null,
    debitCol: null,
    creditCol: null,
    categoryCol: null,
    subcategoryCol: null,
    notesCol: null,
  });

  // Per-row overrides in preview: category selection & inclusion toggle
  const [skipDuplicates, setSkipDuplicates] = useState<boolean>(true);
  const [excludedRows, setExcludedRows] = useState<Set<number>>(new Set());
  const [categoryOverrides, setCategoryOverrides] = useState<
    Record<number, { categoryId: string | null; primary: string; secondary: string }>
  >({});
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [importing, setImporting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setRawText('');
    setFileName('');
    setDelimiterMode('auto');
    setDatePreference('auto');
    setSkipDuplicates(true);
    setExcludedRows(new Set());
    setCategoryOverrides({});
    setErrorMsg(null);
  }, [open]);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.deleted_at_ms === null && c.is_archived === 0),
    [categories],
  );

  const parsed = useMemo(() => {
    if (!rawText.trim()) {
      return { delimiter: ',' as CsvDelimiter, headers: [] as string[], rows: [] as string[][] };
    }
    return parseCsvRows(rawText, delimiterMode === 'auto' ? undefined : delimiterMode);
  }, [rawText, delimiterMode]);

  const candidates = useMemo(() => {
    if (parsed.rows.length === 0) return [];
    return mapCsvRowsToTransactions(parsed.rows, mapping, existingTransactions, {
      datePreference,
    });
  }, [parsed.rows, mapping, existingTransactions, datePreference]);

  const handleLoadText = (text: string, name?: string) => {
    setErrorMsg(null);
    setRawText(text);
    if (name) setFileName(name);
    const result = parseCsvRows(text, delimiterMode === 'auto' ? undefined : delimiterMode);
    if (result.headers.length === 0 || result.rows.length === 0) {
      setErrorMsg('No data rows detected. Check that your CSV includes a header row and at least one data row.');
      return;
    }
    setMapping(suggestColumnMapping(result.headers));
    setExcludedRows(new Set());
    setCategoryOverrides({});
    setStep('map');
  };

  const handleFile = async (file: File) => {
    try {
      const text = await file.text();
      handleLoadText(text, file.name);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read file.');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const resolveCategoryMatch = (
    primary: string,
    secondary: string,
    txType: TransactionType,
  ): { categoryId: string | null; primary: string; secondary: string } => {
    const targetType = txType === 'deposit' ? 'income' : 'expense';
    const exact = activeCategories.find(
      (c) =>
        c.primary_name.toLowerCase() === primary.toLowerCase() &&
        c.secondary_name.toLowerCase() === secondary.toLowerCase(),
    );
    if (exact) {
      return {
        categoryId: exact.id,
        primary: exact.primary_name,
        secondary: exact.secondary_name,
      };
    }
    const primaryMatch = activeCategories.find(
      (c) => c.primary_name.toLowerCase() === primary.toLowerCase(),
    );
    if (primaryMatch) {
      return {
        categoryId: primaryMatch.id,
        primary: primaryMatch.primary_name,
        secondary: primaryMatch.secondary_name,
      };
    }
    const fallback = activeCategories.find((c) => c.type === targetType) ?? activeCategories[0];
    if (fallback) {
      return {
        categoryId: fallback.id,
        primary: fallback.primary_name,
        secondary: fallback.secondary_name,
      };
    }
    return {
      categoryId: null,
      primary: primary || 'Uncategorized',
      secondary: secondary || 'General',
    };
  };

  const selectedRowsForImport = useMemo(() => {
    const out: CsvImportRowInput[] = [];
    for (const c of candidates) {
      if (!c.isValid || c.date === null || c.amount === null) continue;
      if (excludedRows.has(c.rowIndex)) continue;
      if (skipDuplicates && c.duplicateOf) continue;

      const override = categoryOverrides[c.rowIndex];
      const cat =
        override ?? resolveCategoryMatch(c.primaryCategory, c.secondaryCategory, c.type);

      out.push({
        date: c.date,
        type: c.type,
        amount: c.amount,
        category_id: cat.categoryId,
        primary_category: cat.primary,
        secondary_category: cat.secondary,
        notes: c.notes,
      });
    }
    return out;
  }, [candidates, excludedRows, skipDuplicates, categoryOverrides, activeCategories]);

  const stats = useMemo(() => {
    let valid = 0;
    let duplicates = 0;
    let invalid = 0;
    for (const c of candidates) {
      if (!c.isValid) invalid++;
      else {
        valid++;
        if (c.duplicateOf) duplicates++;
      }
    }
    return { total: candidates.length, valid, duplicates, invalid };
  }, [candidates]);

  const handleConfirmImport = async () => {
    if (selectedRowsForImport.length === 0) {
      setErrorMsg('No valid rows selected to import.');
      return;
    }
    try {
      setImporting(true);
      setErrorMsg(null);
      await onImport(selectedRowsForImport);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import CSV rows.');
    } finally {
      setImporting(false);
    }
  };

  const toggleRowIncluded = (rowIndex: number) => {
    setExcludedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const columnOptions = parsed.headers.map((h, i) => ({
    index: i,
    label: h || `Column ${i + 1}`,
  }));

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title="Import Transactions from CSV"
      subtitle="Parse bank exports locally with automatic duplicate detection"
      maxWidthClass="sm:max-w-3xl"
    >
      <div className="space-y-4">
        {/* Step Indicator */}
        <div className="flex items-center gap-2 text-xs">
          <PillBadge variant={step === 'upload' ? 'mint' : 'neutral'}>1. Upload / Paste</PillBadge>
          <span className="text-ink-muted-light dark:text-ink-muted-dark">→</span>
          <PillBadge variant={step === 'map' ? 'mint' : 'neutral'}>2. Map Columns</PillBadge>
          <span className="text-ink-muted-light dark:text-ink-muted-dark">→</span>
          <PillBadge variant={step === 'preview' ? 'mint' : 'neutral'}>3. Preview &amp; Import</PillBadge>
        </div>

        {/* STEP 1: Upload / Paste */}
        {step === 'upload' && (
          <div className="space-y-3">
            <div
              role="button"
              tabIndex={0}
              aria-label="Upload CSV or TSV file"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={[
                'rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-sage-mint/40',
                isDragging
                  ? 'border-sage-mint bg-sage-mint/10'
                  : 'border-black/[0.12] dark:border-white/[0.14] hover:border-sage-mint/60',
              ].join(' ')}
            >
              <Upload className="w-7 h-7 mx-auto mb-2 text-sage-mint" />
              <p className="text-sm font-medium text-ink-light dark:text-ink-dark">
                Drop a CSV or TSV file here, or click to browse
              </p>
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark mt-1">
                Supports comma, semicolon, or tab delimiters · European &amp; US numbers
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleFile(file);
                }}
              />
            </div>

            <div>
              <label
                htmlFor="csv-paste-input"
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
              >
                Or paste CSV / TSV content directly
              </label>
              <textarea
                id="csv-paste-input"
                rows={5}
                placeholder={'Date,Amount,Category,Notes\n2026-11-28,-45.20,Food,Groceries'}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                className="w-full rounded-2xl px-3.5 py-2.5 text-xs font-mono bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>

            {errorMsg && <p className="text-xs text-coral font-medium">{errorMsg}</p>}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={!rawText.trim()}
                onClick={() => handleLoadText(rawText, fileName || 'pasted.csv')}
                className="rounded-full px-5 py-2.5 text-sm font-semibold bg-sage-mint text-white hover:opacity-95 cursor-pointer disabled:opacity-40"
              >
                Continue to Mapping
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Delimiter & Column Mapping */}
        {step === 'map' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface-muted-light dark:bg-surface-muted-dark px-3.5 py-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <FileSpreadsheet className="w-4 h-4 text-sage-mint" />
                <span>{fileName || 'CSV Data'}</span>
                <span className="text-ink-muted-light dark:text-ink-muted-dark">
                  ({parsed.rows.length} rows, {parsed.headers.length} columns)
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                  Delimiter
                </span>
                <SegmentedControl<'auto' | CsvDelimiter>
                  fullWidth
                  size="sm"
                  value={delimiterMode}
                  onChange={(val) => {
                    setDelimiterMode(val);
                    const re = parseCsvRows(rawText, val === 'auto' ? undefined : val);
                    setMapping(suggestColumnMapping(re.headers));
                  }}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: ',', label: 'Comma' },
                    { value: ';', label: 'Semicolon' },
                    { value: '\t', label: 'Tab' },
                  ]}
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                  Date Format
                </span>
                <SegmentedControl<CsvDatePreference>
                  fullWidth
                  size="sm"
                  value={datePreference}
                  onChange={setDatePreference}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: 'DMY', label: 'DD/MM/YYYY' },
                    { value: 'MDY', label: 'MM/DD/YYYY' },
                  ]}
                />
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
                Amount Columns
              </span>
              <SegmentedControl<'single' | 'split_debit_credit'>
                size="sm"
                value={mapping.amountMode}
                onChange={(mode) => setMapping((m) => ({ ...m, amountMode: mode }))}
                options={[
                  { value: 'single', label: 'Single Amount Column' },
                  { value: 'split_debit_credit', label: 'Separate Debit / Credit' },
                ]}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ColumnSelect
                label="Date *"
                value={mapping.dateCol}
                options={columnOptions}
                onChange={(v) => setMapping((m) => ({ ...m, dateCol: v }))}
              />

              {mapping.amountMode === 'single' ? (
                <ColumnSelect
                  label="Amount *"
                  value={mapping.amountCol}
                  options={columnOptions}
                  onChange={(v) => setMapping((m) => ({ ...m, amountCol: v }))}
                />
              ) : (
                <>
                  <ColumnSelect
                    label="Debit (Expense)"
                    value={mapping.debitCol}
                    options={columnOptions}
                    onChange={(v) => setMapping((m) => ({ ...m, debitCol: v }))}
                  />
                  <ColumnSelect
                    label="Credit (Income)"
                    value={mapping.creditCol}
                    options={columnOptions}
                    onChange={(v) => setMapping((m) => ({ ...m, creditCol: v }))}
                  />
                </>
              )}

              <ColumnSelect
                label="Category (Optional)"
                value={mapping.categoryCol}
                options={columnOptions}
                onChange={(v) => setMapping((m) => ({ ...m, categoryCol: v }))}
              />
              <ColumnSelect
                label="Subcategory (Optional)"
                value={mapping.subcategoryCol}
                options={columnOptions}
                onChange={(v) => setMapping((m) => ({ ...m, subcategoryCol: v }))}
              />
              <ColumnSelect
                label="Notes / Description (Optional)"
                value={mapping.notesCol}
                options={columnOptions}
                onChange={(v) => setMapping((m) => ({ ...m, notesCol: v }))}
              />
            </div>

            {errorMsg && <p className="text-xs text-coral font-medium">{errorMsg}</p>}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="inline-flex items-center gap-1 rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-90 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={
                  mapping.dateCol === null ||
                  (mapping.amountMode === 'single'
                    ? mapping.amountCol === null
                    : mapping.debitCol === null && mapping.creditCol === null)
                }
                onClick={() => {
                  setErrorMsg(null);
                  setStep('preview');
                }}
                className="rounded-full px-5 py-2.5 text-sm font-semibold bg-sage-mint text-white hover:opacity-95 cursor-pointer disabled:opacity-40"
              >
                Preview {parsed.rows.length} Rows
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Preview & Duplicate Check */}
        {step === 'preview' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <PillBadge variant="neutral">{stats.total} total</PillBadge>
                <PillBadge variant="mint">{selectedRowsForImport.length} ready to import</PillBadge>
                {stats.duplicates > 0 && (
                  <PillBadge variant="amber">{stats.duplicates} duplicates</PillBadge>
                )}
                {stats.invalid > 0 && (
                  <PillBadge variant="coral">{stats.invalid} invalid</PillBadge>
                )}
              </div>

              {stats.duplicates > 0 && (
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="rounded border-black/20 text-sage-mint focus:ring-sage-mint"
                  />
                  <span>Skip detected duplicates</span>
                </label>
              )}
            </div>

            <div className="max-h-72 overflow-auto rounded-2xl border border-black/[0.06] dark:border-white/[0.08]">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-surface-muted-light dark:bg-surface-muted-dark border-b border-black/[0.06] dark:border-white/[0.08]">
                  <tr>
                    <th className="px-2.5 py-2 text-left">Include</th>
                    <th className="px-2.5 py-2 text-left">Date</th>
                    <th className="px-2.5 py-2 text-right">Amount</th>
                    <th className="px-2.5 py-2 text-left">Category</th>
                    <th className="px-2.5 py-2 text-left">Notes</th>
                    <th className="px-2.5 py-2 text-left">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
                  {candidates.slice(0, 200).map((c) => {
                    const isDupSkipped = Boolean(c.duplicateOf && skipDuplicates);
                    const isChecked =
                      c.isValid && !excludedRows.has(c.rowIndex) && !isDupSkipped;
                    const resolved =
                      categoryOverrides[c.rowIndex] ??
                      resolveCategoryMatch(c.primaryCategory, c.secondaryCategory, c.type);

                    return (
                      <tr
                        key={c.rowIndex}
                        className={[
                          !c.isValid
                            ? 'bg-coral/[0.06]'
                            : c.duplicateOf
                              ? 'bg-amber-500/[0.06]'
                              : '',
                        ].join(' ')}
                      >
                        <td className="px-2.5 py-2">
                          <input
                            type="checkbox"
                            disabled={!c.isValid || isDupSkipped}
                            checked={isChecked}
                            onChange={() => toggleRowIncluded(c.rowIndex)}
                            className="rounded border-black/20 text-sage-mint focus:ring-sage-mint"
                          />
                        </td>
                        <td className="px-2.5 py-2 tabular-nums whitespace-nowrap">
                          {c.date ?? <span className="text-coral">—</span>}
                        </td>
                        <td className="px-2.5 py-2 text-right tabular-nums whitespace-nowrap">
                          {c.amount !== null ? (
                            <TabularAmount
                              amount={c.amount}
                              currency={currency}
                              showSign
                              colorize
                            />
                          ) : (
                            <span className="text-coral">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2">
                          {activeCategories.length > 0 ? (
                            <select
                              value={resolved.categoryId ?? ''}
                              onChange={(e) => {
                                const found = activeCategories.find(
                                  (cat) => cat.id === e.target.value,
                                );
                                if (found) {
                                  setCategoryOverrides((prev) => ({
                                    ...prev,
                                    [c.rowIndex]: {
                                      categoryId: found.id,
                                      primary: found.primary_name,
                                      secondary: found.secondary_name,
                                    },
                                  }));
                                }
                              }}
                              className="rounded-lg px-2 py-1 text-[11px] bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
                            >
                              {activeCategories.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.primary_name} · {cat.secondary_name || 'General'}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span>
                              {resolved.primary} · {resolved.secondary}
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 max-w-[180px] truncate" title={c.notes}>
                          {c.notes || '—'}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          {!c.isValid ? (
                            <span className="text-coral font-medium">
                              {c.errors[0]}
                            </span>
                          ) : c.duplicateOf ? (
                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Duplicate ({c.duplicateOf.date})</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-sage-mint font-medium">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Ready</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {candidates.length > 200 && (
              <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
                Showing first 200 rows in preview. All {selectedRowsForImport.length} valid selected rows will be imported.
              </p>
            )}

            {errorMsg && <p className="text-xs text-coral font-medium">{errorMsg}</p>}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => setStep('map')}
                className="inline-flex items-center gap-1 rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-90 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={importing || selectedRowsForImport.length === 0}
                onClick={() => void handleConfirmImport()}
                className="rounded-full px-5 py-2.5 text-sm font-semibold bg-sage-mint text-white hover:opacity-95 cursor-pointer disabled:opacity-40"
              >
                {importing
                  ? 'Importing…'
                  : `Import ${selectedRowsForImport.length} Transactions`}
              </button>
            </div>
          </div>
        )}
      </div>
    </BottomSheetOrModal>
  );
};

interface ColumnSelectProps {
  label: string;
  value: number | null;
  options: { index: number; label: string }[];
  onChange: (colIndex: number | null) => void;
}

const ColumnSelect: React.FC<ColumnSelectProps> = ({
  label,
  value,
  options,
  onChange,
}) => {
  const selectId = useId();
  return (
    <div>
      <label
        htmlFor={selectId}
        className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
      >
        {label}
      </label>
      <select
        id={selectId}
        value={value === null ? '' : String(value)}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        className="w-full rounded-xl px-3 py-2 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
      >
        <option value="">— Not mapped —</option>
        {options.map((opt) => (
          <option key={opt.index} value={opt.index}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
};
