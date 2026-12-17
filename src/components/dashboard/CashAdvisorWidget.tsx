import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { getCurrentYearMonth } from '../../domain/analytics';
import {
  CASH_ADVISOR_SETTING_KEY,
  computeCashAdvisor,
  normalizeCashAdvisorConfig,
  parseCashAdvisorConfig,
  serializeCashAdvisorConfig,
  type CashAdvisorConfig,
  type CashAdvisorExpenseWindow,
} from '../../domain/cashAdvisor';
import type {
  Account,
  AccountSnapshot,
  MonthlySnapshot,
  Transaction,
} from '../../types/models';
import { Card, PillBadge, SegmentedControl, TabularAmount } from '../ui';

export interface CashAdvisorWidgetProps {
  transactions: readonly Transaction[];
  accounts: readonly Account[];
  accountSnapshots: readonly AccountSnapshot[];
  monthlySnapshots?: readonly MonthlySnapshot[];
  settings?: Record<string, string>;
  onSaveSetting?: (key: string, value: string) => Promise<void> | void;
  currency?: string;
  privacyMask?: boolean;
  asOfYearMonth?: string;
  onAddSnapshot?: () => void;
}

const RUNWAY_PRESETS = [3, 6, 9, 12] as const;

function formatMonths(months: number): string {
  return Number.isInteger(months) ? `${months} mo` : `${months.toFixed(1)} mo`;
}

