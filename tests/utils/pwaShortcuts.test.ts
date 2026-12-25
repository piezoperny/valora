import { describe, expect, it, vi } from 'vitest';
import {
  consumePwaShortcutFromWindow,
  parsePwaShortcutUrl,
} from '../../src/utils/pwaShortcuts';
import {
  getStoragePersistenceStatus,
  requestStoragePersistence,
} from '../../src/utils/storagePersistence';

describe('PWA shortcut URL handling', () => {
  it('parses ?action=add-transaction and strips the query param', () => {
    const intent = parsePwaShortcutUrl('https://piezoperny.github.io/valora/?action=add-transaction');
    expect(intent).toEqual({
      tab: null,
      openQuickAdd: true,
      shouldCleanUrl: true,
      cleanedUrl: '/valora/',
    });
  });

  it('maps ?tab=transactions to ledger and ?tab=analytics to insights', () => {
    expect(parsePwaShortcutUrl('https://valora.app/?tab=transactions')).toEqual({
      tab: 'ledger',
      openQuickAdd: false,
      shouldCleanUrl: true,
      cleanedUrl: '/',
    });

    expect(parsePwaShortcutUrl('https://valora.app/?tab=analytics')).toEqual({
      tab: 'insights',
      openQuickAdd: false,
      shouldCleanUrl: true,
      cleanedUrl: '/',
    });
  });

  it('preserves unrelated query parameters and hash fragments when cleaning', () => {
    const intent = parsePwaShortcutUrl(
      'https://valora.app/sub/?tab=analytics&foo=bar#section',
    );
    expect(intent).toEqual({
      tab: 'insights',
      openQuickAdd: false,
      shouldCleanUrl: true,
      cleanedUrl: '/sub/?foo=bar#section',
    });
  });

  it('ignores unknown query params without modifying history', () => {
    const replaceState = vi.fn();
    const fakeWin = {
      location: { href: 'https://valora.app/?tab=unknown&action=other' } as Location,
      history: { state: { idx: 0 }, replaceState } as unknown as History,
    };

    const intent = consumePwaShortcutFromWindow(fakeWin);
    expect(intent?.tab).toBeNull();
    expect(intent?.openQuickAdd).toBe(false);
    expect(intent?.shouldCleanUrl).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('strips handled shortcut query params via window.history.replaceState', () => {
    const replaceState = vi.fn();
    const fakeWin = {
      location: { href: 'https://piezoperny.github.io/valora/?action=add-transaction' } as Location,
      history: { state: { page: 1 }, replaceState } as unknown as History,
    };

    const intent = consumePwaShortcutFromWindow(fakeWin);
    expect(intent?.openQuickAdd).toBe(true);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith({ page: 1 }, '', '/valora/');
  });
});

describe('Storage persistence helper', () => {
  it('returns persisted / not-persisted / unsupported safely based on navigator.storage', async () => {
    const originalStorage = navigator.storage;

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        persisted: vi.fn().mockResolvedValue(false),
        persist: vi.fn().mockResolvedValue(true),
      },
    });
    expect(await getStoragePersistenceStatus()).toBe('not-persisted');
    expect(await requestStoragePersistence()).toBe('persisted');

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: undefined,
    });
    expect(await getStoragePersistenceStatus()).toBe('unsupported');
    expect(await requestStoragePersistence()).toBe('unsupported');

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: originalStorage,
    });
  });
});
