import React, { useEffect, useState } from 'react';
import { BottomSheetOrModal } from '../ui';

export interface AddEtfPayload {
  symbol: string;
  quote_ticker: string;
  exchange_label: string;
  name: string;
  current_shares: number;
  last_unit_price: number;
}

export interface AddEtfModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: AddEtfPayload) => Promise<void> | void;
}

export const AddEtfModal: React.FC<AddEtfModalProps> = ({
  open,
  onClose,
  onSubmit,
}) => {
  const [symbol, setSymbol] = useState('');
  const [quoteTicker, setQuoteTicker] = useState('');
  const [exchangeLabel, setExchangeLabel] = useState('');
  const [name, setName] = useState('');
  const [shares, setShares] = useState('0');
  const [unitPrice, setUnitPrice] = useState('0');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSymbol('');
    setQuoteTicker('');
    setExchangeLabel('');
    setName('');
    setShares('0');
    setUnitPrice('0');
    setErrorMsg(null);
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = symbol.trim().toUpperCase();
    if (!sym) {
      setErrorMsg('ETF Symbol is required.');
      return;
    }
    const parsedShares = Number.parseFloat(shares) || 0;
    const parsedPrice = Number.parseFloat(unitPrice) || 0;
    try {
      setSubmitting(true);
      await onSubmit({
        symbol: sym,
        quote_ticker: quoteTicker.trim() || sym,
        exchange_label: exchangeLabel.trim(),
        name: name.trim() || sym,
        current_shares: parsedShares,
        last_unit_price: parsedPrice,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create ETF');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title="Add ETF / Stock Holding"
      subtitle="Add a position to track in Monthly Snapshots & Live Quotes"
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Symbol
            </label>
            <input
              type="text"
              autoFocus
              placeholder="e.g. VWCE"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Quote Ticker
            </label>
            <input
              type="text"
              placeholder="e.g. VWCE.AS"
              value={quoteTicker}
              onChange={(e) => setQuoteTicker(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Exchange Label
            </label>
            <input
              type="text"
              placeholder="e.g. BIT:VWCE"
              value={exchangeLabel}
              onChange={(e) => setExchangeLabel(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Name
            </label>
            <input
              type="text"
              placeholder="Vanguard FTSE All-World"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Current Shares
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={shares}
              onChange={(e) => setShares(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Unit Price
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        </div>

        {errorMsg && <p className="text-xs text-coral font-medium">{errorMsg}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-2xl px-4 py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
        >
          {submitting ? 'Adding…' : 'Add ETF Holding'}
        </button>
      </form>
    </BottomSheetOrModal>
  );
};
