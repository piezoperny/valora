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
  if (!Number.isFinite(amount)) {
    return {
      sign: '',
      integerPart: '—',
      decimalPart: '',
      formatted: '—',
    };
  }

  const decimals = options?.decimals ?? 2;
  const factor = 10 ** decimals;
  const rawRounded = Math.round(amount * factor) / factor;
  const rounded = rawRounded === 0 ? 0 : rawRounded;
  const sign = rounded < 0 ? '-' : rounded > 0 ? '+' : '';
  const abs = Math.abs(rounded);

  if (options?.compact && abs >= 1000) {
    if (abs >= 1_000_000) {
      const mVal = abs / 1_000_000;
      const formatted =
        mVal >= 100
          ? `${Math.round(mVal)}M`
          : `${mVal.toFixed(1).replace(/\.0$/, '')}M`;
      return { sign, integerPart: formatted, decimalPart: '', formatted };
    }
    const kVal = abs / 1000;
    if (Math.round(kVal) >= 1000) {
      return { sign, integerPart: '1M', decimalPart: '', formatted: '1M' };
    }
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
  mutedDecimals = true,
  compact = false,
  privacyMask = false,
  className = '',
  ...rest
}) => {
  if (privacyMask) {
    return (
      <span
        className={['tabular-nums font-medium tracking-[-0.015em] normal-case', className]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      >
        {currency}••••
      </span>
    );
  }

  if (!Number.isFinite(amount)) {
    return (
      <span
        className={['tabular-nums font-medium tracking-[-0.015em] normal-case', className]
          .filter(Boolean)
          .join(' ')}
        data-sign=""
        {...rest}
      >
        —
      </span>
    );
  }

  const { sign, integerPart, decimalPart } = formatAmountParts(amount, {
    decimals,
    compact,
  });

  const displaySign =
    sign === '-' ? '-' : showSign && sign === '+' ? '+' : '';

  const colorClass = colorize
    ? sign === '+'
      ? 'text-pine-text'
      : sign === '-'
        ? 'text-coral'
        : ''
    : '';

  return (
    <span
      className={['tabular-nums font-medium tracking-[-0.015em] normal-case', colorClass, className]
        .filter(Boolean)
        .join(' ')}
      data-sign={sign}
      {...rest}
    >
      {displaySign}
      {currency}
      {integerPart}
      {decimalPart ? (
        <span className={mutedDecimals ? 'opacity-50 font-medium' : ''}>{decimalPart}</span>
      ) : null}
    </span>
  );
};
