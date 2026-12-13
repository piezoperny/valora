import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

export interface DatePickerFieldProps {
  id?: string;
  testId?: string;
  label?: string;
  placeholder?: string;
  value: string; // '' or 'YYYY-MM-DD'
  onChange: (isoDate: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  error?: boolean;
  errorMessage?: string;
  shakeKey?: number;
  showQuickPills?: boolean;
}

const WEEKDAY_HEADERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayIsoDate(): string {
  return toLocalIsoDate(new Date());
}

export function getYesterdayIsoDate(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return toLocalIsoDate(d);
}

export function parseIsoDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(year, month, day);
  if (
    Number.isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month ||
    d.getDate() !== day
  ) {
    return null;
  }
  return d;
}

export function formatReadableDate(iso: string): string {
  const d = parseIsoDate(iso);
  if (!d) return '';
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(d);
  const day = d.getDate();
  const month = MONTH_SHORT_NAMES[d.getMonth()];
  return `${weekday}, ${day} ${month} ${d.getFullYear()}`;
}

interface CalendarCell {
  iso: string;
  day: number;
  inCurrentMonth: boolean;
}

function buildMondayFirstGrid(year: number, month: number): CalendarCell[] {
  const firstOfMonth = new Date(year, month, 1);
  // Convert Sunday=0..Saturday=6 into Monday=0..Sunday=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrevMonth = new Date(year, month, 0).getDate();

  const cells: CalendarCell[] = [];

  for (let i = startOffset - 1; i >= 0; i--) {
    const prevDate = new Date(year, month - 1, daysInPrevMonth - i);
    cells.push({
      iso: toLocalIsoDate(prevDate),
      day: prevDate.getDate(),
      inCurrentMonth: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const curDate = new Date(year, month, day);
    cells.push({
      iso: toLocalIsoDate(curDate),
      day,
      inCurrentMonth: true,
    });
  }

  const trailingCount = (7 - (cells.length % 7)) % 7;
  for (let day = 1; day <= trailingCount; day++) {
    const nextDate = new Date(year, month + 1, day);
    cells.push({
      iso: toLocalIsoDate(nextDate),
      day,
      inCurrentMonth: false,
    });
  }

  return cells;
}

export const DatePickerField: React.FC<DatePickerFieldProps> = ({
  id = 'tx-date-input',
  testId = 'tx-date-input',
  label = 'Date',
  placeholder = 'Select a date',
  value,
  onChange,
  open: controlledOpen,
  onOpenChange,
  error = false,
  errorMessage,
  shakeKey = 0,
  showQuickPills = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };

  const todayIso = getTodayIsoDate();
  const yesterdayIso = getYesterdayIsoDate();

  const initialViewDate = parseIsoDate(value) ?? new Date();
  const [viewYear, setViewYear] = useState<number>(initialViewDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(initialViewDate.getMonth());
  const [monthYearPickerOpen, setMonthYearPickerOpen] = useState<boolean>(false);
  const [isShaking, setIsShaking] = useState<boolean>(false);

  // Sync calendar view month when opening or when value changes externally
  useEffect(() => {
    const parsed = parseIsoDate(value);
    if (parsed) {
      setViewYear(parsed.getFullYear());
      setViewMonth(parsed.getMonth());
    } else if (isOpen) {
      const now = new Date();
      setViewYear(now.getFullYear());
      setViewMonth(now.getMonth());
    }
  }, [value, isOpen]);

  // Reset month/year jump view when closing popover
  useEffect(() => {
    if (!isOpen) {
      setMonthYearPickerOpen(false);
    }
  }, [isOpen]);

  // Trigger shake + scroll into view on validation failure
  useEffect(() => {
    if (shakeKey <= 0) return;
    setIsShaking(false);
    const el = triggerRef.current;
    if (el) {
      // Force reflow so repeat shake clicks restart the CSS animation
      void el.offsetWidth;
    }
    setIsShaking(true);
    if (typeof containerRef.current?.scrollIntoView === 'function') {
      containerRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    const timer = window.setTimeout(() => {
      setIsShaking(false);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [shakeKey]);

  // Close popover on outside click or Escape (without closing parent modal)
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  const calendarCells = useMemo(
    () => buildMondayFirstGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  const readableValue = useMemo(() => formatReadableDate(value), [value]);

  const handleSelectDate = (iso: string) => {
    onChange(iso);
    setOpen(false);
  };

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div ref={containerRef} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className={[
            'text-xs font-medium transition-colors',
            error
              ? 'text-coral'
              : 'text-ink-muted-light dark:text-ink-muted-dark',
          ].join(' ')}
        >
          {label}
        </label>
        {showQuickPills && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="tx-date-today-pill"
              onClick={() => handleSelectDate(todayIso)}
              className={[
                'px-3 py-1 rounded-full text-xs font-medium transition-all active:scale-95 cursor-pointer',
                value === todayIso
                  ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                  : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
              ].join(' ')}
            >
              Today
            </button>
            <button
              type="button"
              data-testid="tx-date-yesterday-pill"
              onClick={() => handleSelectDate(yesterdayIso)}
              className={[
                'px-3 py-1 rounded-full text-xs font-medium transition-all active:scale-95 cursor-pointer',
                value === yesterdayIso
                  ? 'bg-ink-light text-surface-light dark:bg-ink-dark dark:text-canvas-dark'
                  : 'bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark',
              ].join(' ')}
            >
              Yesterday
            </button>
          </div>
        )}
      </div>

      {/* Date Selector Box */}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        data-testid={testId}
        data-value={value}
        data-error={error ? 'true' : 'false'}
        data-shaking={isShaking ? 'true' : 'false'}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-invalid={error}
        onClick={() => setOpen(!isOpen)}
        onAnimationEnd={() => setIsShaking(false)}
        className={[
          'w-full flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-sm border transition-all cursor-pointer text-left',
          error
            ? 'bg-coral/[0.06] border-coral ring-2 ring-coral/30'
            : isOpen
              ? 'bg-surface-light dark:bg-surface-dark border-sage-mint ring-2 ring-sage-mint/30'
              : 'bg-surface-muted-light dark:bg-surface-muted-dark border-black/[0.06] dark:border-white/[0.08] hover:border-black/[0.14] dark:hover:border-white/[0.16]',
          isShaking ? 'animate-valora-shake' : '',
        ].join(' ')}
      >
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <Calendar
            className={[
              'w-4 h-4 shrink-0',
              error
                ? 'text-coral'
                : value
                  ? 'text-sage-mint'
                  : 'text-ink-muted-light dark:text-ink-muted-dark',
            ].join(' ')}
          />
          <span
            className={[
              'truncate',
              value
                ? 'font-medium text-ink-light dark:text-ink-dark'
                : 'text-ink-muted-light dark:text-ink-muted-dark',
            ].join(' ')}
          >
            {readableValue || placeholder}
          </span>
        </span>
        <ChevronDown
          className={[
            'w-4 h-4 shrink-0 text-ink-muted-light dark:text-ink-muted-dark transition-transform',
            isOpen ? 'rotate-180' : '',
          ].join(' ')}
        />
      </button>

      {error && errorMessage && (
        <p
          data-testid="tx-date-error"
          role="alert"
          className="text-xs text-coral font-medium px-1"
        >
          {errorMessage}
        </p>
      )}

      {/* Custom Calendar Popover */}
      {isOpen && (
        <div
          data-testid="tx-date-popover"
          role="dialog"
          aria-label="Choose date"
          className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-surface-light dark:bg-surface-dark shadow-lg p-3 space-y-2.5"
        >
          {/* Calendar Header: Prev / Month-Year Jump / Next */}
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              aria-label={monthYearPickerOpen ? 'Previous year' : 'Previous month'}
              data-testid="tx-date-prev-btn"
              onClick={() =>
                monthYearPickerOpen
                  ? setViewYear((y) => y - 1)
                  : handlePrevMonth()
              }
              className="p-1.5 rounded-xl text-ink-muted-light dark:text-ink-muted-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark hover:text-ink-light dark:hover:text-ink-dark transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              data-testid="tx-date-month-year-btn"
              onClick={() => setMonthYearPickerOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark transition-colors cursor-pointer tabular-nums"
            >
              <span>
                {monthYearPickerOpen
                  ? String(viewYear)
                  : `${MONTH_NAMES[viewMonth]} ${viewYear}`}
              </span>
              <ChevronDown
                className={[
                  'w-3.5 h-3.5 text-ink-muted-light dark:text-ink-muted-dark transition-transform',
                  monthYearPickerOpen ? 'rotate-180' : '',
                ].join(' ')}
              />
            </button>

            <button
              type="button"
              aria-label={monthYearPickerOpen ? 'Next year' : 'Next month'}
              data-testid="tx-date-next-btn"
              onClick={() =>
                monthYearPickerOpen
                  ? setViewYear((y) => y + 1)
                  : handleNextMonth()
              }
              className="p-1.5 rounded-xl text-ink-muted-light dark:text-ink-muted-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark hover:text-ink-light dark:hover:text-ink-dark transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {monthYearPickerOpen ? (
            /* Month & Year Quick Jump Grid */
            <div
              data-testid="tx-date-month-grid"
              className="grid grid-cols-3 gap-1.5 pt-1"
            >
              {MONTH_SHORT_NAMES.map((mLabel, mIdx) => {
                const isActiveMonth = mIdx === viewMonth;
                return (
                  <button
                    key={mLabel}
                    type="button"
                    onClick={() => {
                      setViewMonth(mIdx);
                      setMonthYearPickerOpen(false);
                    }}
                    className={[
                      'rounded-xl py-2 text-xs font-medium transition-colors cursor-pointer',
                      isActiveMonth
                        ? 'bg-sage-mint text-white font-semibold'
                        : 'bg-surface-muted-light/60 dark:bg-surface-muted-dark/60 text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark',
                    ].join(' ')}
                  >
                    {mLabel}
                  </button>
                );
              })}
            </div>
          ) : (
            /* Monday-First Day Grid */
            <div className="space-y-1">
              <div className="grid grid-cols-7 gap-1 text-center">
                {WEEKDAY_HEADERS.map((wd) => (
                  <span
                    key={wd}
                    className="text-[11px] font-medium text-ink-muted-light dark:text-ink-muted-dark py-1 select-none"
                  >
                    {wd}
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {calendarCells.map((cell) => {
                  const isSelected = value === cell.iso;
                  const isToday = cell.iso === todayIso;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      data-testid={`tx-date-day-${cell.iso}`}
                      aria-label={formatReadableDate(cell.iso)}
                      aria-pressed={isSelected}
                      onClick={() => handleSelectDate(cell.iso)}
                      className={[
                        'h-9 rounded-xl text-xs tabular-nums flex items-center justify-center transition-all active:scale-95 cursor-pointer',
                        isSelected
                          ? 'bg-sage-mint text-white font-semibold shadow-xs'
                          : isToday
                            ? 'ring-1 ring-sage-mint/60 text-sage-mint font-semibold hover:bg-sage-mint/10'
                            : cell.inCurrentMonth
                              ? 'text-ink-light dark:text-ink-dark hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark font-medium'
                              : 'text-ink-muted-light/45 dark:text-ink-muted-dark/45 hover:bg-surface-muted-light/60 dark:hover:bg-surface-muted-dark/60',
                      ].join(' ')}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
