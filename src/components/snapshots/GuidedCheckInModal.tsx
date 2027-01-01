import React, { useMemo, useRef } from 'react';
import { Check, EyeOff } from 'lucide-react';
import { evaluateAmountExpression } from '../../domain/amountExpression';
import { formatYearMonthLabel } from '../../domain/analytics';
import {
  computeCheckInLiveTotals,
  type AccountCheckInItem,
  type CheckInRowStatus,
  type HoldingCheckInItem,
  type MonthlyCheckInChecklist,
} from '../../domain/monthlyCheckIn';
import { LIABILITY_GROUP_TYPES } from '../../types/models';
import { BottomSheetOrModal, PillBadge, TabularAmount } from '../ui';

export interface GuidedCheckInModalProps {
  open: boolean;
  onClose: () => void;
  yearMonth: string;
  onChangeYearMonth: (nextYm: string) => void;
  checklist: MonthlyCheckInChecklist;
  accountDrafts: Record<string, string>;
  holdingDrafts: Record<string, { shares: string; unitPrice: string }>;
  onChangeAccountDraft: (accountId: string, nextVal: string) => void;
  onChangeHoldingDraft: (
    holdingId: string,
    patch: Partial<{ shares: string; unitPrice: string }>,
  ) => void;
  onCopyPreviousMonth: () => void;
  onSave: () => Promise<void> | void;
  saving: boolean;
  saved: boolean;
  errorMsg: string | null;
  currency: string;
  privacyMask?: boolean;
  onDisablePrivacyMask?: () => void;
}

const LIQUID_GROUPS = new Set(['cash_liquidity', 'savings', 'cash_on_hand']);

function shortMonthName(ym: string | null): string {
  if (!ym) return 'prior';
  const label = formatYearMonthLabel(ym);
  return label.split(' ')[0] ?? ym;
}

function renderStatusBadge(status: CheckInRowStatus, sourceYm: string | null) {
  if (status === 'recorded') {
    return (
      <PillBadge variant="mint" className="text-[10px] py-0 px-2">
        Updated
      </PillBadge>
    );
  }
  if (status === 'carried') {
    return (
      <PillBadge variant="amber" className="text-[10px] py-0 px-2">
        Carried from {shortMonthName(sourceYm)}
      </PillBadge>
    );
  }
  return (
    <PillBadge variant="coral" className="text-[10px] py-0 px-2">
      Missing
    </PillBadge>
  );
}

function maybeCommitExpression(raw: string): string {
  const expr = evaluateAmountExpression(raw);
  if (expr.isExpression && expr.value !== null && Number.isFinite(expr.value)) {
    return expr.value.toFixed(2).replace(/\.00$/, '');
  }
  return raw;
}

