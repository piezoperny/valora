import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'valora_theme';
const PRIVACY_MASK_STORAGE_KEY = 'valora_privacy_mask_v1';

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function readStoredPrivacyMask(): boolean {
  try {
    return localStorage.getItem(PRIVACY_MASK_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function applyThemeToDocument(mode: ThemeMode): void {
  const root = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark);

  root.classList.toggle('dark', isDark);

  const color = isDark ? '#0B0F0D' : '#F7F6F2';
  const metaThemes = document.querySelectorAll('meta[name="theme-color"]');
  metaThemes.forEach((meta) => {
    meta.setAttribute('content', color);
  });
}

export function useValoraThemeAndPrivacy() {
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);
  const [privacyMask, setPrivacyMask] = useState<boolean>(readStoredPrivacyMask);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
    if (theme !== 'system' || typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => applyThemeToDocument('system');
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, [theme]);

  const togglePrivacyMask = useCallback(() => {
    setPrivacyMask((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PRIVACY_MASK_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const cycleTheme = useCallback(() => {
    setTheme((prev) =>
      prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system',
    );
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return {
    theme,
    setTheme,
    cycleTheme,
    privacyMask,
    setPrivacyMask,
    togglePrivacyMask,
    isOnline,
  };
}
