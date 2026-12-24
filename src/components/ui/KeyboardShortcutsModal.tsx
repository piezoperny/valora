import React from 'react';
import { Keyboard } from 'lucide-react';
import { BottomSheetOrModal } from './BottomSheetOrModal';

export interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: {
  title: string;
  items: { keys: string[]; description: string }[];
}[] = [
  {
    title: 'Actions',
    items: [
      { keys: ['N'], description: 'Quick-add transaction' },
      { keys: ['/'], description: 'Jump to Ledger & focus search' },
      { keys: ['P'], description: 'Toggle Privacy Mode' },
      { keys: ['?'], description: 'Show keyboard shortcuts' },
      { keys: ['Esc'], description: 'Close active dialog or clear selection' },
    ],
  },
  {
    title: 'Navigation',
    items: [
      { keys: ['1'], description: 'Home dashboard' },
      { keys: ['2'], description: 'Transactions ledger' },
      { keys: ['3'], description: 'Portfolio holdings' },
      { keys: ['4'], description: 'Snapshots matrix' },
      { keys: ['5'], description: 'Insights & recap' },
      { keys: ['6'], description: 'Vault & settings' },
    ],
  },
];

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  open,
  onClose,
}) => {
  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title="Keyboard Shortcuts"
      subtitle="Available anywhere when not typing in a form field"
      maxWidthClass="sm:max-w-md"
    >
      <div className="space-y-4" data-testid="keyboard-shortcuts-modal">
        {SHORTCUT_GROUPS.map((group) => (
          <div key={group.title} className="space-y-1.5">
            <h3 className="text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark flex items-center gap-1.5">
              <Keyboard className="w-3.5 h-3.5 text-sage-mint" />
              <span>{group.title}</span>
            </h3>
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06] rounded-2xl border border-black/[0.06] dark:border-white/[0.06] overflow-hidden">
              {group.items.map((item) => (
                <div
                  key={item.description}
                  className="px-3 py-2 flex items-center justify-between gap-3 text-xs bg-surface-light/50 dark:bg-surface-dark/50"
                >
                  <span className="text-ink-light dark:text-ink-dark">
                    {item.description}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {item.keys.map((k) => (
                      <kbd
                        key={k}
                        className="inline-flex items-center justify-center min-w-[24px] px-1.5 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.1] text-ink-light dark:text-ink-dark"
                      >
                        {k}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </BottomSheetOrModal>
  );
};