export const GuidedCheckInModal: React.FC<GuidedCheckInModalProps> = ({
  open,
  onClose,
  yearMonth,
  onChangeYearMonth,
  checklist,
  accountDrafts,
  holdingDrafts,
  onChangeAccountDraft,
  onChangeHoldingDraft,
  onCopyPreviousMonth,
  onSave,
  saving,
  saved,
  errorMsg,
  currency,
  privacyMask = false,
  onDisablePrivacyMask,
}) => {
  const fieldsContainerRef = useRef<HTMLDivElement | null>(null);

  const liveTotals = useMemo(
    () =>
      computeCheckInLiveTotals({
        checklist,
        accountDrafts,
        holdingDrafts,
      }),
    [checklist, accountDrafts, holdingDrafts],
  );

  const holdingsByPortfolio = useMemo(() => {
    const groups = new Map<string, HoldingCheckInItem[]>();
    for (const item of checklist.holdings) {
      const g = item.holding.portfolio_group || 'Core Portfolio';
      const list = groups.get(g);
      if (list) list.push(item);
      else groups.set(g, [item]);
    }
    return Array.from(groups.entries());
  }, [checklist.holdings]);

  const cashSavingsAccounts = useMemo(
    () =>
      checklist.accounts.filter((item) =>
        LIQUID_GROUPS.has(item.account.group_type),
      ),
    [checklist.accounts],
  );

  const assetAccounts = useMemo(
    () =>
      checklist.accounts.filter(
        (item) =>
          !LIQUID_GROUPS.has(item.account.group_type) &&
          item.account.is_liability !== 1 &&
          !LIABILITY_GROUP_TYPES.has(item.account.group_type),
      ),
    [checklist.accounts],
  );

  const liabilityAccounts = useMemo(
    () =>
      checklist.accounts.filter(
        (item) =>
          item.account.is_liability === 1 ||
          LIABILITY_GROUP_TYPES.has(item.account.group_type),
      ),
    [checklist.accounts],
  );

  const advanceToNextInput = (currentEl: HTMLInputElement) => {
    const container = fieldsContainerRef.current;
    if (!container) return;
    const inputs = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        'input[data-checkin-field="true"]:not(:disabled)',
      ),
    );
    const idx = inputs.indexOf(currentEl);
    if (idx !== -1 && idx + 1 < inputs.length) {
      const next = inputs[idx + 1];
      next.focus();
      next.select();
    }
  };

  const renderAccountRow = (item: AccountCheckInItem, isLiability = false) => {
    const raw = accountDrafts[item.account.id] ?? '';
    const expr = evaluateAmountExpression(raw);

    return (
      <div
        key={item.account.id}
        data-testid={`checkin-acc-row-${item.account.id}`}
        className="flex items-center justify-between gap-3 py-1"
      >
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <span
            className={[
              'text-xs font-medium truncate',
              isLiability ? 'text-coral' : 'text-ink-light dark:text-ink-dark',
            ].join(' ')}
          >
            {item.account.name}
          </span>
          {renderStatusBadge(item.status, item.sourceYearMonth)}
        </div>
        <div className="shrink-0 flex flex-col items-end">
          <input
            type="text"
            inputMode="decimal"
            data-checkin-field="true"
            data-testid={`checkin-acc-input-${item.account.id}`}
            aria-label={`${item.account.name} balance`}
            placeholder="0"
            value={raw}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => onChangeAccountDraft(item.account.id, e.target.value)}
            onBlur={() =>
              onChangeAccountDraft(item.account.id, maybeCommitExpression(raw))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onChangeAccountDraft(item.account.id, maybeCommitExpression(raw));
                advanceToNextInput(e.currentTarget);
              }
            }}
            className="w-36 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
          />
          {expr.isExpression && expr.value !== null && (
            <span className="text-[10px] font-medium text-pine-text tabular-nums mt-0.5">
              = {currency}
              {expr.value.toFixed(2)}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <BottomSheetOrModal
      open={open}
      onClose={onClose}
      title={`Monthly Check-In · ${formatYearMonthLabel(yearMonth)}`}
      subtitle={`${checklist.recordedCount} of ${checklist.totalCount} updated · press Enter to jump to the next field`}
      maxWidthClass="sm:max-w-lg"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <input
            type="month"
            value={yearMonth}
            aria-label="Check-in month"
            onChange={(e) => {
              if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                onChangeYearMonth(e.target.value);
              }
            }}
            className="rounded-2xl px-3 py-2 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08]"
          />
          <button
            type="button"
            disabled={privacyMask}
            onClick={onCopyPreviousMonth}
            className="rounded-full px-3.5 py-2 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:opacity-80 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Copy previous month
          </button>
        </div>

        {/* Live Net Worth & Breakdown Summary Bar */}
        <div
          data-testid="guided-checkin-live-summary"
          className="rounded-2xl bg-sage-mint/[0.09] border border-sage-mint/20 p-3.5 space-y-2.5"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
              Live Net Worth preview
            </span>
            <div className="flex items-center gap-2">
              <TabularAmount
                amount={liveTotals.netWorth}
                currency={currency}
                privacyMask={privacyMask}
                className="text-lg font-bold"
              />
              {liveTotals.momDelta !== null && (
                <PillBadge
                  size="sm"
                  variant={
                    liveTotals.momDelta > 0
                      ? 'mint'
                      : liveTotals.momDelta < 0
                        ? 'coral'
                        : 'neutral'
                  }
                >
                  <TabularAmount
                    amount={liveTotals.momDelta}
                    currency={currency}
                    privacyMask={privacyMask}
                    showSign
                    className="text-[11px] font-semibold"
                  />{' '}
                  vs prev
                </PillBadge>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            <span className="inline-flex items-center gap-1">
              <span>Cash</span>
              <TabularAmount
                amount={liveTotals.liquidCash}
                currency={currency}
                privacyMask={privacyMask}
                className="font-semibold text-ink-light dark:text-ink-dark"
              />
            </span>
            <span className="inline-flex items-center gap-1">
              <span>Investments</span>
              <TabularAmount
                amount={liveTotals.investments}
                currency={currency}
                privacyMask={privacyMask}
                className="font-semibold text-ink-light dark:text-ink-dark"
              />
            </span>
            {liveTotals.otherAssets > 0 && (
              <span className="inline-flex items-center gap-1">
                <span>Assets</span>
                <TabularAmount
                  amount={liveTotals.otherAssets}
                  currency={currency}
                  privacyMask={privacyMask}
                  className="font-semibold text-ink-light dark:text-ink-dark"
                />
              </span>
            )}
            {liveTotals.liabilities > 0 && (
              <span className="inline-flex items-center gap-1">
                <span>Liabilities</span>
                <TabularAmount
                  amount={-liveTotals.liabilities}
                  currency={currency}
                  privacyMask={privacyMask}
                  className="font-semibold text-coral"
                />
              </span>
            )}
          </div>
        </div>

        {privacyMask ? (
          <div
            data-testid="guided-checkin-privacy-lock"
            className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 border border-black/[0.06] dark:border-white/[0.08] p-4 text-center space-y-2.5"
          >
            <EyeOff className="w-5 h-5 text-coral mx-auto" />
            <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
              Privacy mode is active — balances and holdings are hidden until you reveal them.
            </p>
            {onDisablePrivacyMask && (
              <button
                type="button"
                onClick={onDisablePrivacyMask}
                className="rounded-full px-4 py-1.5 text-xs font-semibold bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer"
              >
                Reveal to edit
              </button>
            )}
          </div>
        ) : (
          <div ref={fieldsContainerRef} className="space-y-4">
            {holdingsByPortfolio.map(([groupName, groupItems]) => (
              <div key={groupName} className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                  <span>{groupName}</span>
                  <span className="text-[11px] font-normal">Shares · Unit price</span>
                </div>
                {groupItems.map((item) => {
                  const h = item.holding;
                  const draft = holdingDrafts[h.id] ?? {
                    shares: String(item.effectiveShares),
                    unitPrice:
                      item.draftUnitPrice !== null ? String(item.draftUnitPrice) : '',
                  };
                  const priceExpr = evaluateAmountExpression(draft.unitPrice);

                  return (
                    <div
                      key={h.id}
                      data-testid={`checkin-etf-row-${h.id}`}
                      className="grid grid-cols-12 gap-2 items-center"
                    >
                      <div className="col-span-5 min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold truncate">
                            {h.symbol}
                          </span>
                          {renderStatusBadge(item.status, item.sourceYearMonth)}
                        </div>
                        {item.isTradeTracked && (
                          <span className="block text-[10px] text-ink-muted-light dark:text-ink-muted-dark truncate">
                            Auto from Portfolio trades
                          </span>
                        )}
                      </div>

                      <input
                        type="text"
                        inputMode="decimal"
                        data-checkin-field="true"
                        placeholder="Shares"
                        aria-label={`${h.symbol} shares`}
                        disabled={item.isTradeTracked}
                        title={
                          item.isTradeTracked ? 'Auto from Portfolio trades' : 'Shares'
                        }
                        value={draft.shares}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => {
                          if (item.isTradeTracked) return;
                          onChangeHoldingDraft(h.id, { shares: e.target.value });
                        }}
                        onBlur={() => {
                          if (item.isTradeTracked) return;
                          onChangeHoldingDraft(h.id, {
                            shares: maybeCommitExpression(draft.shares),
                          });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (!item.isTradeTracked) {
                              onChangeHoldingDraft(h.id, {
                                shares: maybeCommitExpression(draft.shares),
                              });
                            }
                            advanceToNextInput(e.currentTarget);
                          }
                        }}
                        className={[
                          'col-span-3 rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40',
                          item.isTradeTracked ? 'opacity-70 cursor-not-allowed' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      />

                      <div className="col-span-4 flex flex-col items-end">
                        <input
                          type="text"
                          inputMode="decimal"
                          data-checkin-field="true"
                          data-testid={`checkin-etf-price-${h.id}`}
                          placeholder="Unit price"
                          aria-label={`${h.symbol} unit price`}
                          value={draft.unitPrice}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            onChangeHoldingDraft(h.id, { unitPrice: e.target.value })
                          }
                          onBlur={() =>
                            onChangeHoldingDraft(h.id, {
                              unitPrice: maybeCommitExpression(draft.unitPrice),
                            })
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              onChangeHoldingDraft(h.id, {
                                unitPrice: maybeCommitExpression(draft.unitPrice),
                              });
                              advanceToNextInput(e.currentTarget);
                            }
                          }}
                          className="w-full rounded-xl px-2.5 py-1.5 text-xs text-right tabular-nums bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
                        />
                        {priceExpr.isExpression && priceExpr.value !== null && (
                          <span className="text-[10px] font-medium text-pine-text tabular-nums mt-0.5">
                            = {currency}
                            {priceExpr.value.toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}

            {cashSavingsAccounts.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                  Cash &amp; Savings
                </span>
                {cashSavingsAccounts.map((item) => renderAccountRow(item))}
              </div>
            )}

            {assetAccounts.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                  Assets
                </span>
                {assetAccounts.map((item) => renderAccountRow(item))}
              </div>
            )}

            {liabilityAccounts.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-coral">
                  Liabilities (owed balance)
                </span>
                {liabilityAccounts.map((item) => renderAccountRow(item, true))}
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <p className="text-xs text-coral font-medium">{errorMsg}</p>
        )}

        <button
          type="button"
          data-testid="guided-checkin-save-btn"
          disabled={saving || privacyMask}
          onClick={() => void onSave()}
          className="w-full rounded-full py-3 text-sm font-semibold bg-sage-mint text-white shadow-sm hover:opacity-95 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
        >
          {saved && <Check className="w-4 h-4" />}
          <span>
            {saving
              ? 'Saving…'
              : saved
                ? `Saved ${formatYearMonthLabel(yearMonth)} Check-In`
                : `Save ${formatYearMonthLabel(yearMonth)} Check-In`}
          </span>
        </button>
      </div>
    </BottomSheetOrModal>
  );
};
