import React from 'react';
import type {
  ConflictResolutionChoice,
  RowConflict,
} from '../../types/models';
import { BottomSheetOrModal } from '../ui';

const TABLE_LABELS: Record<string, string> = {
  transactions: 'Transaction',
  accounts: 'Account',
  holdings: 'Holding',
  categories: 'Category',
  category_budgets: 'Category budget',
  account_snapshots: 'Account snapshot',
  holding_snapshots: 'Holding snapshot',
  holding_trades: 'Portfolio trade',
  monthly_snapshots: 'Monthly snapshot',
  financial_settings: 'Setting',
};

function formatConflictTitle(conflict: RowConflict): string {
  const tableLabel =
    TABLE_LABELS[conflict.table] ??
    conflict.table.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  const row = conflict.localRow ?? conflict.remoteRow ?? {};

  if (conflict.table === 'transactions') {
    const parts = [
      row.date ? String(row.date) : null,
      row.primary_category ? String(row.primary_category) : null,
    ].filter(Boolean);
    return parts.length > 0 ? `${tableLabel} · ${parts.join(' · ')}` : tableLabel;
  }
  if (conflict.table === 'accounts' || conflict.table === 'holdings') {
    const name = row.name || row.symbol;
    return name ? `${tableLabel} · ${String(name)}` : tableLabel;
  }
  if (conflict.table === 'categories') {
    const name = [row.primary_name, row.secondary_name]
      .filter(Boolean)
      .join(' · ');
    return name ? `${tableLabel} · ${name}` : tableLabel;
  }
  if (
    conflict.table === 'account_snapshots' ||
    conflict.table === 'holding_snapshots' ||
    conflict.table === 'monthly_snapshots'
  ) {
    return row.year_month
      ? `${tableLabel} · ${String(row.year_month)}`
      : tableLabel;
  }
  if (conflict.table === 'holding_trades') {
    const parts = [
      row.trade_date ? String(row.trade_date) : null,
      row.trade_type ? String(row.trade_type) : null,
    ].filter(Boolean);
    return parts.length > 0 ? `${tableLabel} · ${parts.join(' · ')}` : tableLabel;
  }
  if (conflict.table === 'financial_settings' && row.key) {
    return `${tableLabel} · ${String(row.key)}`;
  }
  return tableLabel;
}

