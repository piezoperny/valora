import React, { useMemo, useState } from 'react';
import { Archive, Eye, Plus } from 'lucide-react';
import { getDbClient } from '../../db/dbClient';
import { getCurrentYearMonth } from '../../domain/analytics';
import { parseLifecycleMeta } from '../../domain/wealth';
import { RetireEntityModal, type RetireEntityTarget } from '../forms';
import type {
  Account,
  Category,
  Holding,
  HoldingSnapshot,
} from '../../types/models';
import { Card, PillBadge, SegmentedControl } from '../ui';

export interface VaultEntitiesTabProps {
  accounts: readonly Account[];
  holdings: readonly Holding[];
  categories: readonly Category[];
  holdingSnapshots: readonly HoldingSnapshot[];
  currency: string;
  privacyMask: boolean;
  onRevealPrivacy?: () => void;
  onDataReload: () => Promise<void>;
  onUpdateAccountMetadata?: (
    accountId: string,
    metadataJson: string,
  ) => Promise<void> | void;
  onUpdateHoldingMetadata?: (
    holdingId: string,
    metadataJson: string,
  ) => Promise<void> | void;
  onUpdateHoldingPrice?: (
    holdingId: string,
    yearMonth: string,
    unitPrice: number,
  ) => Promise<void> | void;
}

