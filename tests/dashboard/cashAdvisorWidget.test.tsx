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
  it('renders investable surplus and runway on the realistic 12-month dataset', () => {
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
    expect(card.textContent).toContain('Ready to invest');
    expect(card.textContent).toContain('9 mo target');
    expect(card.textContent).toContain('€21,800'); // 4850 + 17500 - 550 card
    expect(card.textContent).toContain('−€550 cards');
  });

  it('opens inline Tune panel, updates runway & extra reserve, and persists via onSaveSetting', () => {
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
    expect(screen.getByTestId('cash-advisor-settings-panel')).toBeTruthy();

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
    expect(card.textContent).toContain('€••••');
    expect(card.textContent).toContain('•• mo / 9 mo');
    expect(card.textContent).not.toContain('€21,800');
  });
});
