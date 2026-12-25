import type { SidebarNavTab } from '../components/layout/AppSidebar';

const prefetched = new Set<string>();

function runOnce(key: string, loader: () => Promise<unknown>): void {
  if (prefetched.has(key)) return;
  prefetched.add(key);
  void loader().catch(() => {
    prefetched.delete(key);
  });
}

export function prefetchScreen(tab: SidebarNavTab): void {
  switch (tab) {
    case 'ledger':
      runOnce('ledger', () => import('../screens/LedgerScreen'));
      break;
    case 'portfolio':
      runOnce('portfolio', () => import('../screens/PortfolioScreen'));
      break;
    case 'snapshots':
      runOnce('snapshots', () => import('../screens/SnapshotsMatrixScreen'));
      break;
    case 'insights':
      runOnce('insights', () => import('../screens/InsightsScreen'));
      break;
    case 'vault':
      runOnce('vault', () => import('../screens/VaultScreen'));
      break;
    case 'home':
      break;
  }
}

export function prefetchQuickAdd(): void {
  runOnce('quickAdd', () => import('../components/forms/QuickAddTransactionModal'));
}

/**
 * Schedules a low-priority idle prefetch of the two highest-frequency interactive
 * chunks (Quick-Add modal and Transactions Ledger) once initial paint settles.
 */
export function scheduleIdlePrefetch(): () => void {
  if (typeof window === 'undefined') return () => {};
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  const task = () => {
    prefetchQuickAdd();
    prefetchScreen('ledger');
  };
  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(task, { timeout: 2500 });
    return () => win.cancelIdleCallback?.(id);
  }
  const timer = window.setTimeout(task, 1800);
  return () => window.clearTimeout(timer);
}
