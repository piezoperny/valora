import React, { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, RefreshCw } from 'lucide-react';
import { forceCheckAndReloadPwa } from '../ui/PwaUpdateBanner';
import {
  clearPinHash,
  hashPin,
  isPinEnabled,
  savePinHash,
} from '../../security/pinLock';
import {
  clearWebAuthnCredential,
  getStoredCredentialId,
  isPlatformAuthenticatorAvailable,
  registerBiometricLock,
} from '../../security/webAuthn';
import { Card, PillBadge, SegmentedControl } from '../ui';

export type VaultThemeMode = 'light' | 'dark' | 'system';

const CURRENCY_CODE_BY_SYMBOL: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
  CHF: 'CHF',
};

export interface VaultPreferencesTabProps {
  theme: VaultThemeMode;
  onThemeChange: (mode: VaultThemeMode) => void;
  currencySymbol: string;
  onSaveSetting: (key: string, value: string) => Promise<void>;
  onPinConfiguredChange?: (configured: boolean) => void;
}

export const VaultPreferencesTab: React.FC<VaultPreferencesTabProps> = ({
  theme,
  onThemeChange,
  currencySymbol,
  onSaveSetting,
  onPinConfiguredChange,
}) => {
  const [currencyInput, setCurrencyInput] = useState(currencySymbol || '€');
  const [pinConfigured, setPinConfigured] = useState(() => isPinEnabled());
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(() =>
    Boolean(getStoredCredentialId()),
  );

  useEffect(() => {
    setCurrencyInput(currencySymbol || '€');
  }, [currencySymbol]);

  useEffect(() => {
    void isPlatformAuthenticatorAvailable().then(setBiometricAvailable);
  }, []);

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    if (newPin.length < 4) {
      setPinMsg('PIN must be at least 4 digits/characters.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinMsg('PIN entries do not match.');
      return;
    }
    try {
      const hash = await hashPin(newPin);
      savePinHash(hash);
      setPinConfigured(true);
      onPinConfiguredChange?.(true);
      setNewPin('');
      setConfirmPin('');
      setPinMsg('Device PIN lock enabled (stored locally only).');
    } catch (err) {
      setPinMsg(err instanceof Error ? err.message : 'Failed to save PIN.');
    }
  };

  const handleDisablePin = () => {
    clearPinHash();
    clearWebAuthnCredential();
    setPinConfigured(false);
    onPinConfiguredChange?.(false);
    setBiometricEnabled(false);
    setPinMsg('PIN & biometric lock disabled.');
  };

  const handleToggleBiometric = async () => {
    setPinMsg(null);
    if (biometricEnabled) {
      clearWebAuthnCredential();
      setBiometricEnabled(false);
      setPinMsg('Biometric unlock removed.');
      return;
    }
    try {
      await registerBiometricLock();
      setBiometricEnabled(true);
      setPinMsg('Biometric unlock registered.');
    } catch (err) {
      setPinMsg(
        err instanceof Error
          ? err.message
          : 'Biometric registration cancelled or unavailable.',
      );
    }
  };

  return (
    <div className="space-y-5" data-testid="vault-tab-preferences">
      <Card padding="lg" className="space-y-4">
        <h2 className="text-base font-semibold">Appearance &amp; Currency</h2>

        <div>
          <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
            Theme
          </label>
          <SegmentedControl<VaultThemeMode>
            size="sm"
            value={theme}
            onChange={onThemeChange}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'system', label: 'System' },
            ]}
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1.5">
            Display Currency Symbol
          </label>
          <div className="flex items-center gap-2">
            {['€', '$', '£', 'CHF'].map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => {
                  setCurrencyInput(sym);
                  void onSaveSetting('currency_symbol', sym);
                  void onSaveSetting(
                    'currency_code',
                    CURRENCY_CODE_BY_SYMBOL[sym] ?? 'EUR',
                  );
                }}
                className={[
                  'px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer',
                  currencyInput === sym
                    ? 'bg-sage-mint text-white'
                    : 'bg-surface-muted-light dark:bg-surface-muted-dark',
                ].join(' ')}
              >
                {sym}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <Card padding="lg" className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sage-mint" />
            <h2 className="text-base font-semibold">
              Device Lock (PIN &amp; Biometrics)
            </h2>
          </div>
          <PillBadge variant={pinConfigured ? 'mint' : 'neutral'}>
            {pinConfigured ? 'PIN Active' : 'Unlocked'}
          </PillBadge>
        </div>

        <form
          onSubmit={handleSavePin}
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
        >
          <input
            type="password"
            inputMode="numeric"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            placeholder={pinConfigured ? 'New PIN (4+ chars)' : 'Set PIN (4+ chars)'}
            className="rounded-xl px-3 py-2 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
          />
          <input
            type="password"
            inputMode="numeric"
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value)}
            placeholder="Confirm PIN"
            className="rounded-xl px-3 py-2 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="rounded-full px-4 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
            >
              {pinConfigured ? 'Update PIN' : 'Enable PIN'}
            </button>
            {pinConfigured && (
              <button
                type="button"
                onClick={handleDisablePin}
                className="rounded-full px-3 py-2 text-xs font-medium text-coral hover:bg-coral/10 cursor-pointer"
              >
                Disable
              </button>
            )}
          </div>
        </form>

        {biometricAvailable && pinConfigured && (
          <div className="flex items-center justify-between pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
            <div className="flex items-center gap-2 text-xs">
              <Fingerprint className="w-4 h-4 text-sage-mint" />
              <span>
                WebAuthn Biometric Unlock (Fingerprint / Touch ID / Windows Hello)
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleBiometric}
              className="rounded-full px-3.5 py-1.5 text-xs font-semibold bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              {biometricEnabled ? 'Remove Biometric' : 'Enable Biometric'}
            </button>
          </div>
        )}

        {pinMsg && (
          <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
            {pinMsg}
          </p>
        )}
      </Card>

      <Card
        padding="md"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
          <span className="font-semibold text-ink-light dark:text-ink-dark">
            Version &amp; Cache
          </span>{' '}
          · Build{' '}
          <code className="font-mono text-[11px]">
            {typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev'}
          </code>
        </div>
        <button
          type="button"
          onClick={() => void forceCheckAndReloadPwa()}
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Check for Update / Force Reload
        </button>
      </Card>
    </div>
  );
};
