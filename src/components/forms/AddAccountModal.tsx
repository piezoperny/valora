import React, { useEffect, useState } from 'react';
import type { AccountGroupType } from '../../types/models';
import { BottomSheetOrModal, SegmentedControl } from '../ui';

export interface AddAccountPayload {
  name: string;
  group_type: AccountGroupType;
  country_code: string;
  currency: string;
}

export interface AddAccountModalProps {
  open: boolean;
  onClose: () => void;
  defaultCurrency?: string;
  onSubmit: (payload: AddAccountPayload) => Promise<void> | void;
}

export const AddAccountModal: React.FC<AddAccountModalProps> = ({
  open,
  onClose,
  defaultCurrency = 'EUR',
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [groupType, setGroupType] = useState<AccountGroupType>('cash_liquidity');
  const [countryCode, setCountryCode] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setGroupType('cash_liquidity');
    setCountryCode('');
    setCurrency(defaultCurrency);
    setErrorMsg(null);
  }, [open, defaultCurrency]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Account name is required.');
      return;
    }
    try {
      setSubmitting(true);
      await onSubmit({
        name: name.trim(),
        group_type: groupType,
        country_code: countryCode.trim().toUpperCase(),
        currency: currency.trim().toUpperCase() || 'EUR',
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
      title="Add Cash Account"
      subtitle="Track a bank account, savings pot, or cash on hand"
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
            Account Name
          </label>
          <input
            type="text"
            autoFocus
            placeholder="e.g. ES - Trade Republic"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
            Group
          </label>
          <SegmentedControl<AccountGroupType>
            fullWidth
            size="sm"
            value={groupType}
            onChange={setGroupType}
            options={[
              { value: 'cash_liquidity', label: 'Liquidity' },
              { value: 'savings', label: 'Savings' },
              { value: 'cash_on_hand', label: 'Cash' },
            ]}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Country Code
            </label>
            <input
              type="text"
              maxLength={4}
              placeholder="ES, IT, DE"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1">
              Currency
            </label>
            <input
              type="text"
              maxLength={5}
              placeholder="EUR"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
            />
          </div>
        </div>

        {errorMsg && <p className="text-xs text-coral font-medium">{errorMsg}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-2xl px-4 py-2.5 text-sm font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
        >
          {submitting ? 'Adding…' : 'Add Account'}
        </button>
      </form>
    </BottomSheetOrModal>
  );
};
