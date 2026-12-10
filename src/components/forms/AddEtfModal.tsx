import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AssetClass } from '../../types/models';
import { BottomSheetOrModal } from '../ui';

export interface AddEtfPayload {
  symbol: string;
  quote_ticker: string;
  exchange_label: string;
  name: string;
  asset_class: AssetClass;
  portfolio_group: string;
  currency: string;
  metadata_json: string;
}

export type AddHoldingPayload = AddEtfPayload;

export interface AddEtfModalProps {
  open: boolean;
  onClose: () => void;
  defaultCurrency?: string;
  existingPortfolioGroups?: readonly string[];
  onSubmit: (payload: AddEtfPayload) => Promise<void> | void;
}

export type AddHoldingModalProps = AddEtfModalProps;

const ASSET_CLASS_OPTIONS: ReadonlyArray<{ value: AssetClass; label: string }> = [
  { value: 'etf', label: 'ETF' },
  { value: 'stock', label: 'Stock' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'commodity', label: 'Commodity' },
  { value: 'bond', label: 'Bond' },
  { value: 'fund', label: 'Fund' },
];

const DEFAULT_GROUPS = ['Core Portfolio', 'Growth Portfolio', 'Crypto Portfolio'];
const EMPTY_GROUPS: readonly string[] = [];

export const AddEtfModal: React.FC<AddEtfModalProps> = ({
  open,
  onClose,
  defaultCurrency = 'EUR',
  existingPortfolioGroups = EMPTY_GROUPS,
  onSubmit,
}) => {
  const uid = useId();
  const [symbol, setSymbol] = useState('');
  const [quoteTicker, setQuoteTicker] = useState('');
  const [exchangeLabel, setExchangeLabel] = useState('');
  const [name, setName] = useState('');
  const [assetClass, setAssetClass] = useState<AssetClass>('etf');
  const [portfolioGroup, setPortfolioGroup] = useState('Core Portfolio');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);
  const [notesMeta, setNotesMeta] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const portfolioGroupOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_GROUPS);
    for (const g of existingPortfolioGroups) {
      const trimmed = g.trim();
      if (trimmed) set.add(trimmed);
    }
    return Array.from(set);
  }, [existingPortfolioGroups]);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setSymbol('');
    setQuoteTicker('');
    setExchangeLabel('');
    setName('');
    setAssetClass('etf');
    setPortfolioGroup(portfolioGroupOptions[0] ?? 'Core Portfolio');
    setCreatingGroup(false);
    setNewGroupName('');
    setCurrency(defaultCurrency);
    setNotesMeta('');
    setErrorMsg(null);
  }, [open, defaultCurrency, portfolioGroupOptions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = symbol.trim().toUpperCase();
    if (!sym) {
      setErrorMsg('Ticker or symbol is required.');
      return;
    }
    const resolvedGroup = creatingGroup
      ? newGroupName.trim() || 'Core Portfolio'
      : portfolioGroup.trim() || 'Core Portfolio';
    const metadataObj: Record<string, unknown> = {};
    if (notesMeta.trim()) {
      metadataObj.notes = notesMeta.trim();
    }

    try {
      setSubmitting(true);
      await onSubmit({
        symbol: sym,
        quote_ticker: quoteTicker.trim() || sym,
        exchange_label: exchangeLabel.trim(),
        name: name.trim() || sym,
        asset_class: assetClass,
        portfolio_group: resolvedGroup,
        currency: currency.trim().toUpperCase() || 'EUR',
        metadata_json: JSON.stringify(metadataObj),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create holding');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title="Add Investment Holding"
      subtitle="Track ETFs, stocks, crypto, commodities, bonds, or funds by portfolio"
      maxWidthClass="sm:max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
            Asset Class
          </span>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            {ASSET_CLASS_OPTIONS.map((opt) => {
              const selected = assetClass === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setAssetClass(opt.value)}
                  className={[
                    'rounded-xl px-2 py-1.5 text-xs font-medium border transition-all cursor-pointer',
                    selected
                      ? 'border-sage-mint bg-sage-mint/12 text-sage-mint'
                      : 'border-black/[0.06] dark:border-white/[0.08] bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-ink-light dark:text-ink-dark hover:border-sage-mint/40',
                  ].join(' ')}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${uid}-symbol`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Symbol
            </label>
            <input
              id={`${uid}-symbol`}
              type="text"
              autoFocus
              placeholder="e.g. VWCE, BTC, AAPL"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
          <div>
            <label
              htmlFor={`${uid}-quote-ticker`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Quote Ticker
            </label>
            <input
              id={`${uid}-quote-ticker`}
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
            <label
              htmlFor={`${uid}-name`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Name
            </label>
            <input
              id={`${uid}-name`}
              type="text"
              placeholder="Vanguard FTSE All-World"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
          <div>
            <label
              htmlFor={`${uid}-exchange`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Exchange Label
            </label>
            <input
              id={`${uid}-exchange`}
              type="text"
              placeholder="e.g. BIT:VWCE"
              value={exchangeLabel}
              onChange={(e) => setExchangeLabel(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor={`${uid}-group`}
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark"
              >
                Portfolio Group
              </label>
              <button
                type="button"
                onClick={() => setCreatingGroup((v) => !v)}
                className="text-[11px] font-medium text-sage-mint hover:underline cursor-pointer"
              >
                {creatingGroup ? 'Choose existing' : '+ New group'}
              </button>
            </div>
            {creatingGroup ? (
              <input
                id={`${uid}-group`}
                type="text"
                placeholder="e.g. Retirement Portfolio"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            ) : (
              <select
                id={`${uid}-group`}
                value={portfolioGroup}
                onChange={(e) => setPortfolioGroup(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              >
                {portfolioGroupOptions.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label
              htmlFor={`${uid}-currency`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Currency
            </label>
            <input
              id={`${uid}-currency`}
              type="text"
              maxLength={5}
              placeholder="EUR"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor={`${uid}-notes`}
            className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
          >
            Notes / Strategy (optional)
          </label>
          <input
            id={`${uid}-notes`}
            type="text"
            placeholder="e.g. Long-term core allocation"
            value={notesMeta}
            onChange={(e) => setNotesMeta(e.target.value)}
            className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
          />
        </div>

        {errorMsg && <p className="text-xs text-coral font-medium">{errorMsg}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-2xl px-4 py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
        >
          {submitting ? 'Adding…' : 'Add Holding'}
        </button>
      </form>
    </BottomSheetOrModal>
  );
};

export const AddHoldingModal = AddEtfModal;
