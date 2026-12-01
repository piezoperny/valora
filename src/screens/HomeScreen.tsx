import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Flame,
  Landmark,
  Pencil,
  Plus,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  buildNetWorthTimeline,
  computeFireMetrics,
  computeRunwayAndProjection,
  parseAnalyticsSettings,
} from '../domain/analytics';
import type {
  Account,
  AccountSnapshot,
  EtfHolding,
  MonthlySnapshot,
  Transaction,
} from '../types/models';
import type { BatchQuoteResult } from '../market/quoteFetcher';
import { Card, PillBadge, TabularAmount } from '../components/ui';
import { NetWorthScrubChart, type ScrubbedPoint } from '../components/charts';
import { EditEtfPositionModal } from '../components/forms/EditEtfPositionModal';
import { getDbClient } from '../db';

export interface HomeScreenProps {
  monthlySnapshots: readonly MonthlySnapshot[];
  accountSnapshots: readonly AccountSnapshot[];
  transactions: readonly Transaction[];
  accounts: readonly Account[];
  holdings: readonly EtfHolding[];
  settings: Record<string, string>;
  onRefreshQuotes?: () => Promise<BatchQuoteResult | void> | BatchQuoteResult | void;
  onDataReload?: () => Promise<void> | void;
  onNavigate?: (tab: 'home' | 'ledger' | 'snapshots' | 'insights' | 'vault') => void;
  onAddAccount?: () => void;
  onAddEtf?: () => void;
}

function formatPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  monthlySnapshots,
  accountSnapshots,
  transactions,
  accounts,
  holdings,
  settings,
  onRefreshQuotes,
  onDataReload,
  onNavigate,
  onAddAccount,
  onAddEtf,
}) => {
  const [scrubPoint, setScrubPoint] = useState<ScrubbedPoint | null>(null);
  const [refreshingQuotes, setRefreshingQuotes] = useState(false);
  const [quoteResult, setQuoteResult] = useState<BatchQuoteResult | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteNotice, setQuoteNotice] = useState<string | null>(null);
  const [editingHolding, setEditingHolding] = useState<EtfHolding | null>(null);

  const parsedSettings = useMemo(
    () => parseAnalyticsSettings(settings),
    [settings],
  );
  const currency = parsedSettings.currencySymbol;

  const timeline = useMemo(
    () => buildNetWorthTimeline(monthlySnapshots, transactions),
    [monthlySnapshots, transactions],
  );

  const runway = useMemo(
    () =>
      computeRunwayAndProjection(timeline, {
        burnWindowMonths: parsedSettings.runwayBurnWindowMonths,
      }),
    [timeline, parsedSettings.runwayBurnWindowMonths],
  );

  const latestPoint = timeline.length > 0 ? timeline[timeline.length - 1] : null;

  const displayNw = scrubPoint
    ? scrubPoint.netWorth
    : (latestPoint?.totalNetWorth ?? 0);
  const displayMom = scrubPoint
    ? scrubPoint.momChange
    : (latestPoint?.momChange ?? null);
  const displayMomPct = scrubPoint
    ? scrubPoint.momChangePct
    : (latestPoint?.momChangePct ?? null);
  const displayYoy = latestPoint?.yoyChange ?? null;
  const displayYoyPct = latestPoint?.yoyChangePct ?? null;

  const totalStocks = latestPoint?.totalStocks ?? 0;
  const totalLiquidity = latestPoint?.totalLiquidity ?? 0;
  const stocksPct = latestPoint?.stocksPct ?? 0;
  const liquidityPct = latestPoint?.liquidityPct ?? 0;

  const fire = useMemo(
    () =>
      computeFireMetrics({
        currentNw: latestPoint?.totalNetWorth ?? 0,
        monthlyTarget: parsedSettings.fireMonthlyTarget,
        desiredWr: parsedSettings.fireDesiredWr,
        timeline,
      }),
    [
      latestPoint?.totalNetWorth,
      parsedSettings.fireMonthlyTarget,
      parsedSettings.fireDesiredWr,
      timeline,
    ],
  );

  // Latest account balances from the most recent year_month present in accountSnapshots
  const latestAccountBalances = useMemo(() => {
    const activeAccounts = accounts.filter(
      (a) => a.deleted_at_ms === null && a.is_archived === 0,
    );
    const latestYm =
      latestPoint?.yearMonth ??
      accountSnapshots.reduce(
        (max, s) => (s.year_month > max ? s.year_month : max),
        '',
      );
    const balMap = new Map<string, number>();
    if (latestYm) {
      for (const s of accountSnapshots) {
        if (s.deleted_at_ms === null && s.year_month === latestYm) {
          balMap.set(s.account_id, s.balance);
        }
      }
    }
    return activeAccounts.map((acc) => ({
      account: acc,
      balance: balMap.get(acc.id) ?? 0,
      yearMonth: latestYm,
    }));
  }, [accounts, accountSnapshots, latestPoint?.yearMonth]);

  const activeHoldings = useMemo(
    () =>
      holdings.filter((h) => h.deleted_at_ms === null && h.is_archived === 0),
    [holdings],
  );

  const handleRefreshQuotes = async () => {
    if (!onRefreshQuotes) {
      setQuoteError('Configure a quote API key in Vault to fetch live prices.');
      setQuoteResult(null);
      setQuoteNotice(null);
      return;
    }
    try {
      setRefreshingQuotes(true);
      setQuoteResult(null);
      setQuoteError(null);
      setQuoteNotice(null);
      const res = await onRefreshQuotes();
      if (res && typeof res === 'object' && ('updated' in res || 'errors' in res)) {
        setQuoteResult(res);
      } else {
        setQuoteNotice('Quotes updated.');
      }
    } catch (err) {
      setQuoteError(
        err instanceof Error ? err.message : 'Unable to refresh quotes.',
      );
    } finally {
      setRefreshingQuotes(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="home-screen">
      {/* Trade Republic Hero Net Worth + Scrub Chart */}
      <Card padding="lg">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
          <div>
            <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
              {scrubPoint
                ? `${scrubPoint.yearMonth}${scrubPoint.isProjection ? ' · Projected' : ''}`
                : latestPoint
                  ? `Net Worth · ${latestPoint.yearMonth}`
                  : 'Net Worth'}
            </p>
            <div className="mt-1">
              <TabularAmount
                amount={displayNw}
                currency={currency}
                mutedDecimals
                className="text-4xl sm:text-5xl font-semibold tracking-tight text-ink-light dark:text-ink-dark"
                data-testid="hero-net-worth"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <PillBadge
              variant={
                displayMom === null
                  ? 'neutral'
                  : displayMom >= 0
                    ? 'mint'
                    : 'coral'
              }
            >
              <span>MoM</span>
              {displayMom !== null ? (
                <>
                  <TabularAmount
                    amount={displayMom}
                    currency={currency}
                    showSign
                    decimals={0}
                  />
                  <span>({formatPct(displayMomPct)})</span>
                </>
              ) : (
                <span>—</span>
              )}
            </PillBadge>

            {!scrubPoint && (
              <PillBadge
                variant={
                  displayYoy === null
                    ? 'neutral'
                    : displayYoy >= 0
                      ? 'mint'
                      : 'coral'
                }
              >
                <span>YoY</span>
                {displayYoy !== null ? (
                  <>
                    <TabularAmount
                      amount={displayYoy}
                      currency={currency}
                      showSign
                      decimals={0}
                    />
                    <span>({formatPct(displayYoyPct)})</span>
                  </>
                ) : (
                  <span>—</span>
                )}
              </PillBadge>
            )}
          </div>
        </div>

        <NetWorthScrubChart
          timeline={timeline}
          projection={runway.projection12m}
          currency={currency}
          onHoverPoint={setScrubPoint}
        />
      </Card>

      {/* Stocks vs. Liquidity Split + Compact FIRE Progress */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card padding="md">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-ink-light dark:text-ink-dark">
              Allocation Split
            </h2>
            <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
              {stocksPct.toFixed(0)}% Stocks · {liquidityPct.toFixed(0)}% Cash
            </span>
          </div>

          <div className="h-3 w-full rounded-full overflow-hidden bg-surface-muted-light dark:bg-surface-muted-dark flex">
            <div
              className="h-full bg-sage-mint transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, stocksPct))}%` }}
            />
            <div
              className="h-full bg-lavender transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, liquidityPct))}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 mt-4">
            <div className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                <span className="w-2 h-2 rounded-full bg-sage-mint" />
                <span>Stocks &amp; ETFs</span>
              </div>
              <TabularAmount
                amount={totalStocks}
                currency={currency}
                className="mt-1 block text-lg font-semibold"
              />
            </div>

            <div className="rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-ink-muted-light dark:text-ink-muted-dark">
                <span className="w-2 h-2 rounded-full bg-lavender" />
                <span>Liquidity &amp; Cash</span>
              </div>
              <TabularAmount
                amount={totalLiquidity}
                currency={currency}
                className="mt-1 block text-lg font-semibold"
              />
            </div>
          </div>
        </Card>

        {/* Compact FIRE Progress Card */}
        <Card padding="md" tone="mint">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-sage-mint" />
              <h2 className="text-sm font-semibold text-ink-light dark:text-ink-dark">
                FIRE Progress
              </h2>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('insights')}
                className="inline-flex items-center gap-1 text-xs font-medium text-sage-mint hover:underline cursor-pointer"
              >
                <span>Simulator</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-baseline justify-between gap-2 mt-1">
            <div>
              <span className="text-2xl font-semibold tabular-nums text-ink-light dark:text-ink-dark">
                {fire.fiProgressPct.toFixed(1)}%
              </span>
              <span className="text-xs text-ink-muted-light dark:text-ink-muted-dark ml-2">
                of{' '}
                <TabularAmount
                  amount={fire.fuNumber}
                  currency={currency}
                  decimals={0}
                />{' '}
                FU
              </span>
            </div>
            <PillBadge variant="mint" size="sm">
              {fire.fireDate ? `Est. ${fire.fireDate}` : 'Building'}
            </PillBadge>
          </div>

          <div className="h-2.5 w-full rounded-full bg-black/[0.08] dark:bg-white/[0.1] overflow-hidden mt-3">
            <div
              className="h-full rounded-full bg-sage-mint transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, fire.fiProgressPct))}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs text-ink-muted-light dark:text-ink-muted-dark mt-3">
            <span>
              Safe Allowance:{' '}
              <strong className="text-ink-light dark:text-ink-dark">
                <TabularAmount
                  amount={fire.monthlySafeAllowance}
                  currency={currency}
                  decimals={0}
                />
                /mo
              </strong>
            </span>
            <span>
              Target:{' '}
              <TabularAmount
                amount={fire.monthlyTarget}
                currency={currency}
                decimals={0}
              />
              /mo
            </span>
          </div>
        </Card>
      </div>

      {/* ETF Positions + Cash Accounts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* ETF Positions */}
        <Card padding="md">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-sage-mint" />
              <h2 className="text-sm font-semibold">ETF Positions</h2>
            </div>
            <button
              type="button"
              onClick={handleRefreshQuotes}
              disabled={refreshingQuotes}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshingQuotes ? 'animate-spin' : ''}`}
              />
              <span>{refreshingQuotes ? 'Refreshing…' : 'Refresh Quotes'}</span>
            </button>
          </div>

          {quoteError && (
            <div className="mb-2.5 rounded-xl bg-coral/12 border border-coral/25 px-3 py-2 text-xs text-coral">
              {quoteError}
            </div>
          )}

          {quoteNotice && (
            <p className="text-xs text-[#1F5C42] dark:text-[#66C298] mb-2.5">
              {quoteNotice}
            </p>
          )}

          {quoteResult && (
            <div className="mb-3 space-y-1.5" data-testid="home-quote-feedback">
              {quoteResult.updated.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {quoteResult.updated.map((item) => (
                    <span
                      key={item.holdingId}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-sage-mint/14 text-[#1F5C42] dark:bg-sage-mint/20 dark:text-[#66C298] tabular-nums"
                    >
                      {item.symbol} {currency}
                      {item.price.toFixed(2)}
                    </span>
                  ))}
                </div>
              )}
              {quoteResult.errors.length > 0 && (
                <div className="rounded-xl bg-coral/10 border border-coral/25 px-3 py-2 space-y-1">
                  {quoteResult.errors.map((e) => (
                    <p key={e.holdingId} className="text-xs text-coral">
                      {e.symbol} ({e.ticker}): {e.error}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeHoldings.length === 0 ? (
            <div className="py-6 text-center space-y-2.5">
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                No ETF holdings yet. Add your first ETF to track positions and live quotes.
              </p>
              {(onAddEtf || onNavigate) && (
                <button
                  type="button"
                  onClick={() => (onAddEtf ? onAddEtf() : onNavigate?.('snapshots'))}
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-sage-mint text-white hover:bg-[#1F5C42] transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add ETF</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {activeHoldings.map((h) => {
                const value = h.current_shares * h.last_unit_price;
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => setEditingHolding(h)}
                    className="w-full text-left py-2.5 px-2 -mx-2 rounded-2xl flex items-center justify-between gap-3 hover:bg-surface-muted-light/70 dark:hover:bg-surface-muted-dark/70 active:scale-[0.99] transition-all cursor-pointer group"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-ink-light dark:text-ink-dark">
                          {h.symbol}
                        </span>
                        {h.exchange_label && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark">
                            {h.exchange_label}
                          </span>
                        )}
                        <Pencil className="w-3 h-3 text-ink-muted-light dark:text-ink-muted-dark opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                      <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark truncate mt-0.5 tabular-nums">
                        {h.current_shares.toFixed(2)} sh ×{' '}
                        <TabularAmount
                          amount={h.last_unit_price}
                          currency={currency}
                        />
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <TabularAmount
                        amount={value}
                        currency={currency}
                        className="text-sm font-semibold"
                      />
                      {h.last_price_updated_at && (
                        <p className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
                          {h.last_price_updated_at.slice(0, 10)}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        <EditEtfPositionModal
          open={editingHolding !== null}
          holding={editingHolding}
          currency={currency}
          onClose={() => setEditingHolding(null)}
          onSave={async (holding, newShares, newUnitPrice) => {
            const client = getDbClient();
            await client.holdings.update(holding.id, {
              current_shares: newShares,
              last_unit_price: newUnitPrice,
              last_price_updated_at: new Date().toISOString().slice(0, 10),
            });
            const now = new Date();
            const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            await client.snapshots.upsertEtfSnapshot(
              currentYm,
              holding.id,
              newShares,
              newUnitPrice,
              newShares * newUnitPrice,
            );
            await client.snapshots.recomputeMonthlyTotals(currentYm);
            await onDataReload?.();
          }}
        />

        {/* Cash Accounts */}
        <Card padding="md">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Landmark className="w-4 h-4 text-lavender" />
              <h2 className="text-sm font-semibold">Cash &amp; Liquidity Accounts</h2>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('snapshots')}
                className="text-xs font-medium text-lavender hover:underline cursor-pointer"
              >
                Update
              </button>
            )}
          </div>

          {latestAccountBalances.length === 0 ? (
            <div className="py-6 text-center space-y-2.5">
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                No cash accounts yet. Add your first account to track balances.
              </p>
              {(onAddAccount || onNavigate) && (
                <button
                  type="button"
                  onClick={() =>
                    onAddAccount ? onAddAccount() : onNavigate?.('snapshots')
                  }
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-lavender/20 text-[#4959B8] dark:text-[#B5C0FF] hover:bg-lavender/30 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Account</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {latestAccountBalances.map(({ account, balance }) => (
                <div
                  key={account.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink-light dark:text-ink-dark truncate">
                      {account.name}
                    </p>
                    <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark capitalize">
                      {account.group_type.replace(/_/g, ' ')}
                      {account.country_code ? ` · ${account.country_code}` : ''}
                    </p>
                  </div>
                  <TabularAmount
                    amount={balance}
                    currency={currency}
                    className="text-sm font-semibold shrink-0"
                  />
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