const ConflictRowSummary: React.FC<{
  table: string;
  row: Record<string, unknown>;
  updatedAtMs: number;
  currency: string;
  privacyMask: boolean;
}> = ({ table, row, updatedAtMs, currency, privacyMask }) => {
  const modifiedLabel = updatedAtMs
    ? new Date(updatedAtMs).toLocaleString()
    : 'Unknown';
  const isDeleted =
    row.deleted_at_ms !== null && row.deleted_at_ms !== undefined;

  const maskMoney = (raw: unknown): string => {
    if (privacyMask) return `${currency}••••`;
    const num = Number(raw);
    return Number.isFinite(num) ? `${currency}${num.toFixed(2)}` : String(raw);
  };

  const lines: { label: string; value: string; tabular?: boolean }[] = [];
  if (table === 'transactions') {
    if (row.date) lines.push({ label: 'Date', value: String(row.date), tabular: true });
    if (row.amount !== undefined) {
      lines.push({ label: 'Amount', value: maskMoney(row.amount), tabular: true });
    }
    const cat = [row.primary_category, row.secondary_category]
      .filter(Boolean)
      .join(' · ');
    if (cat) lines.push({ label: 'Category', value: cat });
    if (row.notes) lines.push({ label: 'Notes', value: String(row.notes) });
  } else if (table === 'account_snapshots') {
    if (row.year_month) {
      lines.push({ label: 'Month', value: String(row.year_month), tabular: true });
    }
    if (row.balance !== undefined) {
      lines.push({ label: 'Balance', value: maskMoney(row.balance), tabular: true });
    }
  } else if (table === 'holding_snapshots') {
    if (row.year_month) {
      lines.push({ label: 'Month', value: String(row.year_month), tabular: true });
    }
    if (row.shares !== undefined) {
      lines.push({
        label: 'Shares',
        value: privacyMask ? '••••' : String(row.shares),
        tabular: true,
      });
    }
    if (row.unit_price !== undefined) {
      lines.push({ label: 'Price', value: maskMoney(row.unit_price), tabular: true });
    }
  } else if (table === 'holding_trades') {
    if (row.trade_date) {
      lines.push({ label: 'Date', value: String(row.trade_date), tabular: true });
    }
    if (row.trade_type) {
      lines.push({ label: 'Type', value: String(row.trade_type) });
    }
    if (row.shares_delta !== undefined) {
      lines.push({
        label: 'Shares',
        value: privacyMask ? '••••' : String(row.shares_delta),
        tabular: true,
      });
    }
    if (row.unit_price !== undefined) {
      lines.push({ label: 'Price', value: maskMoney(row.unit_price), tabular: true });
    }
  } else if (table === 'accounts' || table === 'holdings') {
    if (row.name) lines.push({ label: 'Name', value: String(row.name) });
    if (row.symbol) lines.push({ label: 'Symbol', value: String(row.symbol) });
    if (row.group_type) lines.push({ label: 'Group', value: String(row.group_type) });
    if (row.currency) lines.push({ label: 'Currency', value: String(row.currency) });
  } else if (table === 'category_budgets') {
    if (row.primary_category) {
      lines.push({ label: 'Category', value: String(row.primary_category) });
    }
    if (row.monthly_budget !== null && row.monthly_budget !== undefined) {
      lines.push({
        label: 'Monthly budget',
        value: maskMoney(row.monthly_budget),
        tabular: true,
      });
    }
  } else {
    for (const [k, v] of Object.entries(row)) {
      if (
        k === 'id' ||
        k === 'updated_at_ms' ||
        k === 'created_at_ms' ||
        k === 'deleted_at_ms'
      ) {
        continue;
      }
      if (v !== null && v !== undefined && String(v) !== '') {
        lines.push({ label: k, value: String(v) });
      }
    }
  }

  return (
    <div className="space-y-1 text-[11px]">
      {isDeleted && (
        <span className="inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold bg-coral/15 text-coral">
          Deleted
        </span>
      )}
      {lines.slice(0, 6).map((item) => (
        <div key={item.label} className="flex items-baseline justify-between gap-2">
          <span className="text-ink-muted-light dark:text-ink-muted-dark shrink-0">
            {item.label}
          </span>
          <span
            className={[
              'font-medium text-right break-words min-w-0',
              item.tabular ? 'tabular-nums' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {item.value}
          </span>
        </div>
      ))}
      <div className="pt-1 border-t border-black/[0.05] dark:border-white/[0.06] flex items-baseline justify-between gap-2 text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
        <span>Modified</span>
        <span className="tabular-nums text-right">{modifiedLabel}</span>
      </div>
    </div>
  );
};

export interface SyncConflictModalProps {
  open: boolean;
  conflicts: readonly RowConflict[];
  choices: Record<string, ConflictResolutionChoice>;
  currency: string;
  privacyMask: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onChangeChoice: (key: string, choice: ConflictResolutionChoice) => void;
  onSelectAll: (choice: 'local' | 'remote') => void;
  onApplyResolutions: () => Promise<void> | void;
  onForcePullDrive: () => Promise<void> | void;
  onForcePushLocal: () => Promise<void> | void;
}

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({
  open,
  conflicts,
  choices,
  currency,
  privacyMask,
  busy,
  error,
  onClose,
  onChangeChoice,
  onSelectAll,
  onApplyResolutions,
  onForcePullDrive,
  onForcePushLocal,
}) => {
  return (
    <BottomSheetOrModal
      open={open && conflicts.length > 0}
      onClose={onClose}
      title={`Resolve Sync Conflicts (${conflicts.length})`}
    >
      <div className="space-y-4">
        <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
          The following records were edited on both this device and Google Drive
          since your last sync. Choose which version to keep (an automatic local
          backup was saved before merging).
        </p>

        {conflicts.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 text-xs">
            <span className="text-ink-muted-light dark:text-ink-muted-dark font-medium">
              Quick select all
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="conflict-select-all-local"
                disabled={busy}
                onClick={() => onSelectAll('local')}
                className="rounded-full px-3 py-1 text-[11px] font-semibold bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] hover:border-sage-mint/50 cursor-pointer disabled:opacity-50"
              >
                All This Device
              </button>
              <button
                type="button"
                data-testid="conflict-select-all-remote"
                disabled={busy}
                onClick={() => onSelectAll('remote')}
                className="rounded-full px-3 py-1 text-[11px] font-semibold bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] hover:border-sage-mint/50 cursor-pointer disabled:opacity-50"
              >
                All Google Drive
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="text-xs text-coral" role="alert">
            {error}
          </p>
        )}

        <div className="max-h-80 overflow-y-auto space-y-3 pr-1">
          {conflicts.map((conflict) => {
            const choiceKey = `${conflict.table}::${conflict.rowId}`;
            const choice = choices[choiceKey] ?? 'local';
            return (
              <div
                key={choiceKey}
                className="rounded-xl p-3 bg-surface-muted-light dark:bg-surface-muted-dark space-y-2 text-xs"
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>{formatConflictTitle(conflict)}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded-lg p-2.5 bg-surface-light dark:bg-surface-dark border border-black/5 dark:border-white/5">
                    <div className="font-semibold mb-1.5">This Device</div>
                    <ConflictRowSummary
                      table={conflict.table}
                      row={conflict.localRow}
                      updatedAtMs={conflict.localUpdatedAtMs}
                      currency={currency}
                      privacyMask={privacyMask}
                    />
                  </div>
                  <div className="rounded-lg p-2.5 bg-surface-light dark:bg-surface-dark border border-black/5 dark:border-white/5">
                    <div className="font-semibold mb-1.5">Google Drive</div>
                    <ConflictRowSummary
                      table={conflict.table}
                      row={conflict.remoteRow}
                      updatedAtMs={conflict.remoteUpdatedAtMs}
                      currency={currency}
                      privacyMask={privacyMask}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {(
                    [
                      'local',
                      'remote',
                      ...(conflict.table === 'transactions' ? ['both'] : []),
                    ] as ConflictResolutionChoice[]
                  ).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => onChangeChoice(choiceKey, opt)}
                      className={[
                        'rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer',
                        choice === opt
                          ? 'bg-sage-mint text-white'
                          : 'bg-surface-light dark:bg-surface-dark',
                      ].join(' ')}
                    >
                      {opt === 'local'
                        ? 'Keep This Device'
                        : opt === 'remote'
                          ? 'Keep Google Drive'
                          : 'Keep Both'}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onForcePullDrive()}
              className="rounded-full px-3 py-1.5 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
            >
              Use Drive DB
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onForcePushLocal()}
              className="rounded-full px-3 py-1.5 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-85 disabled:opacity-50 cursor-pointer"
            >
              Use This Device DB
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded-full px-4 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark cursor-pointer"
            >
              Later
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onApplyResolutions()}
              className="rounded-full px-5 py-2 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Applying…' : 'Apply Resolutions'}
            </button>
          </div>
        </div>
      </div>
    </BottomSheetOrModal>
  );
};
