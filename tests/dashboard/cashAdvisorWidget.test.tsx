// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CashAdvisorWidget } from '../../src/components/dashboard/CashAdvisorWidget';
import {
  CASH_ADVISOR_SETTING_KEY,
  parseCashAdvisorConfig,
} from '../../src/domain/cashAdvisor';
import { buildRealisticDataset } from '../fixtures/realisticDataset';

afterEach(() => {
  cleanup();
});

describe('CashAdvisorWidget', () => {
  it('renders rounded Invest verdict, emergency fund runway, and avg expense on the realistic 12-month dataset', () => {
    const data = buildRealisticDataset();
    render(
      <CashAdvisorWidget
        transactions={data.transactions}
        accounts={data.accounts}
        accountSnapshots={data.accountSnapshots}
        monthlySnapshots={data.monthlySnapshots}
        asOfYearMonth={data.activeYearMonth}
        currency="€"
      />,
    );

    const card = screen.getByTestId('widget-cash-advisor');
    expect(card.textContent).toContain('Cash & invest advisor');
    expect(screen.getByTestId('cash-advisor-verdict').textContent).toContain(
      'Invest',
    );
    expect(screen.getByTestId('cash-advisor-verdict').textContent).toContain(
      '€10,500',
    );
    expect(card.textContent).toContain('Emergency fund');
    const barLegend = screen.getByTestId('cash-advisor-bar-legend');
    expect(barLegend.textContent).toContain('Cash €21,800');
    expect(barLegend.textContent).toContain('Target €11,127');
    expect(card.textContent).toContain('Avg expense');
    expect(card.textContent).toContain('(12M)');
  });

  it('renders Retire verdict when liquid cash is below the emergency runway target', () => {
    const data = buildRealisticDataset();
    const lowCashSnapshots = data.accountSnapshots.map((s) =>
      s.account_id === 'acc-savings' ? { ...s, balance: 2000 } : s,
    );

    render(
      <CashAdvisorWidget
        transactions={data.transactions}
        accounts={data.accounts}
        accountSnapshots={lowCashSnapshots}
        monthlySnapshots={data.monthlySnapshots}
        asOfYearMonth={data.activeYearMonth}
        currency="€"
      />,
    );

    const verdict = screen.getByTestId('cash-advisor-verdict').textContent ?? '';
    expect(verdict).toContain('Retire');
    expect(verdict).toContain('€5,000');
  });

  it('opens inline Tune panel with exact cash/target recap and persists changes via onSaveSetting', () => {
    const data = buildRealisticDataset();
    const onSaveSetting = vi.fn();

    render(
      <CashAdvisorWidget
        transactions={data.transactions}
        accounts={data.accounts}
        accountSnapshots={data.accountSnapshots}
        monthlySnapshots={data.monthlySnapshots}
        asOfYearMonth={data.activeYearMonth}
        onSaveSetting={onSaveSetting}
        currency="€"
      />,
    );

    fireEvent.click(screen.getByTestId('cash-advisor-tune-btn'));
    const panel = screen.getByTestId('cash-advisor-settings-panel');
    expect(panel.textContent).toContain('€21,800');
    expect(panel.textContent).toContain('−€550 cards');

    // Click preset 12m
    fireEvent.click(screen.getByRole('button', { name: '12m' }));
    expect(screen.getByTestId('cash-advisor-runway-value').textContent).toBe('12 mo');
    expect(onSaveSetting).toHaveBeenCalled();
    const lastCall = onSaveSetting.mock.calls.at(-1)!;
    expect(lastCall[0]).toBe(CASH_ADVISOR_SETTING_KEY);
    expect(parseCashAdvisorConfig(lastCall[1]).targetRunwayMonths).toBe(12);

    // Switch to 6M window
    fireEvent.click(screen.getByRole('tab', { name: '6M' }));
    const after6m = onSaveSetting.mock.calls.at(-1)!;
    expect(parseCashAdvisorConfig(after6m[1]).expenseWindowMonths).toBe(6);

    // Set extra cash reserve
    const reserveInput = screen.getByLabelText(/Extra cash reserve/i);
    fireEvent.change(reserveInput, { target: { value: '3000' } });
    fireEvent.blur(reserveInput);
    const afterReserve = onSaveSetting.mock.calls.at(-1)!;
    expect(parseCashAdvisorConfig(afterReserve[1]).extraCashReserve).toBe(3000);
  });

  it('masks all currency amounts and current runway ratio when privacyMask is enabled', () => {
    const data = buildRealisticDataset();
    render(
      <CashAdvisorWidget
        transactions={data.transactions}
        accounts={data.accounts}
        accountSnapshots={data.accountSnapshots}
        monthlySnapshots={data.monthlySnapshots}
        asOfYearMonth={data.activeYearMonth}
        currency="€"
        privacyMask={true}
      />,
    );

    const card = screen.getByTestId('widget-cash-advisor');
    const barLegend = screen.getByTestId('cash-advisor-bar-legend');
    expect(card.textContent).toContain('€••••');
    expect(card.textContent).toContain('•• mo / 9 mo');
    expect(barLegend.textContent).toContain('Cash €••••');
    expect(barLegend.textContent).toContain('Target €••••');
    expect(card.textContent).not.toContain('€10,500');
    expect(card.textContent).not.toContain('€21,800');
  });
});
