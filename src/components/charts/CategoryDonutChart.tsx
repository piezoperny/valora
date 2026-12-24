import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { PrimaryCategoryBreakdown } from '../../domain/analytics';
import { TabularAmount } from '../ui/TabularAmount';

export interface CategoryDonutChartProps {
  categories: readonly PrimaryCategoryBreakdown[];
  totalExpenses: number;
  selectedCategory?: string | null;
  onSelectCategory?: (category: string | null) => void;
  onDrillDownCategory?: (category: string) => void;
  currency?: string;
  privacyMask?: boolean;
  size?: number;
  className?: string;
}

const PASTEL_PALETTE = [
  '#2D7A59', // botanical pine
  '#6089A8', // slate-blue
  '#E57373', // coral
  '#E6A23C', // warm amber
  '#7CC6FE', // sky pastel
  '#B39DDB', // soft violet
  '#F48FB1', // rose pastel
  '#80CBC4', // teal mint
  '#FFAB91', // peach
  '#A5D6A7', // light sage
  '#90CAF9', // periwinkle
  '#CE93D8', // orchid
];

export const CategoryDonutChart: React.FC<CategoryDonutChartProps> = ({
  categories,
  totalExpenses,
  selectedCategory: controlledSelected,
  onSelectCategory,
  onDrillDownCategory,
  currency = '€',
  privacyMask = false,
  size = 210,
  className = '',
}) => {
  const [internalSelected, setInternalSelected] = useState<string | null>(null);
  const selected =
    controlledSelected !== undefined ? controlledSelected : internalSelected;

  const handleSelect = (cat: string) => {
    const next = selected === cat ? null : cat;
    setInternalSelected(next);
    onSelectCategory?.(next);
  };

  const segments = useMemo(() => {
    if (totalExpenses <= 0 || categories.length === 0) return [];
    const radius = 76;
    const circumference = 2 * Math.PI * radius;
    const gapPx = categories.length <= 1 ? 0 : 2;
    let cumulativeFraction = 0;

    return categories.map((cat, idx) => {
      const fraction = Math.max(0, cat.amount / totalExpenses);
      const rawLen = fraction * circumference;
      const dashLength =
        fraction >= 0.999
          ? circumference
          : fraction > 0
            ? Math.max(2, rawLen - gapPx)
            : 0;
      const dashOffset = -cumulativeFraction * circumference;
      cumulativeFraction += fraction;

      return {
        cat,
        color: PASTEL_PALETTE[idx % PASTEL_PALETTE.length],
        radius,
        circumference,
        dashArray: `${dashLength.toFixed(2)} ${circumference.toFixed(2)}`,
        dashOffset: dashOffset.toFixed(2),
      };
    });
  }, [categories, totalExpenses]);

  const activeItem = selected
    ? categories.find((c) => c.primaryCategory === selected) ?? null
    : null;

  return (
    <div
      className={['flex flex-col items-center gap-4', className]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        className="relative flex items-center justify-center"
        style={{ width: size, height: size }}
      >
        <svg
          viewBox="0 0 200 200"
          className="w-full h-full -rotate-90"
          role="img"
          aria-label="Expenses category donut chart"
        >
          {/* Empty track */}
          <circle
            cx={100}
            cy={100}
            r={76}
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.07}
            strokeWidth={22}
          />
          {segments.map((seg) => {
            const isSelected = selected === seg.cat.primaryCategory;
            const isDimmed = selected !== null && !isSelected;
            return (
              <circle
                key={seg.cat.primaryCategory}
                cx={100}
                cy={100}
                r={seg.radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isSelected ? 26 : 22}
                strokeDasharray={seg.dashArray}
                strokeDashoffset={seg.dashOffset}
                strokeLinecap="butt"
                opacity={isDimmed ? 0.35 : 1}
                className="transition-all duration-200 cursor-pointer"
                onClick={() => handleSelect(seg.cat.primaryCategory)}
              />
            );
          })}
        </svg>

        {/* Center Summary */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none">
          <span className="text-[11px] tracking-wide text-ink-muted-light dark:text-ink-muted-dark truncate max-w-[110px]">
            {activeItem ? activeItem.primaryCategory : 'Total Spent'}
          </span>
          {privacyMask ? (
            <span className="text-lg font-bold text-ink-light dark:text-ink-dark mt-0.5 tabular-nums">
              {currency}••••
            </span>
          ) : (
            <TabularAmount
              amount={activeItem ? activeItem.amount : totalExpenses}
              currency={currency}
              decimals={0}
              className="text-lg font-bold text-ink-light dark:text-ink-dark mt-0.5"
            />
          )}
          {activeItem ? (
            <span className="text-xs font-medium text-sage-mint dark:text-[#4EB889] tabular-nums">
              {activeItem.percentage.toFixed(1)}%
            </span>
          ) : null}
        </div>
      </div>

      {activeItem && onDrillDownCategory && (
        <button
          type="button"
          data-testid="donut-drilldown-btn"
          onClick={() => onDrillDownCategory(activeItem.primaryCategory)}
          className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold bg-sage-mint/15 text-sage-mint hover:bg-sage-mint/25 transition-colors cursor-pointer"
        >
          <span>View {activeItem.primaryCategory} transactions</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Interactive Legend Pills */}
      {segments.length > 0 ? (
        <div className="flex flex-wrap justify-center gap-1.5">
          {segments.slice(0, 8).map((seg) => {
            const isSelected = selected === seg.cat.primaryCategory;
            return (
              <button
                key={seg.cat.primaryCategory}
                type="button"
                onClick={() => handleSelect(seg.cat.primaryCategory)}
                className={[
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-all cursor-pointer border',
                  isSelected
                    ? 'border-ink-light/30 dark:border-ink-dark/40 bg-surface-muted-light dark:bg-surface-muted-dark font-semibold'
                    : 'border-black/[0.06] dark:border-white/[0.08] hover:bg-surface-muted-light/60 dark:hover:bg-surface-muted-dark/60',
                ].join(' ')}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="capitalize">{seg.cat.primaryCategory}</span>
                <span className="text-ink-muted-light dark:text-ink-muted-dark tabular-nums">
                  {seg.cat.percentage.toFixed(0)}%
                </span>
              </button>
            );
          })}
          {segments.length > 8 ? (
            <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs text-ink-muted-light dark:text-ink-muted-dark border border-black/[0.06] dark:border-white/[0.08]">
              +{segments.length - 8} more
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
