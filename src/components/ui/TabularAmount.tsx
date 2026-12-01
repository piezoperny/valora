import React from 'react';

export interface TabularAmountProps
  extends React.HTMLAttributes<HTMLSpanElement> {
  amount: number;
  currency?: string;
  decimals?: number;
  showSign?: boolean;
  colorize?: boolean;
  mutedDecimals?: boolean;
  compact?: boolean;
  privacyMask?: boolean;
}

export function formatAmountParts(
  amount: number,
  options?: {
    decimals?: number;
    compact?: boolean;
  },
): { sign: string; integerPart: string; decimalPart: string; formatted: string } {
  const decimals = options?.decimals ?? 2;
  const sign = amount < 0 ? '-' : amount > 0 ? '+' : '';
  const abs = Math.abs(amount);

  if (options?.compact && abs >= 1000) {
    const kVal = abs / 1000;
    const formatted =
      kVal >= 100
        ? `${Math.round(kVal)}k`
        : `${kVal.toFixed(1).replace(/\.0$/, '')}k`;
    return { sign, integerPart: formatted, decimalPart: '', formatted };
  }

  const fixed = abs.toFixed(decimals);
  const [intRaw, decRaw] = fixed.split('.');
  const integerPart = Number(intRaw).toLocaleString('en-US');
  const decimalPart = decimals > 0 ? `.${decRaw}` : '';
  return {
    sign,
    integerPart,
    decimalPart,
    formatted: `${integerPart}${decimalPart}`,
  };
}

export const TabularAmount: React.FC<TabularAmountProps> = ({
  amount,
  currency = '€',
  decimals = 2,
  showSign = false,
  colorize = false,
  mutedDecimals = false,
  compact = false,
  privacyMask = false,
  className = '',
  ...rest
}) => {
  if (privacyMask) {
    return (
      <span
        className={['tabular-nums font-medium tracking-tight', className]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      >
        {currency}••••
      </span>
    );
  }

  const { sign, integerPart, decimalPart } = formatAmountParts(amount, {
    decimals,
    compact,
  });

  const displaySign =
    amount < 0 ? '-' : showSign && amount > 0 ? '+' : '';

  const colorClass = colorize
    ? amount > 0
      ? 'text-sage-mint'
      : amount < 0
        ? 'text-coral'
        : ''
    : '';

  return (
    <span
      className={['tabular-nums font-medium tracking-tight', colorClass, className]
        .filter(Boolean)
        .join(' ')}
      data-sign={sign}
      {...rest}
    >
      {displaySign}
      {currency}
      {integerPart}
      {decimalPart ? (
        <span className={mutedDecimals ? 'opacity-55' : ''}>{decimalPart}</span>
      ) : null}
    </span>
  );
};