export const CashAdvisorWidget: React.FC<CashAdvisorWidgetProps> = ({
  transactions,
  accounts,
  accountSnapshots,
  monthlySnapshots,
  settings,
  onSaveSetting,
  currency = '€',
  privacyMask = false,
  asOfYearMonth,
  onAddSnapshot,
}) => {
  const rawSetting = settings?.[CASH_ADVISOR_SETTING_KEY];
  const [config, setConfig] = useState<CashAdvisorConfig>(() =>
    parseCashAdvisorConfig(rawSetting),
  );
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setConfig(parseCashAdvisorConfig(rawSetting));
  }, [rawSetting]);

  const [manualExpenseDraft, setManualExpenseDraft] = useState<string>(() =>
    config.manualMonthlyExpense !== null ? String(config.manualMonthlyExpense) : '',
  );
  const [extraReserveDraft, setExtraReserveDraft] = useState<string>(() =>
    config.extraCashReserve > 0 ? String(config.extraCashReserve) : '',
  );

  useEffect(() => {
    setManualExpenseDraft(
      config.manualMonthlyExpense !== null ? String(config.manualMonthlyExpense) : '',
    );
    setExtraReserveDraft(
      config.extraCashReserve > 0 ? String(config.extraCashReserve) : '',
    );
  }, [config.manualMonthlyExpense, config.extraCashReserve]);

  const updateConfig = (patch: Partial<CashAdvisorConfig>) => {
    const next = normalizeCashAdvisorConfig({ ...config, ...patch });
    setConfig(next);
    void onSaveSetting?.(
      CASH_ADVISOR_SETTING_KEY,
      serializeCashAdvisorConfig(next),
    );
  };

  const resolvedAsOf = asOfYearMonth ?? getCurrentYearMonth();

  const advisor = useMemo(
    () =>
      computeCashAdvisor({
        transactions,
        accounts,
        accountSnapshots,
        monthlySnapshots,
        config,
        asOfYearMonth: resolvedAsOf,
      }),
    [
      transactions,
      accounts,
      accountSnapshots,
      monthlySnapshots,
      config,
      resolvedAsOf,
    ],
  );

  const badgeProps = useMemo(() => {
    switch (advisor.status) {
      case 'ready_to_invest':
        return { variant: 'mint' as const, label: 'Ready to invest' };
      case 'on_target':
        return { variant: 'lavender' as const, label: 'On target' };
      case 'build_cushion':
        return { variant: 'amber' as const, label: 'Build cushion' };
      default:
        return { variant: 'neutral' as const, label: 'Needs data' };
    }
  }, [advisor.status]);

  // Visual bar geometry:
  // - If availableCash <= totalCashTarget: bar spans 0..totalCashTarget (fill = coveragePct%)
  // - If availableCash > totalCashTarget: bar spans 0..availableCash, split into
  //   target segment (left) + investable surplus segment (right) with a target tick mark.
  const barSegments = useMemo(() => {
    if (advisor.totalCashTarget <= 0) {
      return {
        mode: 'empty' as const,
        fillPct: 0,
        targetPct: 100,
        surplusPct: 0,
      };
    }
    if (advisor.availableCash <= advisor.totalCashTarget) {
      const fillPct = Math.max(
        0,
        Math.min(100, (advisor.availableCash / advisor.totalCashTarget) * 100),
      );
      return {
        mode: 'building' as const,
        fillPct,
        targetPct: 100,
        surplusPct: 0,
      };
    }
    const targetPct = Math.max(
      12,
      Math.min(92, (advisor.totalCashTarget / advisor.availableCash) * 100),
    );
    return {
      mode: 'surplus' as const,
      fillPct: 100,
      targetPct,
      surplusPct: 100 - targetPct,
    };
  }, [advisor.availableCash, advisor.totalCashTarget]);

  const handleManualExpenseCommit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      updateConfig({ manualMonthlyExpense: null });
      return;
    }
    const parsed = Number(trimmed.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) {
      updateConfig({ manualMonthlyExpense: parsed });
    } else {
      setManualExpenseDraft(
        config.manualMonthlyExpense !== null ? String(config.manualMonthlyExpense) : '',
      );
    }
  };

  const handleExtraReserveCommit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      updateConfig({ extraCashReserve: 0 });
      return;
    }
    const parsed = Number(trimmed.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0) {
      updateConfig({ extraCashReserve: parsed });
    } else {
      setExtraReserveDraft(
        config.extraCashReserve > 0 ? String(config.extraCashReserve) : '',
      );
    }
  };

  const expenseLabel = advisor.isManualExpenseOverride
    ? 'Manual'
    : advisor.usedCurrentMonthFallback
      ? 'This mo'
      : `${advisor.config.expenseWindowMonths}M avg`;

  const subtitleParts = [
    `${formatMonths(advisor.config.targetRunwayMonths)} target`,
    expenseLabel,
  ];
  if (advisor.extraCashReserve > 0 && !privacyMask) {
    subtitleParts.push(
      `+${currency}${Math.round(advisor.extraCashReserve).toLocaleString()} reserve`,
    );
  }

  return (
    <Card padding="md" data-testid="widget-cash-advisor">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          <p className="text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
            Cash &amp; invest advisor · {subtitleParts.join(' · ')}
          </p>

          <div className="flex flex-wrap items-baseline gap-2 mt-1">
            {advisor.status === 'insufficient_data' ? (
              <span className="text-lg font-semibold text-ink-muted-light dark:text-ink-muted-dark">
                No expense baseline yet
              </span>
            ) : (
              <>
                {privacyMask ? (
                  <span className="text-2xl font-bold tracking-tight tabular-nums">
                    {currency}••••
                  </span>
                ) : (
                  <TabularAmount
                    amount={
                      advisor.status === 'ready_to_invest'
                        ? advisor.investableSurplus
                        : advisor.status === 'build_cushion'
                          ? advisor.cushionShortfall
                          : advisor.availableCash
                    }
                    currency={currency}
                    decimals={0}
                    className="text-2xl font-bold tracking-tight"
                  />
                )}
                <PillBadge variant={badgeProps.variant} size="sm">
                  {badgeProps.label}
                </PillBadge>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          data-testid="cash-advisor-tune-btn"
          aria-expanded={editing}
          className={[
            'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer shrink-0',
            editing
              ? 'bg-pine text-white hover:bg-pine-deep'
              : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-light dark:text-ink-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08]',
          ].join(' ')}
        >
          {editing ? (
            <>
              <X className="w-3.5 h-3.5" />
              <span>Done</span>
            </>
          ) : (
            <>
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Tune</span>
            </>
          )}
        </button>
      </div>

      {/* Verdict caption & Runway progress bar */}
      {advisor.status !== 'insufficient_data' ? (
        <div className="mb-3.5">
          <div className="flex items-center justify-between text-xs mb-1.5 tabular-nums">
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              {advisor.status === 'ready_to_invest'
                ? 'Cash above your runway target'
                : advisor.status === 'build_cushion'
                  ? 'Needed to reach your runway target'
                  : 'Your cash cushion matches your target'}
            </span>
            <span className="font-semibold text-ink-light dark:text-ink-dark">
              {privacyMask
                ? `•• mo / ${formatMonths(advisor.config.targetRunwayMonths)}`
                : advisor.currentRunwayMonths !== null
                  ? `${formatMonths(advisor.currentRunwayMonths)} / ${formatMonths(advisor.config.targetRunwayMonths)}`
                  : '—'}
            </span>
          </div>

          <div
            className="relative h-2.5 w-full rounded-full bg-surface-muted-light dark:bg-surface-muted-dark overflow-hidden"
            role="progressbar"
            aria-label="Emergency cash runway progress"
            aria-valuenow={
              advisor.coveragePct !== null
                ? Math.round(Math.min(200, advisor.coveragePct))
                : 0
            }
            aria-valuemin={0}
            aria-valuemax={100}
          >
            {barSegments.mode === 'surplus' ? (
              <div className="flex h-full w-full">
                <div
                  className="h-full bg-pine/65 dark:bg-pine/75 transition-all"
                  style={{ width: `${barSegments.targetPct.toFixed(1)}%` }}
                />
                <div
                  className="h-full bg-sage-mint transition-all"
                  style={{ width: `${barSegments.surplusPct.toFixed(1)}%` }}
                />
              </div>
            ) : (
              <div
                className={[
                  'h-full rounded-full transition-all',
                  advisor.status === 'on_target'
                    ? 'bg-pine'
                    : barSegments.fillPct >= 60
                      ? 'bg-amber-pastel'
                      : 'bg-coral',
                ].join(' ')}
                style={{ width: `${barSegments.fillPct.toFixed(1)}%` }}
              />
            )}

            {barSegments.mode === 'surplus' ? (
              <span
                className="absolute top-0 bottom-0 w-0.5 bg-surface-light dark:bg-surface-dark"
                style={{ left: `${barSegments.targetPct.toFixed(1)}%` }}
                aria-hidden="true"
              />
            ) : null}
          </div>

          {barSegments.mode === 'surplus' ? (
            <div className="flex items-center justify-between text-[11px] text-ink-muted-light dark:text-ink-muted-dark mt-1">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-pine/70" />
                <span>Safety reserve</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-sage-mint" />
                <span>Investable surplus</span>
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="mb-3 rounded-2xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 px-3 py-2.5 text-xs text-ink-muted-light dark:text-ink-muted-dark flex items-center justify-between gap-2">
          <span>
            Log expenses or set a manual monthly expense in <strong>Tune</strong> to
            calculate your runway.
          </span>
          {onAddSnapshot && !advisor.hasLiquidityData ? (
            <button
              type="button"
              onClick={onAddSnapshot}
              className="shrink-0 font-semibold text-pine dark:text-sage-mint hover:underline cursor-pointer"
            >
              Add snapshot
            </button>
          ) : null}
        </div>
      )}

      {/* Key metrics row */}
      <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-black/[0.05] dark:border-white/[0.06] text-xs">
        <div>
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Available cash
          </p>
          <p className="font-semibold tabular-nums mt-0.5">
            {privacyMask ? (
              `${currency}••••`
            ) : (
              <TabularAmount
                amount={advisor.availableCash}
                currency={currency}
                decimals={0}
              />
            )}
          </p>
          {advisor.creditCardBalance > 0 && !privacyMask ? (
            <p className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
              −{currency}
              {Math.round(advisor.creditCardBalance).toLocaleString()} cards
            </p>
          ) : null}
        </div>

        <div>
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Target reserve
          </p>
          <p className="font-semibold tabular-nums mt-0.5">
            {privacyMask ? (
              `${currency}••••`
            ) : (
              <TabularAmount
                amount={advisor.totalCashTarget}
                currency={currency}
                decimals={0}
              />
            )}
          </p>
          {advisor.extraCashReserve > 0 && !privacyMask ? (
            <p className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
              incl. {currency}
              {Math.round(advisor.extraCashReserve).toLocaleString()} extra
            </p>
          ) : null}
        </div>

        <div className="text-right">
          <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
            Avg expense
          </p>
          <p className="font-semibold tabular-nums mt-0.5">
            {privacyMask ? (
              `${currency}••••/mo`
            ) : advisor.effectiveMonthlyExpense > 0 ? (
              <>
                <TabularAmount
                  amount={advisor.effectiveMonthlyExpense}
                  currency={currency}
                  decimals={0}
                />
                <span className="font-normal text-ink-muted-light dark:text-ink-muted-dark">
                  /mo
                </span>
              </>
            ) : (
              '—'
            )}
          </p>
          <p className="text-[10px] text-ink-muted-light dark:text-ink-muted-dark">
            {advisor.isManualExpenseOverride
              ? 'Custom override'
              : advisor.expenseMonthsUsed > 0
                ? `${advisor.expenseMonthsUsed} mo used`
                : 'No history'}
          </p>
        </div>
      </div>

      {/* Collapsible inline tuning panel */}
      {editing ? (
        <div
          data-testid="cash-advisor-settings-panel"
          className="mt-3.5 pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-3"
        >
          {/* Runway target stepper + presets */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="cash-advisor-runway-slider"
                className="text-xs font-medium text-ink-light dark:text-ink-dark"
              >
                Emergency runway target
              </label>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Decrease runway months"
                  onClick={() =>
                    updateConfig({
                      targetRunwayMonths: Math.max(
                        1,
                        config.targetRunwayMonths - 1,
                      ),
                    })
                  }
                  className="w-6 h-6 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.08] dark:hover:bg-white/[0.12] flex items-center justify-center cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span
                  data-testid="cash-advisor-runway-value"
                  className="min-w-[52px] text-center text-xs font-semibold tabular-nums"
                >
                  {formatMonths(config.targetRunwayMonths)}
                </span>
                <button
                  type="button"
                  aria-label="Increase runway months"
                  onClick={() =>
                    updateConfig({
                      targetRunwayMonths: Math.min(
                        36,
                        config.targetRunwayMonths + 1,
                      ),
                    })
                  }
                  className="w-6 h-6 rounded-full bg-surface-muted-light dark:bg-surface-muted-dark hover:bg-black/[0.08] dark:hover:bg-white/[0.12] flex items-center justify-center cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>

            <input
              id="cash-advisor-runway-slider"
              type="range"
              min={1}
              max={24}
              step={1}
              value={Math.min(24, config.targetRunwayMonths)}
              onChange={(e) =>
                updateConfig({ targetRunwayMonths: Number(e.target.value) })
              }
              className="w-full accent-pine cursor-pointer"
            />

            <div className="flex items-center gap-1.5">
              {RUNWAY_PRESETS.map((preset) => {
                const active = config.targetRunwayMonths === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => updateConfig({ targetRunwayMonths: preset })}
                    className={[
                      'px-2.5 py-0.5 rounded-full text-[11px] font-medium tabular-nums transition-colors cursor-pointer',
                      active
                        ? 'bg-pine text-white'
                        : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
                    ].join(' ')}
                  >
                    {preset}m
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expense window + manual override */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <span className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark">
                Expense average window
              </span>
              <SegmentedControl
                size="sm"
                value={String(config.expenseWindowMonths) as '6' | '12'}
                onChange={(v) =>
                  updateConfig({
                    expenseWindowMonths: Number(v) as CashAdvisorExpenseWindow,
                  })
                }
                options={[
                  { value: '6', label: '6M' },
                  { value: '12', label: '12M' },
                ]}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="cash-advisor-manual-expense"
                  className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark"
                >
                  Monthly expense override
                </label>
                {config.manualMonthlyExpense !== null ? (
                  <button
                    type="button"
                    onClick={() => updateConfig({ manualMonthlyExpense: null })}
                    className="inline-flex items-center gap-0.5 text-[10px] font-medium text-pine dark:text-sage-mint hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Auto</span>
                  </button>
                ) : null}
              </div>
              <input
                id="cash-advisor-manual-expense"
                type="number"
                min={0}
                step={50}
                inputMode="decimal"
                value={manualExpenseDraft}
                onChange={(e) => setManualExpenseDraft(e.target.value)}
                onBlur={() => handleManualExpenseCommit(manualExpenseDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleManualExpenseCommit(manualExpenseDraft);
                  }
                }}
                placeholder={
                  advisor.computedAvgMonthlyExpense > 0
                    ? `Auto (${currency}${Math.round(advisor.computedAvgMonthlyExpense).toLocaleString()})`
                    : `Auto (${currency}0)`
                }
                className="w-full rounded-xl bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] px-2.5 py-1.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-pine/40"
              />
            </div>
          </div>

          {/* Extra one-off cash reserve */}
          <div className="space-y-1">
            <label
              htmlFor="cash-advisor-extra-reserve"
              className="block text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark"
            >
              Extra cash reserve ({currency}) — optional one-off upcoming costs
            </label>
            <input
              id="cash-advisor-extra-reserve"
              type="number"
              min={0}
              step={100}
              inputMode="decimal"
              value={extraReserveDraft}
              onChange={(e) => setExtraReserveDraft(e.target.value)}
              onBlur={() => handleExtraReserveCommit(extraReserveDraft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleExtraReserveCommit(extraReserveDraft);
                }
              }}
              placeholder="0"
              className="w-full rounded-xl bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] px-2.5 py-1.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-pine/40"
            />
          </div>
        </div>
      ) : null}
    </Card>
  );
};
