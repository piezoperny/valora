import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Bookmark, SlidersHorizontal, X } from 'lucide-react';
import type { QuickAddTemplate } from '../../../domain/quickAddMemory';
import type { Category } from '../../../types/models';
import { TabularAmount } from '../../ui';
import { getCategoryColor } from '../../ui/CategoryIcon';

export interface QuickAddTemplatesStripProps {
  templates: readonly QuickAddTemplate[];
  categories: readonly Category[];
  currency: string;
  privacyMask?: boolean;
  activeTemplateId?: string | null;
  onSelectTemplate: (template: QuickAddTemplate) => void;
  onReorderTemplate?: (id: string, direction: 'left' | 'right') => void;
  onDeleteTemplate?: (id: string) => void;
}

export const QuickAddTemplatesStrip: React.FC<QuickAddTemplatesStripProps> = ({
  templates,
  categories,
  currency,
  privacyMask = false,
  activeTemplateId = null,
  onSelectTemplate,
  onReorderTemplate,
  onDeleteTemplate,
}) => {
  const [managing, setManaging] = useState(false);

  if (templates.length === 0) return null;

  const canManage = Boolean(onReorderTemplate || onDeleteTemplate);

  const resolveColor = (tpl: QuickAddTemplate): string => {
    const matched = categories.find(
      (c) =>
        c.deleted_at_ms === null &&
        c.primary_name === tpl.primary_category &&
        c.type === (tpl.type === 'deposit' ? 'income' : 'expense'),
    );
    return getCategoryColor(tpl.primary_category, matched?.color_hex);
  };

  return (
    <div data-testid="quick-add-templates-strip" className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted-light dark:text-ink-muted-dark">
          <Bookmark className="w-3 h-3 text-sage-mint" />
          <span>Pinned templates</span>
        </span>
        {canManage && (
          <button
            type="button"
            data-testid="quick-add-templates-manage-toggle"
            onClick={() => setManaging((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-sage-mint hover:underline cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>{managing ? 'Done' : 'Manage'}</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {templates.map((tpl, idx) => {
          const color = resolveColor(tpl);
          const isSelected = activeTemplateId === tpl.id;
          return (
            <div
              key={tpl.id}
              data-testid={`quick-add-template-item-${tpl.id}`}
              className={[
                'inline-flex items-center gap-1 rounded-full border shrink-0 transition-all',
                isSelected
                  ? 'border-sage-mint bg-sage-mint/12 text-ink-light dark:text-ink-dark shadow-xs'
                  : 'border-black/[0.08] dark:border-white/[0.1] bg-surface-muted-light/70 dark:bg-surface-muted-dark/70 text-ink-light dark:text-ink-dark hover:border-sage-mint/50',
              ].join(' ')}
            >
              {managing && onReorderTemplate && (
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => onReorderTemplate(tpl.id, 'left')}
                  aria-label={`Move ${tpl.label} left`}
                  className="pl-2 pr-0.5 py-1.5 text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <ArrowLeft className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                data-testid={`quick-add-template-btn-${tpl.id}`}
                onClick={() => onSelectTemplate(tpl)}
                className={[
                  'inline-flex items-center gap-1.5 py-1.5 text-xs font-medium cursor-pointer',
                  managing ? 'px-1' : 'px-3',
                ].join(' ')}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: color }}
                />
                <span className="max-w-[130px] truncate">{tpl.label}</span>
                {tpl.amount !== null && (
                  <TabularAmount
                    amount={tpl.type === 'deposit' ? tpl.amount : -tpl.amount}
                    currency={currency}
                    privacyMask={privacyMask}
                    showSign={tpl.type === 'deposit'}
                    className="text-[11px] font-semibold text-ink-muted-light dark:text-ink-muted-dark"
                  />
                )}
              </button>

              {managing && onReorderTemplate && (
                <button
                  type="button"
                  disabled={idx === templates.length - 1}
                  onClick={() => onReorderTemplate(tpl.id, 'right')}
                  aria-label={`Move ${tpl.label} right`}
                  className="px-0.5 py-1.5 text-ink-muted-light dark:text-ink-muted-dark hover:text-ink-light dark:hover:text-ink-dark disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}

              {managing && onDeleteTemplate && (
                <button
                  type="button"
                  onClick={() => onDeleteTemplate(tpl.id)}
                  aria-label={`Delete ${tpl.label} template`}
                  className="pl-0.5 pr-2 py-1.5 text-coral hover:opacity-80 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
