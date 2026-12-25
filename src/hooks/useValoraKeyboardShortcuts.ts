import { useEffect, useRef } from 'react';
import { hasOpenModal } from '../components/ui';
import type { SidebarNavTab } from '../components/layout/AppSidebar';

export interface UseValoraKeyboardShortcutsOptions {
  enabled: boolean;
  isModalOpen: boolean;
  activeTab: SidebarNavTab;
  ledgerSearchRef: React.RefObject<HTMLInputElement | null>;
  onSelectTab: (tab: SidebarNavTab) => void;
  onOpenQuickAdd: () => void;
  onTogglePrivacy: () => void;
  onOpenShortcuts: () => void;
}

const TAB_BY_DIGIT: Record<string, SidebarNavTab> = {
  '1': 'home',
  '2': 'ledger',
  '3': 'portfolio',
  '4': 'snapshots',
  '5': 'insights',
  '6': 'vault',
};

export function useValoraKeyboardShortcuts({
  enabled,
  isModalOpen,
  activeTab,
  ledgerSearchRef,
  onSelectTab,
  onOpenQuickAdd,
  onTogglePrivacy,
  onOpenShortcuts,
}: UseValoraKeyboardShortcutsOptions): void {
  const pendingLedgerSearchFocusRef = useRef(false);

  // Lazy-safe '/' search focus handoff once LedgerScreen mounts
  useEffect(() => {
    if (activeTab !== 'ledger' || !pendingLedgerSearchFocusRef.current) return;
    let cancelled = false;
    let attempts = 0;
    const tryFocus = () => {
      if (cancelled || !pendingLedgerSearchFocusRef.current) return;
      if (ledgerSearchRef.current) {
        pendingLedgerSearchFocusRef.current = false;
        ledgerSearchRef.current.focus();
        return;
      }
      attempts += 1;
      if (attempts < 40) {
        window.requestAnimationFrame(tryFocus);
      } else {
        pendingLedgerSearchFocusRef.current = false;
      }
    };
    window.requestAnimationFrame(tryFocus);
    return () => {
      cancelled = true;
    };
  }, [activeTab, ledgerSearchRef]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!enabled) return;
      if (
        isModalOpen ||
        hasOpenModal() ||
        Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTyping =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable);
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        onOpenQuickAdd();
      } else if (e.key === '/') {
        e.preventDefault();
        pendingLedgerSearchFocusRef.current = true;
        onSelectTab('ledger');
        if (ledgerSearchRef.current) {
          pendingLedgerSearchFocusRef.current = false;
          ledgerSearchRef.current.focus();
        }
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        onTogglePrivacy();
      } else if (e.key === '?') {
        e.preventDefault();
        onOpenShortcuts();
      } else if (TAB_BY_DIGIT[e.key]) {
        e.preventDefault();
        onSelectTab(TAB_BY_DIGIT[e.key]);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    enabled,
    isModalOpen,
    ledgerSearchRef,
    onSelectTab,
    onOpenQuickAdd,
    onTogglePrivacy,
    onOpenShortcuts,
  ]);
}
