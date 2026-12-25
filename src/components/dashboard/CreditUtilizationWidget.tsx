import React, { useMemo } from 'react';
import { CreditCard, Plus } from 'lucide-react';
import { getCurrentYearMonth } from '../../domain/analytics';
import {
  computeCreditUtilization,
  computeWealthSnapshot,
} from '../../domain/wealth';
import type { Account, AccountSnapshot, Holding, HoldingSnapshot } from '../../types/models';
import { Card, PillBadge, TabularAmount } from '../ui';

export interface CreditUtilizationWidgetProps {
  accounts: readonly Account[];
  holdings?: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots?: readonly HoldingSnapshot[];
  currency?: string;
  privacyMask?: boolean;
  onAddLiability?: () => void;
}

const EMPTY_HOLDINGS: readonly Holding[] = [];
const EMPTY_HOLDING_SNAPSHOTS: readonly HoldingSnapshot[] = [];

export const CreditUtilizationWidget: React.FC<CreditUtilizationWidgetProps> = ({
  accounts,
  holdings = EMPTY_HOLDINGS,
  accountSnapshots,
  holdingSnapshots = EMPTY_HOLDING_SNAPSHOTS,
  currency = '€',
  privacyMask = false,
  onAddLiability,
}) => {
  const { utilization, otherLiabilities } = useMemo(() => {
    const currentYm = getCurrentYearMonth();
    const cappedAccSnaps = accountSnapshots.filter((s) => s.year_month <= currentYm);
    const cappedHoldSnaps = holdingSnapshots.filter((s) => s.year_month <= currentYm);
    const util = computeCreditUtilization(accounts, cappedAccSnaps, undefined, {
      activeAtYearMonth: currentYm,
    });
    const wealth = computeWealthSnapshot({
      accounts,
      holdings,
      accountSnapshots: cappedAccSnaps,
      holdingSnapshots: cappedHoldSnaps,
      activeAtYearMonth: currentYm,
    });
    const cardIdsWithLimit = new Set(util.cards.map((c) => c.account.id));
    const remainingLiabilities = wealth.accountItems.filter(
      (i) => i.isLiability && !cardIdsWithLimit.has(i.account.id),
    );
    return { utilization: util, otherLiabilities: remainingLiabilities };
  }, [accounts, holdings, accountSnapshots, holdingSnapshots]);

  const hasCards = utilization.cards.length > 0;
  const hasOtherLiabilities = otherLiabilities.length > 0;

  if (!hasCards && !hasOtherLiabilities) {
    return (
      <Card padding="sm" data-testid="widget-credit-utilization">
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-xl bg-surface-muted-light dark:bg-surface-muted-dark flex items-center justify-center text-ink-muted-light dark:text-ink-muted-dark">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-ink-light dark:text-ink-dark lowercase">
                Credit utilization & liabilities
              </p>
              <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark lowercase">
                No credit cards or loans tracked — debt-free
              </p>
            </div>
          </div>

          {onAddLiability ? (
            <button
              type="button"
              onClick={onAddLiability}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add card or loan</span>
            </button>
          ) : null}
        </div>
      </Card>
    );
  }

  const aggPct = utilization.aggregateUtilizationPct;
  const aggColor =
    aggPct > 50 ? 'bg-coral' : aggPct > 30 ? 'bg-amber-pastel' : 'bg-sage-mint';

  return (
    <Card padding="md" data-testid="widget-credit-utilization">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-coral/12 flex items-center justify-center text-coral">
            <CreditCard className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-ink-light dark:text-ink-dark">
              Credit utilization & liabilities
            </h3>
            {hasCards ? (
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                {privacyMask ? (
                  `${currency}•••• / ${currency}••••`
                ) : (
                  <>
                    <TabularAmount
                      amount={utilization.totalBalance}
                      currency={currency}
                      decimals={0}
                    />{' '}
                    of{' '}
                    <TabularAmount
                      amount={utilization.totalCreditLimit}
                      currency={currency}
                      decimals={0}
                    />{' '}
                    limit
                  </>
                )}
              </p>
            ) : null}
          </div>
        </div>

        {hasCards ? (
          <PillBadge
            variant={aggPct > 50 ? 'coral' : aggPct > 30 ? 'amber' : 'mint'}
          >
            <span className="tabular-nums">
              {privacyMask ? '••%' : `${aggPct.toFixed(1)}% utilized`}
            </span>
          </PillBadge>
        ) : null}
      </div>

      {hasCards ? (
        <div className="h-2 w-full rounded-full bg-surface-muted-light dark:bg-surface-muted-dark overflow-hidden mb-4">
          <div
            className={['h-full rounded-full transition-all', aggColor].join(' ')}
            style={{ width: `${Math.min(100, aggPct).toFixed(1)}%` }}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {utilization.cards.map((c) => {
          const pct = c.utilizationPct;
          const barColor =
            pct > 50
              ? 'bg-coral'
              : pct > 30
                ? 'bg-amber-pastel'
                : 'bg-sage-mint';
          return (
            <div
              key={c.account.id}
              className="rounded-xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/50 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium truncate pr-2">
                  {c.account.name}
                </span>
                <span className="tabular-nums font-semibold shrink-0">
                  {privacyMask ? (
                    `${currency}••••`
                  ) : (
                    <TabularAmount
                      amount={c.balance}
                      currency={currency}
                      decimals={0}
                      className="font-semibold"
                    />
                  )}
                  <span className="font-normal text-ink-muted-light dark:text-ink-muted-dark">
                    {' '}
                    /{' '}
                    {privacyMask ? (
                      `${currency}••••`
                    ) : (
                      <TabularAmount
                        amount={c.creditLimit}
                        currency={currency}
                        decimals={0}
                        className="font-normal"
                      />
                    )}
                  </span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                <div
                  className={['h-full rounded-full', barColor].join(' ')}
                  style={{ width: `${Math.min(100, pct).toFixed(1)}%` }}
                />
              </div>
            </div>
          );
        })}

        {otherLiabilities.map((item) => {
          const isNoLimitCard = item.account.group_type === 'credit_card';
          return (
            <div
              key={item.account.id}
              className="rounded-xl bg-surface-muted-light/60 dark:bg-surface-muted-dark/50 p-2.5 flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <span className="font-medium truncate block">
                  {item.account.name}
                </span>
                {isNoLimitCard ? (
                  <span className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                    No limit set
                  </span>
                ) : null}
              </div>
              {privacyMask ? (
                <span className="font-semibold text-coral tabular-nums shrink-0">
                  -{currency}••••
                </span>
              ) : (
                <TabularAmount
                  amount={-Math.abs(item.balance)}
                  currency={currency}
                  decimals={0}
                  className="font-semibold text-coral shrink-0"
                />
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
};
