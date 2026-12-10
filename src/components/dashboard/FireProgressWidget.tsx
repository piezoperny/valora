import React, { useState } from 'react';
import { Flame, Sparkles } from 'lucide-react';
import {
  formatYearMonthLabel,
  type FireMetrics,
} from '../../domain/analytics';
import { FireRingGauge } from '../charts/FireRingGauge';
import { Card, PillBadge, SegmentedControl, TabularAmount } from '../ui';

export interface FireProgressWidgetProps {
  fire: FireMetrics;
  currency?: string;
  privacyMask?: boolean;
  onOpenAnalytics?: () => void;
}

type FireTierKey = 'lean' | 'regular' | 'fat';

function formatMonthsToYrsMos(months: number | null): string {
  if (months === null) return '—';
  if (months <= 0) return 'Reached';
  const yrs = Math.floor(months / 12);
  const mos = months % 12;
  if (yrs === 0) return `${mos} mos`;
  if (mos === 0) return `${yrs} yrs`;
  return `${yrs} yrs ${mos} mos`;
}

export const FireProgressWidget: React.FC<FireProgressWidgetProps> = ({
  fire,
  currency = '€',
  privacyMask = false,
  onOpenAnalytics,
}) => {
  const [tier, setTier] = useState<FireTierKey>('regular');

  const activeTier =
    tier === 'lean'
      ? fire.tiers.lean
      : tier === 'fat'
        ? fire.tiers.fat
        : fire.tiers.regular;

  const paceStatus = fire.onPaceVs12mAgo.status;
  const paceBadge =
    paceStatus === 'ahead'
      ? { label: 'Ahead of pace', variant: 'mint' as const }
      : paceStatus === 'on_pace'
        ? { label: 'On pace', variant: 'mint' as const }
        : paceStatus === 'behind'
          ? { label: 'Behind pace', variant: 'amber' as const }
          : null;

  const fireDateText = activeTier.fireDate
    ? formatYearMonthLabel(activeTier.fireDate)
    : null;

  return (
    <Card padding="md" data-testid="widget-fire-progress">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-sage-mint/14 flex items-center justify-center text-sage-mint dark:text-[#4EB889]">
            <Flame className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-ink-light dark:text-ink-dark">
              FIRE progress
            </h3>
            {paceBadge ? (
              <PillBadge variant={paceBadge.variant} size="sm" className="mt-0.5">
                {paceBadge.label}
              </PillBadge>
            ) : null}
          </div>
        </div>

        <SegmentedControl
          size="sm"
          value={tier}
          onChange={setTier}
          options={[
            { value: 'lean', label: 'Lean' },
            { value: 'regular', label: 'Regular' },
            { value: 'fat', label: 'Fat' },
          ]}
        />
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        <FireRingGauge
          progressPct={activeTier.progressPct}
          size={128}
          label={activeTier.label}
          privacyMask={privacyMask}
        />

        <div className="flex-1 w-full space-y-2.5 text-xs">
          <div className="rounded-xl bg-surface-muted-light/70 dark:bg-surface-muted-dark/60 px-3 py-2">
            <p className="text-[11px] text-ink-muted-light dark:text-ink-muted-dark">
              Time to FIRE
            </p>
            <p className="text-sm font-semibold tabular-nums text-ink-light dark:text-ink-dark mt-0.5">
              {activeTier.monthsLeft !== null
                ? `${formatMonthsToYrsMos(activeTier.monthsLeft)}${fireDateText ? ` · ${fireDateText}` : ''}`
                : 'Add monthly snapshots to project'}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-ink-muted-light dark:text-ink-muted-dark">
              Saved
            </span>
            <span className="font-semibold tabular-nums">
              {privacyMask ? (
                `${currency}•••• of ${currency}••••`
              ) : (
                <>
                  <TabularAmount
                    amount={fire.currentNw}
                    currency={currency}
                    decimals={0}
                  />{' '}
                  <span className="font-normal text-ink-muted-light dark:text-ink-muted-dark">
                    of
                  </span>{' '}
                  <TabularAmount
                    amount={activeTier.fuNumber}
                    currency={currency}
                    decimals={0}
                  />
                </>
              )}
            </span>
          </div>

          {fire.nextMilestone ? (
            <div className="flex items-center justify-between gap-2 px-1 pt-1 border-t border-black/[0.05] dark:border-white/[0.06]">
              <span className="inline-flex items-center gap-1 text-ink-muted-light dark:text-ink-muted-dark">
                <Sparkles className="w-3.5 h-3.5 text-amber-pastel" />
                <span>Next milestone ({fire.nextMilestone.thresholdPct}%)</span>
              </span>
              <span className="font-medium tabular-nums">
                {fire.nextMilestone.projectedLabel ?? '—'}
              </span>
            </div>
          ) : null}

          {onOpenAnalytics ? (
            <button
              type="button"
              onClick={onOpenAnalytics}
              className="text-[11px] font-medium text-sage-mint dark:text-[#4EB889] hover:underline cursor-pointer px-1"
            >
              Open full FIRE & Runway simulator →
            </button>
          ) : null}
        </div>
      </div>
    </Card>
  );
};
