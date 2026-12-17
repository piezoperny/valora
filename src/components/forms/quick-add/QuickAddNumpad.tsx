import React from 'react';
import { Delete } from 'lucide-react';

export const NUMPAD_KEYS = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '.',
  '0',
  '+',
  'BACK',
] as const;

export type NumpadKey = (typeof NUMPAD_KEYS)[number];

export interface QuickAddNumpadProps {
  onPress: (key: NumpadKey) => void;
}

export const QuickAddNumpad: React.FC<QuickAddNumpadProps> = ({ onPress }) => {
  return (
    <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
      {NUMPAD_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          onClick={() => onPress(key)}
          className={[
            'h-11 rounded-2xl bg-surface-light dark:bg-surface-dark border border-black/[0.06] dark:border-white/[0.08] text-base font-medium tabular-nums flex items-center justify-center active:scale-95 transition-transform cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.05]',
            key === '+' ? 'text-sage-mint font-bold' : '',
          ].join(' ')}
        >
          {key === 'BACK' ? <Delete className="w-4 h-4" /> : key}
        </button>
      ))}
    </div>
  );
};
