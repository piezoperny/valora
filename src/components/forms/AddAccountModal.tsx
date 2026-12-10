import React, { useEffect, useId, useRef, useState } from 'react';
import {
  LIABILITY_GROUP_TYPES,
  type AccountGroupType,
  type AccountMetadata,
} from '../../types/models';
import { BottomSheetOrModal, PillBadge } from '../ui';

export interface AddAccountPayload {
  name: string;
  group_type: AccountGroupType;
  is_liability: number;
  country_code: string;
  currency: string;
  metadata_json: string;
}

export interface AddAccountModalProps {
  open: boolean;
  onClose: () => void;
  defaultCurrency?: string;
  onSubmit: (payload: AddAccountPayload) => Promise<void> | void;
}

const GROUP_OPTIONS: ReadonlyArray<{
  value: AccountGroupType;
  label: string;
  section: 'Cash & Savings' | 'Assets' | 'Liabilities';
}> = [
  { value: 'cash_liquidity', label: 'Bank / Liquidity', section: 'Cash & Savings' },
  { value: 'savings', label: 'Savings', section: 'Cash & Savings' },
  { value: 'cash_on_hand', label: 'Cash on Hand', section: 'Cash & Savings' },
  { value: 'real_estate', label: 'Real Estate', section: 'Assets' },
  { value: 'vehicle', label: 'Vehicle', section: 'Assets' },
  { value: 'venture', label: 'Venture / Equity', section: 'Assets' },
  { value: 'pension', label: 'Pension', section: 'Assets' },
  { value: 'loan', label: 'Loan / Mortgage', section: 'Liabilities' },
  { value: 'credit_card', label: 'Credit Card', section: 'Liabilities' },
];

