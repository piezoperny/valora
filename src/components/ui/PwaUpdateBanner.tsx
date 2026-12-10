import { useEffect, useRef } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshCw, X } from 'lucide-react';

/**
 * Unregisters all Service Worker registrations and clears CacheStorage caches,
 * then reloads the page cleanly. Never touches OPFS (`valora.db`) or `localStorage`.
 */
export async function forceCheckAndReloadPwa(): Promise<void> {
  if ('serviceWorker' in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((reg) => reg.unregister()));
  }

  if ('caches' in window) {
    const cacheKeys = await window.caches.keys();
    await Promise.all(cacheKeys.map((key) => window.caches.delete(key)));
  }

  window.location.reload();
}

export function PwaUpdateBanner() {
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, []);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        if (intervalRef.current !== null) {
          clearInterval(intervalRef.current);
        }
        intervalRef.current = setInterval(() => {
          registration.update().catch(() => {});
        }, 60 * 60 * 1000);
      }
    },
  });

  if (!needRefresh) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2 flex items-center gap-2.5 rounded-full bg-ink-light dark:bg-surface-dark px-4 py-2 text-sm font-medium text-canvas-light dark:text-ink-dark shadow-lg ring-1 ring-white/10"
    >
      <span className="h-2 w-2 rounded-full bg-pine-bright animate-pulse" aria-hidden="true" />
      <span className="whitespace-nowrap">Valora update ready</span>
      <button
        type="button"
        onClick={() => updateServiceWorker(true)}
        className="inline-flex items-center gap-1 rounded-full bg-pine px-3 py-1 text-xs font-semibold text-white transition hover:bg-pine-deep active:scale-95 cursor-pointer"
      >
        <RefreshCw className="h-3 w-3" aria-hidden="true" />
        Reload
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label="Dismiss update notification"
        className="rounded-full p-1 text-ink-muted-dark transition hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export default PwaUpdateBanner;
