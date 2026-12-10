import React, { useEffect, useRef, useState } from 'react';
import type { Holding, HoldingSnapshot } from '../../types/models';
import { BottomSheetOrModal, SegmentedControl, TabularAmount } from '../ui';

export interface EditEtfPositionModalProps {
  open: boolean;
  holding: Holding | null;
  latestSnapshot?: HoldingSnapshot | null;
  initialShares?: number;
  initialUnitPrice?: number;
  currency?: string;
  onClose: () => void;
  onSave: (
    holding: Holding,
    newShares: number,
    newUnitPrice: number,
  ) => Promise<void> | void;
}

type ShareEditMode = 'exact' | 'delta';

export const EditEtfPositionModal: React.FC<EditEtfPositionModalProps> = ({
  open,
  holding,
  latestSnapshot = null,
  initialShares,
  initialUnitPrice,
  currency = '€',
  onClose,
  onSave,
}) => {
  const [mode, setMode] = useState<ShareEditMode>('exact');
  const [sharesInput, setSharesInput] = useState<string>('');
  const [priceInput, setPriceInput] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const baseShares = initialShares ?? latestSnapshot?.shares ?? 0;
  const basePrice = initialUnitPrice ?? latestSnapshot?.unit_price ?? 0;

  const prevOpenKeyRef = useRef<string | null>(null);
  const openKey = open && holding ? holding.id : null;

  useEffect(() => {
    if (!openKey) {
      prevOpenKeyRef.current = null;
      return;
    }
    if (prevOpenKeyRef.current === openKey) return;
    prevOpenKeyRef.current = openKey;
    setMode('exact');
    setSharesInput(String(baseShares));
    setPriceInput(String(basePrice));
    setErrorMsg(null);
  }, [openKey, baseShares, basePrice]);

  if (!holding) return null;

  const parsedSharesInput = Number.parseFloat(sharesInput.replace(',', '.')) || 0;
  const computedShares =
    mode === 'exact'
      ? Math.max(0, parsedSharesInput)
      : Math.max(0, baseShares + parsedSharesInput);
  const computedPrice = Math.max(
    0,
    Number.parseFloat(priceInput.replace(',', '.')) || 0,
  );
  const computedTotal = computedShares * computedPrice;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!Number.isFinite(computedShares) || computedShares < 0) {
      setErrorMsg('Enter a valid non-negative share count.');
      return;
    }
    try {
      setSaving(true);
      await onSave(holding, computedShares, computedPrice);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to update holding position.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title={`Edit ${holding.symbol}`}
      subtitle={holding.exchange_label || holding.quote_ticker || holding.portfolio_group}
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <SegmentedControl<ShareEditMode>
          fullWidth
          ariaLabel="Share edit mode"
          value={mode}
          onChange={(nextMode) => {
            setMode(nextMode);
            setSharesInput(nextMode === 'delta' ? '' : String(baseShares));
          }}
          options={[
            { value: 'exact', label: 'Set Exact Shares' },
            { value: 'delta', label: '+ Buy / - Sell' },
          ]}
        />

        <div className="rounded-3xl bg-lavender/[0.10] border border-lavender/25 p-4 flex items-center justify-between">
          <div>
            <span className="block text-xs text-ink-muted-light dark:text-ink-muted-dark">
              New Position Value
            </span>
            <TabularAmount
              amount={computedTotal}
              currency={currency}
              className="text-2xl font-bold"
            />
          </div>
          <div className="text-right">
            <span className="block text-xs text-ink-muted-light dark:text-ink-muted-dark">
              Total Shares
            </span>
            <span className="text-base font-semibold tabular-nums">
              {computedShares.toFixed(4).replace(/\.?0+$/, '')} sh
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="etf-shares-input"
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              {mode === 'exact' ? 'Total Shares' : 'Shares (+/-)'}
            </label>
            <input
              id="etf-shares-input"
              type="number"
              step="any"
              autoFocus
              placeholder={mode === 'delta' ? '+5.0' : '0'}
              value={sharesInput}
              onChange={(e) => setSharesInput(e.target.value)}
              className="w-full rounded-2xl px-3.5 py-2.5 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>

          <div>
            <label
              htmlFor="etf-price-input"
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Unit Price ({currency})
            </label>
            <input
              id="etf-price-input"
              type="number"
              step="any"
              min="0"
              value={priceInput}
              onChange={(e) => setPriceInput(e.target.value)}
              className="w-full rounded-2xl px-3.5 py-2.5 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        </div>

        {errorMsg && (
          <p className="text-xs text-coral font-medium">{errorMsg}</p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-full px-5 py-3.5 text-sm font-semibold bg-sage-mint text-white shadow-sm hover:opacity-95 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Update Position & Current Month'}
        </button>
      </form>
    </BottomSheetOrModal>
  );
};
