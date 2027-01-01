import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { Transaction } from '../../types/models';

export interface LedgerRowActionsProps {
  tx: Transaction;
  showEditButton?: boolean;
  isJustPinned?: boolean;
  onPinAsTemplate?: (tx: Transaction) => void;
  onDuplicateTransaction?: (tx: Transaction) => void;
  onEditTransaction?: (tx: Transaction) => void;
  onDeleteTransaction: (id: string) => Promise<void> | void;
}

export const LedgerRowActions: React.FC<LedgerRowActionsProps> = ({
  tx,
  showEditButton = false,
  isJustPinned = false,
  onPinAsTemplate,
  onDuplicateTransaction,
  onEditTransaction,
  onDeleteTransaction,
}) => {
  const label = tx.notes || tx.primary_category;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleDelete = () => {
    setMenuOpen(false);
    Promise.resolve(onDeleteTransaction(tx.id)).catch((err) => {
      console.error('Failed to delete transaction:', err);
    });
  };

  return (
    <>
      {/* Desktop inline actions (hover/focus-within revealed) */}
      <div
        className={[
          'hidden sm:inline-flex items-center gap-0.5 transition-opacity duration-150',
          isJustPinned
            ? 'opacity-100'
            : 'opacity-35 group-hover:opacity-100 group-focus-within:opacity-100',
        ].join(' ')}
      >
        {onPinAsTemplate && tx.type !== 'split_parent' && (
          <button
            type="button"
            title={isJustPinned ? 'Pinned as template' : 'Pin as template'}
            aria-label={`Pin transaction ${label} as template`}
            onClick={(e) => {
              e.stopPropagation();
              onPinAsTemplate(tx);
            }}
            className={[
              'p-1.5 rounded-full transition-colors cursor-pointer',
              isJustPinned
                ? 'text-sage-mint bg-sage-mint/15'
                : 'text-ink-muted-light dark:text-ink-muted-dark hover:text-sage-mint hover:bg-sage-mint/10',
            ].join(' ')}
          >
            {isJustPinned ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <BookmarkPlus className="w-3.5 h-3.5" />
            )}
          </button>
        )}
        {onDuplicateTransaction && (
          <button
            type="button"
            title="Duplicate"
            aria-label={`Duplicate transaction ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              onDuplicateTransaction(tx);
            }}
            className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-sage-mint hover:bg-sage-mint/10 transition-colors cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
        )}
        {showEditButton && onEditTransaction && (
          <button
            type="button"
            title="Edit"
            aria-label={`Edit transaction ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              onEditTransaction(tx);
            }}
            className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          title="Delete"
          aria-label={`Delete transaction ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            handleDelete();
          }}
          className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-coral hover:bg-coral/10 transition-colors cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Mobile calm overflow menu (row tap already edits; menu holds Edit, Duplicate, Pin, Delete) */}
      <div className="relative inline-flex items-center sm:hidden" ref={menuRef}>
        <button
          type="button"
          data-testid={`ledger-row-more-${tx.id}`}
          aria-label={`More actions for ${label}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
          className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>

        {menuOpen && (
          <div
            role="menu"
            data-testid={`ledger-row-menu-${tx.id}`}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-full mt-1 w-44 rounded-2xl bg-surface-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.1] shadow-xl p-1.5 z-30 space-y-0.5 text-xs"
          >
            {onEditTransaction && (
              <button
                type="button"
                role="menuitem"
                data-testid={`ledger-row-edit-mobile-${tx.id}`}
                onClick={() => {
                  setMenuOpen(false);
                  onEditTransaction(tx);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark" />
                <span>Edit</span>
              </button>
            )}
            {onDuplicateTransaction && (
              <button
                type="button"
                role="menuitem"
                data-testid={`ledger-row-duplicate-mobile-${tx.id}`}
                onClick={() => {
                  setMenuOpen(false);
                  onDuplicateTransaction(tx);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-sage-mint" />
                <span>Duplicate</span>
              </button>
            )}
            {onPinAsTemplate && tx.type !== 'split_parent' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onPinAsTemplate(tx);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-white/[0.08] cursor-pointer"
              >
                {isJustPinned ? (
                  <Check className="w-3.5 h-3.5 text-sage-mint" />
                ) : (
                  <BookmarkPlus className="w-3.5 h-3.5 text-sage-mint" />
                )}
                <span>{isJustPinned ? 'Pinned' : 'Pin as template'}</span>
              </button>
            )}
            <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
            <button
              type="button"
              role="menuitem"
              onClick={handleDelete}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left text-coral hover:bg-coral/10 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        )}
      </div>
    </>
  );
};
