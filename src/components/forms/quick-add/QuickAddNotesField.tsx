import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { QuickAddMemoryEntry } from '../../../domain/quickAddMemory';
import type { Category } from '../../../types/models';
import { getCategoryColor } from '../../ui/CategoryIcon';

export interface QuickAddNotesFieldProps {
  value: string;
  onChange: (next: string) => void;
  suggestions: readonly QuickAddMemoryEntry[];
  categories: readonly Category[];
  autoMatchedHint?: string | null;
  onSelectSuggestion: (entry: QuickAddMemoryEntry) => void;
}

export const QuickAddNotesField: React.FC<QuickAddNotesFieldProps> = ({
  value,
  onChange,
  suggestions,
  categories,
  autoMatchedHint = null,
  onSelectSuggestion,
}) => {
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const showPopover = focused && !dismissed && suggestions.length > 0;

  useEffect(() => {
    setActiveIndex(-1);
  }, [value, suggestions.length]);

  useEffect(() => {
    if (!focused) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [focused]);

  const resolveCategoryColor = (entry: QuickAddMemoryEntry): string => {
    const matched = categories.find(
      (c) =>
        c.deleted_at_ms === null &&
        c.primary_name === entry.primary_category &&
        c.type === (entry.type === 'deposit' ? 'income' : 'expense'),
    );
    return getCategoryColor(entry.primary_category, matched?.color_hex);
  };

  const applySuggestion = (entry: QuickAddMemoryEntry) => {
    onSelectSuggestion(entry);
    setDismissed(true);
    setFocused(false);
    setActiveIndex(-1);
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1">
        <label
          htmlFor="tx-notes-input"
          className="block text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark"
        >
          Notes
        </label>
        {autoMatchedHint && (
          <span
            data-testid="tx-notes-automatch-hint"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-sage-mint"
          >
            <Sparkles className="w-3 h-3" />
            <span>Matched {autoMatchedHint}</span>
          </span>
        )}
      </div>

      <input
        id="tx-notes-input"
        data-testid="tx-notes-input"
        type="text"
        autoComplete="off"
        placeholder="Merchant, description, or tag…"
        value={value}
        onFocus={() => {
          setFocused(true);
          setDismissed(false);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setDismissed(false);
        }}
        onKeyDown={(e) => {
          if (!showPopover) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prev) => (prev + 1) % suggestions.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prev) =>
              prev <= 0 ? suggestions.length - 1 : prev - 1,
            );
          } else if (e.key === 'Enter' && activeIndex >= 0 && activeIndex < suggestions.length) {
            e.preventDefault();
            applySuggestion(suggestions[activeIndex]);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setDismissed(true);
          }
        }}
        className="w-full rounded-2xl px-3.5 py-2.5 text-sm bg-surface-muted-light dark:bg-surface-muted-dark border border-black/[0.06] dark:border-white/[0.08] text-ink-light dark:text-ink-dark focus:outline-none focus:ring-2 focus:ring-sage-mint/40"
      />

      {showPopover && (
        <div
          role="listbox"
          aria-label="Recent note suggestions"
          data-testid="tx-notes-suggestions"
          className="mt-1.5 rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-surface-light dark:bg-surface-dark shadow-lg p-1.5 space-y-0.5"
        >
          {suggestions.map((entry, idx) => {
            const color = resolveCategoryColor(entry);
            const highlighted = idx === activeIndex;
            return (
              <button
                key={`${entry.type}:${entry.normalizedNote}`}
                type="button"
                role="option"
                aria-selected={highlighted}
                data-testid={`tx-note-suggestion-${idx}`}
                onMouseDown={(e) => {
                  // Prevent input blur before click registers
                  e.preventDefault();
                  applySuggestion(entry);
                }}
                className={[
                  'w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                  highlighted
                    ? 'bg-sage-mint/12 text-ink-light dark:text-ink-dark'
                    : 'hover:bg-surface-muted-light dark:hover:bg-surface-muted-dark text-ink-light dark:text-ink-dark',
                ].join(' ')}
              >
                <span className="font-medium truncate">{entry.note}</span>
                <span className="inline-flex items-center gap-1.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium bg-surface-muted-light dark:bg-surface-muted-dark text-ink-muted-light dark:text-ink-muted-dark">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="capitalize">
                    {entry.primary_category}
                    {entry.secondary_category ? ` · ${entry.secondary_category}` : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
