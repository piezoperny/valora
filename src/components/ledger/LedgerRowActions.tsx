import React from 'react';
import { BookmarkPlus, Check, Copy, Pencil, Trash2 } from 'lucide-react';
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

  return (
    <>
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
          Promise.resolve(onDeleteTransaction(tx.id)).catch((err) => {
            console.error('Failed to delete transaction:', err);
          });
        }}
        className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-coral hover:bg-coral/10 transition-colors cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </>
  );
};