export const VaultEntitiesTab: React.FC<VaultEntitiesTabProps> = ({
  accounts,
  holdings,
  categories,
  holdingSnapshots,
  currency,
  privacyMask,
  onRevealPrivacy,
  onDataReload,
  onUpdateAccountMetadata,
  onUpdateHoldingMetadata,
  onUpdateHoldingPrice,
}) => {
  const [manageTab, setManageTab] = useState<'etfs' | 'accounts' | 'categories'>(
    'etfs',
  );
  const [newCatPrimary, setNewCatPrimary] = useState('');
  const [newCatSecondary, setNewCatSecondary] = useState('');
  const [newCatType, setNewCatType] = useState<'expense' | 'income'>('expense');
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [savingPriceId, setSavingPriceId] = useState<string | null>(null);
  const [manageError, setManageError] = useState<string | null>(null);
  const [manageMsg, setManageMsg] = useState<string | null>(null);
  const [retireTarget, setRetireTarget] = useState<RetireEntityTarget | null>(
    null,
  );
  const [localRevealed, setLocalRevealed] = useState(false);

  const isPriceMasked = privacyMask && !localRevealed;

  const visibleAccounts = useMemo(
    () => accounts.filter((a) => a.deleted_at_ms === null),
    [accounts],
  );
  const visibleHoldings = useMemo(
    () => holdings.filter((h) => h.deleted_at_ms === null),
    [holdings],
  );
  const visibleCategories = useMemo(
    () => categories.filter((c) => c.deleted_at_ms === null),
    [categories],
  );

  const latestPriceByHoldingId = useMemo(() => {
    const map = new Map<string, { price: number; yearMonth: string }>();
    for (const snap of holdingSnapshots) {
      if (snap.deleted_at_ms !== null || snap.unit_price <= 0) continue;
      const prev = map.get(snap.holding_id);
      if (!prev || snap.year_month > prev.yearMonth) {
        map.set(snap.holding_id, {
          price: snap.unit_price,
          yearMonth: snap.year_month,
        });
      }
    }
    return map;
  }, [holdingSnapshots]);

  const handleSaveEtfPrice = async (holding: Holding) => {
    const raw = priceEdits[holding.id];
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setManageError(`Enter a valid positive unit price for ${holding.symbol}.`);
      return;
    }
    setManageError(null);
    setManageMsg(null);
    setSavingPriceId(holding.id);
    const currentYm = getCurrentYearMonth();
    try {
      if (onUpdateHoldingPrice) {
        await onUpdateHoldingPrice(holding.id, currentYm, parsed);
      } else {
        const client = getDbClient();
        const priorSnaps = holdingSnapshots
          .filter(
            (s) =>
              s.deleted_at_ms === null &&
              s.holding_id === holding.id &&
              s.year_month <= currentYm,
          )
          .sort((a, b) => b.year_month.localeCompare(a.year_month));
        const currentShares = priorSnaps[0]?.shares ?? 0;
        await client.snapshots.upsertHoldingSnapshot(
          currentYm,
          holding.id,
          currentShares,
          parsed,
        );
        let metaObj: Record<string, unknown> = {};
        try {
          const parsedMeta = JSON.parse(holding.metadata_json || '{}');
          if (
            parsedMeta &&
            typeof parsedMeta === 'object' &&
            !Array.isArray(parsedMeta)
          ) {
            metaObj = { ...(parsedMeta as Record<string, unknown>) };
          }
        } catch {
          metaObj = {};
        }
        metaObj.manualUnitPrice = parsed;
        metaObj.manualPriceUpdatedAt = new Date().toISOString();
        await client.holdings.update(holding.id, {
          metadata_json: JSON.stringify(metaObj),
        });
        await onDataReload();
      }
      setPriceEdits((prev) => {
        const next = { ...prev };
        delete next[holding.id];
        return next;
      });
      setManageMsg(`Updated ${holding.symbol} price for ${currentYm}.`);
    } catch (err) {
      setManageError(
        err instanceof Error
          ? err.message
          : `Failed to save price for ${holding.symbol}.`,
      );
    } finally {
      setSavingPriceId(null);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatPrimary.trim() || !newCatSecondary.trim()) return;
    setManageError(null);
    setManageMsg(null);
    try {
      await getDbClient().categories.create({
        primary_name: newCatPrimary.trim().toLowerCase(),
        secondary_name: newCatSecondary.trim().toLowerCase(),
        type: newCatType,
        sort_order: visibleCategories.length,
      });
      setNewCatPrimary('');
      setNewCatSecondary('');
      await onDataReload();
    } catch (err) {
      setManageError(
        err instanceof Error ? err.message : 'Failed to create category.',
      );
    }
  };

  return (
    <div data-testid="vault-tab-entities">
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            Manage Holdings, Accounts &amp; Categories
          </h2>
          <SegmentedControl<'etfs' | 'accounts' | 'categories'>
            size="sm"
            value={manageTab}
            onChange={(tab) => {
              setManageTab(tab);
              setManageError(null);
              setManageMsg(null);
            }}
            options={[
              { value: 'etfs', label: `Holdings (${visibleHoldings.length})` },
              { value: 'accounts', label: `Accounts (${visibleAccounts.length})` },
              {
                value: 'categories',
                label: `Categories (${visibleCategories.length})`,
              },
            ]}
          />
        </div>

        {manageError && (
          <div className="rounded-xl border border-coral/30 bg-coral/10 px-3 py-2 text-xs text-coral font-medium">
            {manageError}
          </div>
        )}
        {manageMsg && !manageError && (
          <div className="rounded-xl border border-sage-mint/30 bg-sage-mint/10 px-3 py-2 text-xs text-sage-mint font-medium">
            {manageMsg}
          </div>
        )}

        {manageTab === 'etfs' && (
          <div className="space-y-2">
            {isPriceMasked && visibleHoldings.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 text-xs">
                <span className="text-ink-muted-light dark:text-ink-muted-dark">
                  Manual unit prices are hidden while Privacy Mode is active.
                </span>
                <button
                  type="button"
                  data-testid="vault-prices-reveal-btn"
                  onClick={() => {
                    if (onRevealPrivacy) {
                      onRevealPrivacy();
                    } else {
                      setLocalRevealed(true);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold bg-surface-light dark:bg-surface-dark border border-black/[0.08] dark:border-white/[0.1] hover:border-sage-mint/50 cursor-pointer"
                >
                  <Eye className="w-3 h-3" />
                  <span>Reveal to edit</span>
                </button>
              </div>
            )}

            {visibleHoldings.length === 0 ? (
              <p className="text-xs text-ink-muted-light dark:text-ink-muted-dark">
                No investment holdings yet. Add one from Snapshots.
              </p>
            ) : (
              visibleHoldings.map((h) => {
                const { retiredAfterYm } = parseLifecycleMeta(h.metadata_json);
                const latest = latestPriceByHoldingId.get(h.id);
                return (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{h.symbol}</span>
                      <span className="text-ink-muted-light dark:text-ink-muted-dark">
                        ({h.exchange_label || h.asset_class}) · {h.portfolio_group}
                      </span>
                      {retiredAfterYm && (
                        <PillBadge variant="neutral">
                          Retired after {retiredAfterYm}
                        </PillBadge>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {isPriceMasked ? (
                        <span
                          data-testid={`vault-masked-price-${h.id}`}
                          className="inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] text-ink-muted-light dark:text-ink-muted-dark"
                        >
                          {currency}••••
                        </span>
                      ) : (
                        <>
                          <input
                            type="number"
                            step="0.01"
                            value={priceEdits[h.id] ?? ''}
                            placeholder={
                              latest
                                ? `${latest.price.toFixed(2)}`
                                : 'Price'
                            }
                            onChange={(e) =>
                              setPriceEdits((prev) => ({
                                ...prev,
                                [h.id]: e.target.value,
                              }))
                            }
                            aria-label={`Manual unit price for ${h.symbol}`}
                            className="w-24 rounded-lg px-2 py-1 text-xs bg-surface-light dark:bg-surface-dark border border-black/10 dark:border-white/10 tabular-nums"
                          />
                          {priceEdits[h.id] !== undefined && (
                            <button
                              type="button"
                              disabled={savingPriceId === h.id}
                              onClick={() => void handleSaveEtfPrice(h)}
                              className="rounded-full px-2.5 py-1 text-[11px] font-semibold bg-sage-mint text-white cursor-pointer disabled:opacity-50"
                            >
                              {savingPriceId === h.id ? 'Saving…' : 'Save'}
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setRetireTarget({ kind: 'holding', holding: h })
                        }
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                      >
                        Lifecycle / Retire
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setManageError(null);
                          setManageMsg(null);
                          try {
                            await getDbClient().holdings.update(h.id, {
                              is_archived: h.is_archived ? 0 : 1,
                            });
                            await onDataReload();
                          } catch (err) {
                            setManageError(
                              err instanceof Error
                                ? err.message
                                : `Failed to update ${h.symbol}.`,
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                      >
                        <Archive className="w-3 h-3" />
                        {h.is_archived ? 'Unarchive' : 'Archive'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {manageTab === 'accounts' && (
          <div className="space-y-2">
            {visibleAccounts.map((a) => {
              const { retiredAfterYm } = parseLifecycleMeta(a.metadata_json);
              return (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{a.name}</span>
                    <span className="text-ink-muted-light dark:text-ink-muted-dark">
                      ({a.group_type})
                    </span>
                    {retiredAfterYm && (
                      <PillBadge variant="neutral">
                        Retired after {retiredAfterYm}
                      </PillBadge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setRetireTarget({ kind: 'account', account: a })
                      }
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                    >
                      Lifecycle / Retire
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setManageError(null);
                        setManageMsg(null);
                        try {
                          await getDbClient().accounts.update(a.id, {
                            is_archived: a.is_archived ? 0 : 1,
                          });
                          await onDataReload();
                        } catch (err) {
                          setManageError(
                            err instanceof Error
                              ? err.message
                              : `Failed to update ${a.name}.`,
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] bg-surface-light dark:bg-surface-dark cursor-pointer"
                    >
                      <Archive className="w-3 h-3" />
                      {a.is_archived ? 'Unarchive' : 'Archive'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {manageTab === 'categories' && (
          <div className="space-y-3">
            <form
              onSubmit={handleAddCategory}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={newCatPrimary}
                onChange={(e) => setNewCatPrimary(e.target.value)}
                placeholder="Primary (e.g. food)"
                aria-label="New category primary name"
                className="rounded-xl px-3 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
              />
              <input
                type="text"
                value={newCatSecondary}
                onChange={(e) => setNewCatSecondary(e.target.value)}
                placeholder="Secondary (e.g. bakery)"
                aria-label="New category secondary name"
                className="rounded-xl px-3 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
              />
              <select
                value={newCatType}
                onChange={(e) =>
                  setNewCatType(e.target.value as 'expense' | 'income')
                }
                aria-label="New category type"
                className="rounded-xl px-3 py-1.5 text-xs bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.08] dark:border-white/[0.08]"
              >
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>

            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
              {visibleCategories.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl px-3 py-1.5 bg-surface-muted-light/50 dark:bg-surface-muted-dark/50 text-xs"
                >
                  <span>
                    <span className="font-medium lowercase">
                      {c.primary_name}
                    </span>{' '}
                    ·{' '}
                    <span className="text-ink-muted-light dark:text-ink-muted-dark lowercase">
                      {c.secondary_name}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      setManageError(null);
                      setManageMsg(null);
                      try {
                        await getDbClient().categories.update(c.id, {
                          is_archived: c.is_archived ? 0 : 1,
                        });
                        await onDataReload();
                      } catch (err) {
                        setManageError(
                          err instanceof Error
                            ? err.message
                            : `Failed to update ${c.primary_name}.`,
                        );
                      }
                    }}
                    className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark hover:underline cursor-pointer"
                  >
                    {c.is_archived ? 'Unarchive' : 'Archive'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      <RetireEntityModal
        open={retireTarget !== null}
        entity={retireTarget}
        onClose={() => setRetireTarget(null)}
        onSave={async (nextMeta) => {
          if (!retireTarget) return;
          if (retireTarget.kind === 'account') {
            if (onUpdateAccountMetadata) {
              await onUpdateAccountMetadata(retireTarget.account.id, nextMeta);
            } else {
              await getDbClient().accounts.update(retireTarget.account.id, {
                metadata_json: nextMeta,
              });
              await onDataReload();
            }
          } else {
            if (onUpdateHoldingMetadata) {
              await onUpdateHoldingMetadata(retireTarget.holding.id, nextMeta);
            } else {
              await getDbClient().holdings.update(retireTarget.holding.id, {
                metadata_json: nextMeta,
              });
              await onDataReload();
            }
          }
        }}
      />
    </div>
  );
};