export const AddAccountModal: React.FC<AddAccountModalProps> = ({
  open,
  onClose,
  defaultCurrency = 'EUR',
  onSubmit,
}) => {
  const uid = useId();
  const [name, setName] = useState('');
  const [groupType, setGroupType] = useState<AccountGroupType>('cash_liquidity');
  const [countryCode, setCountryCode] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);

  // Optional metadata fields
  const [creditLimit, setCreditLimit] = useState('');
  const [apr, setApr] = useState('');
  const [payoffDate, setPayoffDate] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [annualDepreciationPct, setAnnualDepreciationPct] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setName('');
    setGroupType('cash_liquidity');
    setCountryCode('');
    setCurrency(defaultCurrency);
    setCreditLimit('');
    setApr('');
    setPayoffDate('');
    setPurchasePrice('');
    setAnnualDepreciationPct('');
    setErrorMsg(null);
  }, [open, defaultCurrency]);

  const isLiability = LIABILITY_GROUP_TYPES.has(groupType) ? 1 : 0;
  const isAssetGroup =
    groupType === 'real_estate' ||
    groupType === 'vehicle' ||
    groupType === 'venture';

  const buildMetadataJson = (): string => {
    const meta: AccountMetadata = {};
    const parsedLimit = Number.parseFloat(creditLimit);
    if (groupType === 'credit_card' && Number.isFinite(parsedLimit) && parsedLimit > 0) {
      meta.creditLimit = parsedLimit;
    }
    const parsedApr = Number.parseFloat(apr);
    if (isLiability === 1 && Number.isFinite(parsedApr) && parsedApr >= 0) {
      meta.apr = parsedApr;
    }
    if (groupType === 'loan' && payoffDate.trim()) {
      meta.payoffDate = payoffDate.trim();
    }
    const parsedPurchase = Number.parseFloat(purchasePrice);
    if (isAssetGroup && Number.isFinite(parsedPurchase) && parsedPurchase > 0) {
      meta.purchasePrice = parsedPurchase;
    }
    const parsedDep = Number.parseFloat(annualDepreciationPct);
    if (isAssetGroup && Number.isFinite(parsedDep) && parsedDep >= 0) {
      meta.annualDepreciationPct = parsedDep;
    }
    return JSON.stringify(meta);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Account or asset name is required.');
      return;
    }
    try {
      setSubmitting(true);
      await onSubmit({
        name: name.trim(),
        group_type: groupType,
        is_liability: isLiability,
        country_code: countryCode.trim().toUpperCase(),
        currency: currency.trim().toUpperCase() || 'EUR',
        metadata_json: buildMetadataJson(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create account');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title="Add Account, Asset or Liability"
      subtitle="Track cash, savings, real estate, vehicles, loans, or credit cards"
      maxWidthClass="sm:max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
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
            autoFocus
            placeholder={
              isLiability
                ? 'e.g. Amex Gold or Car Loan'
                : isAssetGroup
                  ? 'e.g. Primary Residence or 2022 Golf'
                  : 'e.g. ES - Trade Republic'
            }
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
              Type
            </span>
            <PillBadge variant={isLiability ? 'coral' : 'mint'}>
              {isLiability ? 'Liability (subtracted from Net Worth)' : 'Asset'}
            </PillBadge>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {GROUP_OPTIONS.map((opt) => {
              const selected = groupType === opt.value;
              const optIsLiability = LIABILITY_GROUP_TYPES.has(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setGroupType(opt.value)}
                  className={[
                    'rounded-xl px-2.5 py-2 text-xs font-medium text-left border transition-all cursor-pointer',
                    selected
                      ? optIsLiability
                        ? 'border-coral bg-coral/12 text-coral'
                        : 'border-sage-mint bg-sage-mint/12 text-sage-mint'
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
              htmlFor={`${uid}-country`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Country Code
            </label>
            <input
              id={`${uid}-country`}
              type="text"
              maxLength={4}
              placeholder="ES, IT, DE"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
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

        {/* Optional Metadata Fields */}
        {groupType === 'credit_card' && (
          <div className="grid grid-cols-2 gap-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
            <div>
              <label
                htmlFor={`${uid}-credit-limit`}
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
              >
                Credit Limit (optional)
              </label>
              <input
                id={`${uid}-credit-limit`}
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 5000"
                value={creditLimit}
                onChange={(e) => setCreditLimit(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>
            <div>
              <label
                htmlFor={`${uid}-cc-apr`}
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
              >
                APR % (optional)
              </label>
              <input
                id={`${uid}-cc-apr`}
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 18.9"
                value={apr}
                onChange={(e) => setApr(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>
          </div>
        )}

        {groupType === 'loan' && (
          <div className="grid grid-cols-2 gap-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
            <div>
              <label
                htmlFor={`${uid}-loan-apr`}
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
              >
                APR % (optional)
              </label>
              <input
                id={`${uid}-loan-apr`}
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 3.5"
                value={apr}
                onChange={(e) => setApr(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>
            <div>
              <label
                htmlFor={`${uid}-payoff-date`}
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
              >
                Payoff Date (optional)
              </label>
              <input
                id={`${uid}-payoff-date`}
                type="date"
                value={payoffDate}
                onChange={(e) => setPayoffDate(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>
          </div>
        )}

        {isAssetGroup && (
          <div className="grid grid-cols-2 gap-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
            <div>
              <label
                htmlFor={`${uid}-purchase-price`}
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
              >
                Purchase Price (optional)
              </label>
              <input
                id={`${uid}-purchase-price`}
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 25000"
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>
            <div>
              <label
                htmlFor={`${uid}-depreciation`}
                className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
              >
                Annual Depreciation % (optional)
              </label>
              <input
                id={`${uid}-depreciation`}
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 10"
                value={annualDepreciationPct}
                onChange={(e) => setAnnualDepreciationPct(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-sm tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
              />
            </div>
          </div>
        )}

        {errorMsg && <p className="text-xs text-coral font-medium">{errorMsg}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-2xl px-4 py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
        >
          {submitting
            ? 'Adding…'
            : isLiability
              ? 'Add Liability'
              : isAssetGroup
                ? 'Add Asset'
                : 'Add Account'}
        </button>
      </form>
    </BottomSheetOrModal>
  );
};
