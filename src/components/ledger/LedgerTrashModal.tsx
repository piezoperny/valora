import React, { useState } from 'react';
import { Undo2 } from 'lucide-react';
import type { Transaction } from '../../types/models';
import { BottomSheetOrModal, TabularAmount } from '../ui';

export interface LedgerTrashModalProps {
  open: boolean;
  onClose: () => void;
  trashedTxs: readonly Transaction[];
  currency: string;
  privacyMask: boolean;
  onRestoreTransaction?: (id: string) => Promise<void> | void;
  onHardDeleteTransaction?: (id: string) => Promise<void> | void;
}

export const LedgerTrashModal: React.FC<LedgerTrashModalProps> = ({
  open,
  onClose,
  trashedTxs,
  currency,
  privacyMask,
  onRestoreTransaction,
  onHardDeleteTransaction,
}) => {
  const [trashBusyId, setTrashBusyId] = useState<string | null>(null);
  const [trashError, setTrashError] = useState<string | null>(null);
  const [confirmHardDeleteId, setConfirmHardDeleteId] = useState<string | null>(
    null,
  );

  const handleClose = () => {
    setConfirmHardDeleteId(null);
    setTrashError(null);
    onClose();
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={handleClose}
      title={`Trash (${trashedTxs.length})`}
      subtitle="Restore deleted transactions or purge them permanently."
      maxWidthClass="max-w-xl"
    >
      {trashError && (
        <p className="mb-2 text-xs text-coral font-medium">{trashError}</p>
      )}
      {trashedTxs.length === 0 ? (
        <div className="py-10 text-center text-xs text-ink-muted-light dark:text-ink-muted-dark">
          Trash is empty.
        </div>
      ) : (
        <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08] max-h-[60vh] overflow-y-auto">
          {trashedTxs.map((tx) => {
            const isRowBusy = trashBusyId === tx.id;
            return (
              <div
                key={tx.id}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">
                    {tx.primary_category}
                    {tx.secondary_category ? ` · ${tx.secondary_category}` : ''}
                  </p>
                  <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark truncate tabular-nums">
                    {tx.date}
                    {tx.notes ? ` · ${tx.notes}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {privacyMask ? (
                    <span className="text-xs font-semibold tabular-nums">
                      {currency}••••
                    </span>
                  ) : (
                    <TabularAmount
                      amount={tx.amount}
                      currency={currency}
                      showSign
                      colorize
                      className="text-xs font-semibold"
                    />
                  )}

                  {onRestoreTransaction && (
                    <button
                      type="button"
                      disabled={isRowBusy}
                      onClick={async () => {
                        setTrashBusyId(tx.id);
                        setTrashError(null);
                        try {
                          await onRestoreTransaction(tx.id);
                        } catch (err) {
                          setTrashError(
                            err instanceof Error
                              ? err.message
                              : 'Failed to restore transaction.',
                          );
                        } finally {
                          setTrashBusyId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium bg-sage-mint/15 text-sage-mint hover:bg-sage-mint/25 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>{isRowBusy ? 'Restoring…' : 'Restore'}</span>
                    </button>
                  )}

                  {onHardDeleteTransaction &&
                    (confirmHardDeleteId === tx.id ? (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={async () => {
                          setTrashBusyId(tx.id);
                          setTrashError(null);
                          try {
                            await onHardDeleteTransaction(tx.id);
                            setConfirmHardDeleteId(null);
                          } catch (err) {
                            setTrashError(
                              err instanceof Error
                                ? err.message
                                : 'Failed to permanently delete transaction.',
                            );
                          } finally {
                            setTrashBusyId(null);
                          }
                        }}
                        className="rounded-full px-2.5 py-1 text-xs font-semibold bg-coral text-white cursor-pointer disabled:opacity-50"
                      >
                        {isRowBusy ? 'Deleting…' : 'Confirm Purge'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => setConfirmHardDeleteId(tx.id)}
                        className="rounded-full px-2.5 py-1 text-xs font-medium text-coral hover:bg-coral/10 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Delete Permanently
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </BottomSheetOrModal>
  );
};
