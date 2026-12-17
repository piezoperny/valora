import React, { useMemo, useState } from 'react';
import { ArrowRight, CalendarCheck2, X } from 'lucide-react';
import { formatYearMonthLabel, getCurrentYearMonth } from '../../domain/analytics';
import { prepareMonthlyCheckIn } from '../../domain/monthlyCheckIn';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
} from '../../types/models';

export const CHECKIN_DISMISSED_STORAGE_KEY = 'valora_checkin_dismissed_ym';

export interface MonthlyCheckInBannerProps {
  accounts: readonly Account[];
  holdings: readonly Holding[];
  accountSnapshots: readonly AccountSnapshot[];
  holdingSnapshots: readonly HoldingSnapshot[];
  holdingTrades?: readonly HoldingTrade[];
  targetYearMonth?: string;
  onStartCheckIn: (yearMonth: string) => void;
}

function readDismissedMonth(): string | null {
  try {
    return localStorage.getItem(CHECKIN_DISMISSED_STORAGE_KEY);
  } catch {
    return null;
  }
}

export const MonthlyCheckInBanner: React.FC<MonthlyCheckInBannerProps> = ({
  accounts,
  holdings,
  accountSnapshots,
  holdingSnapshots,
  holdingTrades = [],
  targetYearMonth,
  onStartCheckIn,
}) => {
  const ym = targetYearMonth ?? getCurrentYearMonth();
  const [dismissedYm, setDismissedYm] = useState<string | null>(() =>
    readDismissedMonth(),
  );

  const checklist = useMemo(
    () =>
      prepareMonthlyCheckIn({
        targetYearMonth: ym,
        accounts,
        holdings,
        accountSnapshots,
        holdingSnapshots,
        holdingTrades,
      }),
    [ym, accounts, holdings, accountSnapshots, holdingSnapshots, holdingTrades],
  );

  if (checklist.totalCount === 0 || checklist.isComplete) return null;
  if (dismissedYm === ym) return null;

  const progressPct = Math.round(
    (checklist.recordedCount / checklist.totalCount) * 100,
  );
  const monthLabel = formatYearMonthLabel(ym);

  const handleDismiss = () => {
    setDismissedYm(ym);
    try {
      localStorage.setItem(CHECKIN_DISMISSED_STORAGE_KEY, ym);
    } catch {
      // ignore storage quota / private mode errors
    }
  };

  return (
    <div
      data-testid="monthly-checkin-banner"
      className="rounded-2xl border border-sage-mint/25 bg-sage-mint/[0.07] dark:bg-sage-mint/[0.10] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className="w-9 h-9 rounded-xl bg-sage-mint/15 text-pine-text flex items-center justify-center shrink-0">
          <CalendarCheck2 className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-xs font-semibold text-ink-light dark:text-ink-dark">
              Monthly check-in · {monthLabel}
            </span>
            <span
              data-testid="monthly-checkin-progress-text"
              className="text-xs text-ink-muted-light dark:text-ink-muted-dark tabular-nums"
            >
              {checklist.recordedCount} of {checklist.totalCount} updated
            </span>
          </div>
          <div className="h-1.5 w-full max-w-[220px] rounded-full bg-black/[0.08] dark:bg-white/[0.1] overflow-hidden">
            <div
              className="h-full rounded-full bg-sage-mint transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="monthly-checkin-start-btn"
          onClick={() => onStartCheckIn(ym)}
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold bg-pine text-white hover:bg-pine-deep transition-colors cursor-pointer"
        >
          <span>Start check-in</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          data-testid="monthly-checkin-dismiss-btn"
          onClick={handleDismiss}
          aria-label={`Dismiss ${monthLabel} check-in reminder`}
          className="p-1.5 rounded-full text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
