import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  Holding,
  HoldingTrade,
  HoldingTradeType,
} from '../../types/models';
import type { HoldingPositionSummary } from '../../domain/portfolio';
import { BottomSheetOrModal } from '../ui/BottomSheetOrModal';
import { DatePickerField } from '../ui/DatePickerField';
import { SegmentedControl } from '../ui/SegmentedControl';
import { TabularAmount } from '../ui/TabularAmount';

export interface LogTradePayload {
  id?: string;
  holding_id: string;
  date: string;
  type: HoldingTradeType;
  shares: number;
  unit_price: number;
  fees: number;
  notes: string;
}

export interface LogTradeModalProps {
  open: boolean;
  onClose: () => void;
  holdings: readonly Holding[];
  positions?: readonly HoldingPositionSummary[];
  initialHoldingId?: string;
  editingTrade?: HoldingTrade | null;
  currency?: string;
  onSave: (payload: LogTradePayload) => Promise<void> | void;
}

function getTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShares(n: number): string {
  return Number(n.toFixed(4)).toString();
}

export const LogTradeModal: React.FC<LogTradeModalProps> = ({
  open,
  onClose,
  holdings,
  positions = [],
  initialHoldingId,
  editingTrade,
  currency = '€',
  onSave,
}) => {
  const uid = useId();
  const activeHoldings = useMemo(
    () => holdings.filter((h) => h.deleted_at_ms === null && h.is_archived === 0),
    [holdings],
  );
  const selectableHoldings = useMemo(() => {
    if (!editingTrade) return activeHoldings;
    if (activeHoldings.some((h) => h.id === editingTrade.holding_id)) {
      return activeHoldings;
    }
    const archivedMatch = holdings.find((h) => h.id === editingTrade.holding_id);
    return archivedMatch ? [archivedMatch, ...activeHoldings] : activeHoldings;
  }, [activeHoldings, editingTrade, holdings]);

  const [type, setType] = useState<HoldingTradeType>('buy');
  const [holdingId, setHoldingId] = useState('');
  const [date, setDate] = useState(getTodayIso());
  const [sharesStr, setSharesStr] = useState('');
  const [unitPriceStr, setUnitPriceStr] = useState('');
  const [feesStr, setFeesStr] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const positionByHoldingId = useMemo(() => {
    const map = new Map<string, HoldingPositionSummary>();
    for (const p of positions) {
      map.set(p.holding.id, p);
    }
    return map;
  }, [positions]);

  const wasOpenRef = useRef(false);
  const prevInitKeyRef = useRef<string | null>(null);
  const initKey = open ? `${editingTrade?.id ?? 'new'}::${initialHoldingId ?? ''}` : null;

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      prevInitKeyRef.current = null;
      return;
    }
    if (wasOpenRef.current && prevInitKeyRef.current === initKey) {
      return;
    }
    wasOpenRef.current = true;
    prevInitKeyRef.current = initKey;

    setError(null);
    if (editingTrade) {
      setType(editingTrade.type);
      setHoldingId(editingTrade.holding_id);
      setDate(editingTrade.date);
      setSharesStr(String(editingTrade.shares));
      setUnitPriceStr(String(editingTrade.unit_price));
      setFeesStr(String(editingTrade.fees));
      setNotes(editingTrade.notes);
    } else {
      const defaultId =
        initialHoldingId &&
        activeHoldings.some((h) => h.id === initialHoldingId)
          ? initialHoldingId
          : activeHoldings[0]?.id ?? '';
      setType('buy');
      setHoldingId(defaultId);
      setDate(getTodayIso());
      setSharesStr('');
      const pos = positionByHoldingId.get(defaultId);
      setUnitPriceStr(pos && pos.unitPrice > 0 ? String(pos.unitPrice) : '');
      setFeesStr('0');
      setNotes('');
    }
  }, [open, initKey, editingTrade, initialHoldingId, activeHoldings, positionByHoldingId]);

  const handleHoldingChange = (nextId: string) => {
    setHoldingId(nextId);
    if (!editingTrade) {
      const pos = positionByHoldingId.get(nextId);
      if (pos && pos.unitPrice > 0) {
        setUnitPriceStr(String(pos.unitPrice));
      }
    }
  };

  const sharesNum = Number(sharesStr);
  const unitPriceTrimmed = unitPriceStr.trim();
  const unitPriceNum =
    type === 'split' && unitPriceTrimmed === ''
      ? 0
      : unitPriceTrimmed === ''
        ? Number.NaN
        : Number(unitPriceTrimmed);
  const feesNum = feesStr.trim() === '' ? 0 : Number(feesStr);

  const isValid =
    holdingId.length > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(sharesNum) &&
    sharesNum > 0 &&
    Number.isFinite(unitPriceNum) &&
    unitPriceNum >= 0 &&
    Number.isFinite(feesNum) &&
    feesNum >= 0;

  const grossTotal =
    type === 'split'
      ? 0
      : Number.isFinite(sharesNum) &&
          sharesNum > 0 &&
          Number.isFinite(unitPriceNum) &&
          unitPriceNum >= 0
        ? sharesNum * unitPriceNum
        : 0;
  const safeFees = Number.isFinite(feesNum) && feesNum >= 0 ? feesNum : 0;
  const tradeTotal =
    type === 'buy'
      ? grossTotal + safeFees
      : type === 'sell'
        ? Math.max(0, grossTotal - safeFees)
        : safeFees;

  const currentShares = positionByHoldingId.get(holdingId)?.shares ?? 0;
  const oldDelta =
    editingTrade && editingTrade.holding_id === holdingId
      ? editingTrade.type === 'sell'
        ? -editingTrade.shares
        : editingTrade.shares
      : 0;
  const baseShares = currentShares - oldDelta;
  const deltaShares = Number.isFinite(sharesNum) && sharesNum > 0 ? sharesNum : 0;
  const newShareBalance =
    type === 'sell'
      ? Math.max(0, baseShares - deltaShares)
      : Math.max(0, baseShares + deltaShares);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: editingTrade?.id,
        holding_id: holdingId,
        date,
        type,
        shares: sharesNum,
        unit_price: unitPriceNum,
        fees: safeFees,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save trade.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title={editingTrade ? 'Edit trade' : 'Log trade'}
      subtitle="Trades update your holding shares and monthly snapshot automatically."
      maxWidthClass="sm:max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
            Trade type
          </span>
          <SegmentedControl<HoldingTradeType>
            ariaLabel="Trade type"
            value={type}
            onChange={(nextType) => {
              setType(nextType);
              if (nextType === 'split' && unitPriceStr.trim() === '') {
                setUnitPriceStr('0');
              }
            }}
            size="sm"
            options={[
              { value: 'buy', label: 'Buy' },
              { value: 'sell', label: 'Sell' },
              { value: 'split', label: 'Split' },
            ]}
          />
        </div>

        <div>
          <label
            htmlFor={`${uid}-holding`}
            className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
          >
            Holding
          </label>
          <select
            id={`${uid}-holding`}
            value={holdingId}
            onChange={(e) => handleHoldingChange(e.target.value)}
            disabled={Boolean(editingTrade)}
            className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/[0.04] px-3 py-2 text-sm text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-[#2D7A59]/40 disabled:opacity-60"
          >
            {selectableHoldings.length === 0 ? (
              <option value="">No active holdings</option>
            ) : (
              selectableHoldings.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.symbol} — {h.name}{h.is_archived === 1 ? ' (Archived)' : ''}
                </option>
              ))
            )}
          </select>
        </div>

        <DatePickerField
          id={`${uid}-date`}
          testId="trade-date-input"
          label="Date"
          value={date}
          onChange={setDate}
          showQuickPills={true}
        />

        <div>
          <label
            htmlFor={`${uid}-shares`}
            className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
          >
            {type === 'split' ? 'Bonus shares (+)' : 'Shares'}
          </label>
          <input
            id={`${uid}-shares`}
            type="number"
            step="any"
            min="0.0001"
            placeholder="0.00"
            value={sharesStr}
            onChange={(e) => setSharesStr(e.target.value)}
            required
            className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/[0.04] px-3 py-2 text-sm tabular-nums text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-[#2D7A59]/40"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${uid}-price`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Price per share ({currency})
            </label>
            <input
              id={`${uid}-price`}
              type="number"
              step="any"
              min="0"
              placeholder="0.00"
              value={unitPriceStr}
              onChange={(e) => setUnitPriceStr(e.target.value)}
              required={type !== 'split'}
              className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/[0.04] px-3 py-2 text-sm tabular-nums text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-[#2D7A59]/40"
            />
          </div>

          <div>
            <label
              htmlFor={`${uid}-fees`}
              className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
            >
              Fee ({currency})
            </label>
            <input
              id={`${uid}-fees`}
              type="number"
              step="any"
              min="0"
              placeholder="0"
              value={feesStr}
              onChange={(e) => setFeesStr(e.target.value)}
              className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/[0.04] px-3 py-2 text-sm tabular-nums text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-[#2D7A59]/40"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor={`${uid}-notes`}
            className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark mb-1"
          >
            Notes (optional)
          </label>
          <input
            id={`${uid}-notes`}
            type="text"
            placeholder="e.g. Monthly DCA"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-white/[0.04] px-3 py-2 text-sm text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-[#2D7A59]/40"
          />
        </div>

        {/* Live Preview */}
        <div className="rounded-2xl bg-[#FAF8F5] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Trade Total
            </span>
            <TabularAmount
              amount={tradeTotal}
              currency={currency}
              className="text-sm font-semibold text-[#111312] dark:text-[#FAF8F5]"
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              New Share Balance
            </span>
            <span className="tabular-nums font-semibold text-[#2D7A59] dark:text-[#48A87E]">
              {formatShares(newShareBalance)} shares
            </span>
          </div>
        </div>

        {error && (
          <p className="text-xs text-[#C84B31] dark:text-[#E56B52]">{error}</p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!isValid || saving}
            className="rounded-xl bg-[#2D7A59] hover:bg-[#25664A] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
          >
            {saving ? 'Saving…' : editingTrade ? 'Save changes' : 'Log trade'}
          </button>
        </div>
      </form>
    </BottomSheetOrModal>
  );
};
