export type PwaShortcutTab =
  | 'home'
  | 'ledger'
  | 'portfolio'
  | 'snapshots'
  | 'insights'
  | 'vault';

export interface PwaShortcutIntent {
  tab: PwaShortcutTab | null;
  openQuickAdd: boolean;
  shouldCleanUrl: boolean;
  cleanedUrl: string;
}

const TAB_ALIAS_MAP: Record<string, PwaShortcutTab> = {
  home: 'home',
  dashboard: 'home',
  transactions: 'ledger',
  ledger: 'ledger',
  portfolio: 'portfolio',
  snapshots: 'snapshots',
  analytics: 'insights',
  insights: 'insights',
  vault: 'vault',
};

/**
 * Parses PWA shortcut query parameters (`?action=add-transaction`, `?tab=transactions`,
 * `?tab=analytics`, etc.) and returns the resolved navigation/modal intent along with
 * a cleaned URL path that strips handled shortcut parameters.
 */
export function parsePwaShortcutUrl(href: string): PwaShortcutIntent {
  const url = new URL(href, 'https://valora.local');
  const params = url.searchParams;

  const rawAction = params.get('action')?.trim().toLowerCase() ?? null;
  const rawTab = params.get('tab')?.trim().toLowerCase() ?? null;

  const openQuickAdd = rawAction === 'add-transaction';
  const tab = rawTab ? (TAB_ALIAS_MAP[rawTab] ?? null) : null;

  const shouldCleanUrl = openQuickAdd || tab !== null;
  if (openQuickAdd) {
    params.delete('action');
  }
  if (tab !== null) {
    params.delete('tab');
  }

  const remainingSearch = params.toString();
  const cleanedUrl = `${url.pathname}${remainingSearch ? `?${remainingSearch}` : ''}${url.hash}`;

  return {
    tab,
    openQuickAdd,
    shouldCleanUrl,
    cleanedUrl,
  };
}

/**
 * Reads any PWA shortcut query params from `window.location.href` and strips them
 * via `window.history.replaceState` so page refreshes do not re-trigger the shortcut.
 */
export function consumePwaShortcutFromWindow(
  win: Pick<Window, 'location' | 'history'> | undefined = typeof window !== 'undefined'
    ? window
    : undefined,
): PwaShortcutIntent | null {
  if (!win || !win.location?.href) {
    return null;
  }
  try {
    const intent = parsePwaShortcutUrl(win.location.href);
    if (intent.shouldCleanUrl && typeof win.history?.replaceState === 'function') {
      win.history.replaceState(win.history.state, '', intent.cleanedUrl);
    }
    return intent;
  } catch {
    return null;
  }
}
