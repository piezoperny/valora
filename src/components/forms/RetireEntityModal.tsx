import React, { useEffect, useState } from 'react';
import { Archive, RotateCcw } from 'lucide-react';
import { parseLifecycleMeta } from '../../domain/wealth';
import type { Account, Holding } from '../../types/models';
import { BottomSheetOrModal } from '../ui';

function applyLifecycleMeta(
  metadataJson: string,
  patch: { activeFromYm?: string | null; retiredAfterYm?: string | null },
): string {
  let obj: Record<string, unknown> = {};
  if (metadataJson && metadataJson.trim()) {
    try {
      const parsed = JSON.parse(metadataJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      obj = {};
    }
  }
  if (patch.activeFromYm !== undefined) {
    const val = patch.activeFromYm?.trim();
    if (!val) delete obj.activeFromYm;
    else obj.activeFromYm = val;
  }
  if (patch.retiredAfterYm !== undefined) {
    const val = patch.retiredAfterYm?.trim();
    if (!val) delete obj.retiredAfterYm;
    else obj.retiredAfterYm = val;
  }
  return JSON.stringify(obj);
}

export type RetireEntityTarget =
  | { kind: 'account'; account: Account }
  | { kind: 'holding'; holding: Holding };

export interface RetireEntityModalProps {
  open: boolean;
  entity: RetireEntityTarget | null;
  lastSnapshotYm?: string | null;
  onClose: () => void;
  onSave: (nextMetadataJson: string) => Promise<void> | void;
}

const YM_RE = /^\d{4}-\d{2}$/;

function getCurrentLocalYm(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export const RetireEntityModal: React.FC<RetireEntityModalProps> = ({
  open,
  entity,
  lastSnapshotYm = null,
  onClose,
  onSave,
}) => {
  const [activeFromYm, setActiveFromYm] = useState('');
  const [retiredAfterYm, setRetiredAfterYm] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currentYm = getCurrentLocalYm();
  const currentYear = new Date().getFullYear();
  const endOfPrevYearYm = `${currentYear - 1}-12`;

  useEffect(() => {
    if (!open || !entity) return;
    const rawMeta =
      entity.kind === 'account'
        ? entity.account.metadata_json
        : entity.holding.metadata_json;
    const parsed = parseLifecycleMeta(rawMeta);
    setActiveFromYm(parsed.activeFromYm ?? '');
    setRetiredAfterYm(parsed.retiredAfterYm ?? '');
    setErrorMsg(null);
  }, [open, entity]);

  if (!entity) return null;

  const entityName =
    entity.kind === 'account' ? entity.account.name : entity.holding.symbol;
  const entitySubtitle =
    entity.kind === 'account'
      ? 'Account lifecycle'
      : `${entity.holding.name || entity.holding.symbol} · Holding lifecycle`;
  const rawMeta =
    entity.kind === 'account'
      ? entity.account.metadata_json
      : entity.holding.metadata_json;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedFrom = activeFromYm.trim();
    const trimmedRetired = retiredAfterYm.trim();

    if (trimmedFrom && !YM_RE.test(trimmedFrom)) {
      setErrorMsg('Opened month must be in YYYY-MM format.');
      return;
    }
    if (trimmedRetired && !YM_RE.test(trimmedRetired)) {
      setErrorMsg('Retire after month must be in YYYY-MM format.');
      return;
    }
    if (trimmedFrom && trimmedRetired && trimmedFrom > trimmedRetired) {
      setErrorMsg('Opened month cannot be after retire month.');
      return;
    }

    const nextMeta = applyLifecycleMeta(rawMeta, {
      activeFromYm: trimmedFrom || null,
      retiredAfterYm: trimmedRetired || null,
    });

    try {
      setSaving(true);
      await onSave(nextMeta);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to update lifecycle.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleClearRetirement = async () => {
    setErrorMsg(null);
    const nextMeta = applyLifecycleMeta(rawMeta, {
      activeFromYm: activeFromYm.trim() || null,
      retiredAfterYm: null,
    });
    try {
      setSaving(true);
      await onSave(nextMeta);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to reopen entity.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title={`Lifecycle · ${entityName}`}
      subtitle={entitySubtitle}
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="retire-opened-month"
            className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
          >
            Opened month (YYYY-MM, optional)
          </label>
          <input
            id="retire-opened-month"
            type="month"
            value={activeFromYm}
            onChange={(e) => setActiveFromYm(e.target.value)}
            className="w-full rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-surface-light dark:bg-surface-dark px-3 py-2 text-sm tabular-nums text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-pine/40"
          />
          <p className="mt-1 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Hides this {entity.kind} in years before opening.
          </p>
        </div>

        <div>
          <label
            htmlFor="retire-after-month"
            className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
          >
            Retire after month (YYYY-MM, optional)
          </label>
          <input
            id="retire-after-month"
            type="month"
            value={retiredAfterYm}
            onChange={(e) => setRetiredAfterYm(e.target.value)}
            className="w-full rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-surface-light dark:bg-surface-dark px-3 py-2 text-sm tabular-nums text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-pine/40"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {lastSnapshotYm && (
              <button
                type="button"
                onClick={() => setRetiredAfterYm(lastSnapshotYm)}
                className="rounded-full border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-ink-light dark:text-ink-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              >
                End of last snapshot month ({lastSnapshotYm})
              </button>
            )}
            <button
              type="button"
              onClick={() => setRetiredAfterYm(currentYm)}
              className="rounded-full border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-ink-light dark:text-ink-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              This month ({currentYm})
            </button>
            <button
              type="button"
              onClick={() => setRetiredAfterYm(endOfPrevYearYm)}
              className="rounded-full border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-ink-light dark:text-ink-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              End of {currentYear - 1} ({endOfPrevYearYm})
            </button>
          </div>
        </div>

        <div className="pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={handleClearRetirement}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-2xl border border-pine/30 bg-pine/10 px-3 py-2 text-xs font-medium text-pine-text hover:bg-pine/15 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Active (Reopen / Clear retirement)
          </button>
        </div>

        {errorMsg && (
          <p className="text-xs text-coral font-medium">{errorMsg}</p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-2xl px-4 py-2 text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-pine px-4 py-2 text-xs font-semibold text-white hover:bg-pine/90 transition-colors disabled:opacity-50"
          >
            <Archive className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save lifecycle'}
          </button>
        </div>
      </form>
    </BottomSheetOrModal>
  );
};
