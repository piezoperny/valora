// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SnapshotsMatrixScreen } from '../../src/screens/SnapshotsMatrixScreen';
import type {
  Account,
  AccountSnapshot,
  Holding,
  HoldingSnapshot,
  HoldingTrade,
  MonthlySnapshot,
} from '../../src/types/models';

afterEach(() => {
  cleanup();
});

const CURRENT_YEAR = new Date().getFullYear();
const CURRENT_MONTH = new Date().getMonth() + 1;
const CURRENT_YM = `${CURRENT_YEAR}-${String(CURRENT_MONTH).padStart(2, '0')}`;

function makeAccount(id: string, name: string, overrides: Partial<Account> = {}): Account {
  return {
    id,
    name,
    group_type: 'cash_liquidity',
    country_code: 'IT',
    currency: 'EUR',
    is_liability: 0,
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeHolding(id: string, symbol: string, overrides: Partial<Holding> = {}): Holding {
  return {
    id,
    symbol,
    quote_ticker: symbol,
    exchange_label: 'XETRA',
    name: `${symbol} ETF`,
    asset_class: 'etf',
    portfolio_group: 'Core Portfolio',
    currency: 'EUR',
    metadata_json: '{}',
    sort_order: 0,
    is_archived: 0,
    updated_at_ms: 1000,
    deleted_at_ms: null,
    ...overrides,
  };
}

function makeAccSnap(yearMonth: string, accountId: string, balance: number): AccountSnapshot {
  return {
    id: `${yearMonth}:${accountId}`,
    year_month: yearMonth,
    account_id: accountId,
    balance,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeHoldingSnap(
  yearMonth: string,
  holdingId: string,
  shares: number,
  unitPrice: number,
): HoldingSnapshot {
  return {
    id: `${yearMonth}:${holdingId}`,
    year_month: yearMonth,
    holding_id: holdingId,
    shares,
    unit_price: unitPrice,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeTrade(
  id: string,
  holdingId: string,
  date: string,
  type: 'buy' | 'sell',
  shares: number,
  unitPrice: number,
): HoldingTrade {
  return {
    id,
    holding_id: holdingId,
    date,
    type,
    shares,
    unit_price: unitPrice,
    fees: 0,
    notes: '',
    created_at_ms: 1000,
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

function makeMonthly(yearMonth: string): MonthlySnapshot {
  return {
    id: yearMonth,
    year_month: yearMonth,
    override_income: null,
    override_expenses: null,
    notes: '',
    updated_at_ms: 1000,
    deleted_at_ms: null,
  };
}

describe('SnapshotsMatrixScreen M2b overhaul', () => {
  it('defaults to single current-month column, expands to rolling 6 months, and supports Full Year', () => {
    const acc = makeAccount('acc-1', 'Main Bank');
    render(
      <SnapshotsMatrixScreen
        accounts={[acc]}
        holdings={[]}
        monthlySnapshots={[makeMonthly(CURRENT_YM)]}
        accountSnapshots={[makeAccSnap(CURRENT_YM, acc.id, 1000)]}
        transactions={[]}
        onSaveAccountSnapshot={vi.fn()}
        onSaveEtfSnapshot={vi.fn()}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    const desktopMatrix = screen.getByTestId('desktop-year-matrix');
    const table = within(desktopMatrix).getByRole('table');
    // Starts with 1 month column (current month)
    expect(within(desktopMatrix).getByTestId('snapshots-expand-6m-btn').textContent).toContain(
      'Expand last 6 months',
    );
    expect(within(table).getAllByTestId(new RegExp(`^acc-cell-${acc.id}-`))).toHaveLength(1);

    // Click Expand last 6 months -> 6 rolling columns
    fireEvent.click(within(desktopMatrix).getByTestId('snapshots-expand-6m-btn'));
    expect(within(desktopMatrix).getByTestId('snapshots-expand-6m-btn').textContent).toContain(
      'Collapse to current month',
    );
    expect(within(table).getAllByTestId(new RegExp(`^acc-cell-${acc.id}-`))).toHaveLength(6);

    // Switch to Full Year: Jan..Dec (plus prior Dec = 13 columns)
    fireEvent.click(within(desktopMatrix).getByTestId('snapshots-full-year-btn'));
    expect(within(table).getByText('Jan')).toBeTruthy();
    expect(within(table).getByText('Dec')).toBeTruthy();

    // Switching to a past year auto-selects FULL_YEAR
    fireEvent.click(within(desktopMatrix).getByRole('button', { name: String(CURRENT_YEAR - 1) }));
    expect(
      within(desktopMatrix).getByTestId('snapshots-full-year-btn').getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('empty + cell never saves 0 on blur/Escape, and clearing an existing cell calls onDeleteAccountSnapshot', () => {
    const onSaveAccountSnapshot = vi.fn();
    const onDeleteAccountSnapshot = vi.fn();
    const acc = makeAccount('acc-1', 'Main Bank');
    const existingYm = CURRENT_MONTH >= 7 ? `${CURRENT_YEAR}-07` : `${CURRENT_YEAR}-01`;
    const emptyYm = CURRENT_MONTH >= 7 ? `${CURRENT_YEAR}-08` : `${CURRENT_YEAR}-02`;

    render(
      <SnapshotsMatrixScreen
        accounts={[acc]}
        holdings={[]}
        monthlySnapshots={[makeMonthly(existingYm)]}
        accountSnapshots={[makeAccSnap(existingYm, acc.id, 2500)]}
        transactions={[]}
        onSaveAccountSnapshot={onSaveAccountSnapshot}
        onDeleteAccountSnapshot={onDeleteAccountSnapshot}
        onSaveEtfSnapshot={vi.fn()}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    // Expand to Full Year so both existingYm and emptyYm are visible
    fireEvent.click(screen.getByTestId('snapshots-full-year-btn'));

    // Click empty + cell: input is '' with placeholder="0", blurring does NOT save
    const emptyCell = screen.getByTestId(`acc-cell-${acc.id}-${emptyYm}`);
    fireEvent.click(emptyCell);
    const emptyInput = within(emptyCell).getByPlaceholderText('0') as HTMLInputElement;
    expect(emptyInput.value).toBe('');
    fireEvent.blur(emptyInput);
    expect(onSaveAccountSnapshot).not.toHaveBeenCalled();
    expect(onDeleteAccountSnapshot).not.toHaveBeenCalled();

    // Click existing cell, clear to '', blur -> calls onDeleteAccountSnapshot
    const existingCell = screen.getByTestId(`acc-cell-${acc.id}-${existingYm}`);
    fireEvent.click(existingCell);
    const existingInput = within(existingCell).getByPlaceholderText('0') as HTMLInputElement;
    expect(existingInput.value).toBe('2500');
    fireEvent.change(existingInput, { target: { value: '' } });
    fireEvent.blur(existingInput);
    expect(onDeleteAccountSnapshot).toHaveBeenCalledWith(existingYm, acc.id);
    expect(onSaveAccountSnapshot).not.toHaveBeenCalled();
  });

  it('renders Archive lifecycle button on account rows, muted — cells outside active range, and auto-hides future accounts in past years', () => {
    const pastYear = CURRENT_YEAR - 1;
    const oldAcc = makeAccount('acc-old', 'Legacy Bank', {
      metadata_json: JSON.stringify({
        activeFromYm: `${pastYear}-01`,
        retiredAfterYm: `${pastYear}-06`,
      }),
    });
    const futureAcc = makeAccount('acc-future', 'New 2026 Bank');
    const futureSnapYm = `${CURRENT_YEAR}-03`;

    render(
      <SnapshotsMatrixScreen
        accounts={[oldAcc, futureAcc]}
        holdings={[]}
        monthlySnapshots={[makeMonthly(`${pastYear}-02`), makeMonthly(futureSnapYm)]}
        accountSnapshots={[
          makeAccSnap(`${pastYear}-02`, oldAcc.id, 500),
          makeAccSnap(futureSnapYm, futureAcc.id, 1200),
        ]}
        transactions={[]}
        onSaveAccountSnapshot={vi.fn()}
        onSaveEtfSnapshot={vi.fn()}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
        onUpdateAccountMetadata={vi.fn()}
      />,
    );

    const desktopMatrix = screen.getByTestId('desktop-year-matrix');
    // Archive button is present on account row in current year
    const archiveBtn = within(desktopMatrix).getByTestId(`retire-account-${futureAcc.id}`);
    fireEvent.click(archiveBtn);
    expect(screen.getByText(`Lifecycle · ${futureAcc.name}`)).toBeTruthy();
    // lastSnapshotYm quick-fill button is passed to RetireEntityModal
    expect(
      screen.getByText(`End of last snapshot month (${futureSnapYm})`),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Switch to pastYear: futureAcc has earliest snapshot in CURRENT_YEAR so it is auto-hidden
    fireEvent.click(within(desktopMatrix).getByRole('button', { name: String(pastYear) }));
    expect(within(desktopMatrix).queryByTestId(`retire-account-${futureAcc.id}`)).toBeNull();
    expect(within(desktopMatrix).getByText('Show hidden / retired (1)')).toBeTruthy();

    // oldAcc is retired after pastYear-06, so pastYear-07 cell is muted '—' (no acc-cell testid)
    expect(within(desktopMatrix).queryByTestId(`acc-cell-${oldAcc.id}-${pastYear}-07`)).toBeNull();

    // Clicking Show hidden / retired reveals futureAcc
    fireEvent.click(screen.getByTestId('toggle-show-retired'));
    expect(within(desktopMatrix).getByText('Showing hidden / retired (1)')).toBeTruthy();
    expect(within(desktopMatrix).getByTestId(`retire-account-${futureAcc.id}`)).toBeTruthy();
  });

  it('renders Shares as read-only for trade-tracked holdings and saves trade-derived shares', () => {
    const onSaveEtfSnapshot = vi.fn();
    const holding = makeHolding('etf-1', 'VWCE');
    const targetYm = CURRENT_MONTH >= 7 ? `${CURRENT_YEAR}-07` : `${CURRENT_YEAR}-01`;
    const trade = makeTrade('tr-1', holding.id, `${CURRENT_YEAR}-01-10`, 'buy', 15, 100);

    render(
      <SnapshotsMatrixScreen
        accounts={[]}
        holdings={[holding]}
        monthlySnapshots={[makeMonthly(targetYm)]}
        accountSnapshots={[]}
        holdingSnapshots={[makeHoldingSnap(targetYm, holding.id, 10, 110)]}
        holdingTrades={[trade]}
        transactions={[]}
        onSaveAccountSnapshot={vi.fn()}
        onSaveEtfSnapshot={onSaveEtfSnapshot}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    // Mobile check-in also marks Shares disabled with helper text
    const mobileSection = screen.getByTestId('mobile-monthly-checkin');
    expect(within(mobileSection).getByText('Auto from Portfolio trades')).toBeTruthy();

    // Expand to Full Year so targetYm is visible in the desktop matrix
    fireEvent.click(screen.getByTestId('snapshots-full-year-btn'));

    // Desktop holding cell modal shows trade-derived shares (15) as disabled and allows editing Unit Price
    const cell = screen.getByTestId(`holding-cell-${holding.id}-${targetYm}`);
    fireEvent.click(cell);

    const dialog = screen.getByRole('dialog');
    const inputs = within(dialog).getAllByRole('spinbutton') as HTMLInputElement[];
    expect(inputs).toHaveLength(2);
    const [sharesInput, priceInput] = inputs;
    expect(sharesInput.disabled).toBe(true);
    expect(sharesInput.value).toBe('15');
    expect(priceInput.disabled).toBe(false);

    fireEvent.change(priceInput, { target: { value: '120' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Position' }));

    expect(onSaveEtfSnapshot).toHaveBeenCalledWith(targetYm, holding.id, 15, 120, 1800);
  });

  it('rounds floating-point noise in auto-computed ETF shares cleanly', () => {
    const holding = makeHolding('etf-swrd', 'SWRD');
    const trade = makeTrade('tr-fp', holding.id, `${CURRENT_YEAR}-01-10`, 'buy', 35.23080999999999, 46.92);

    render(
      <SnapshotsMatrixScreen
        accounts={[]}
        holdings={[holding]}
        monthlySnapshots={[makeMonthly(CURRENT_YM)]}
        accountSnapshots={[]}
        holdingSnapshots={[makeHoldingSnap(CURRENT_YM, holding.id, 35.23080999999999, 46.92)]}
        holdingTrades={[trade]}
        transactions={[]}
        onSaveAccountSnapshot={vi.fn()}
        onSaveEtfSnapshot={vi.fn()}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    const mobileSection = screen.getByTestId('mobile-monthly-checkin');
    const shareInput = within(mobileSection).getByDisplayValue('35.23081') as HTMLInputElement;
    expect(shareInput.disabled).toBe(true);
  });

  it('locks desktop inline cells and hides mobile check-in inputs when privacyMask is active', () => {
    const onDisablePrivacyMask = vi.fn();
    const acc = makeAccount('acc-priv', 'Secret Vault');

    render(
      <SnapshotsMatrixScreen
        accounts={[acc]}
        holdings={[]}
        monthlySnapshots={[makeMonthly(CURRENT_YM)]}
        accountSnapshots={[makeAccSnap(CURRENT_YM, acc.id, 12345)]}
        transactions={[]}
        privacyMask={true}
        onDisablePrivacyMask={onDisablePrivacyMask}
        onSaveAccountSnapshot={vi.fn()}
        onSaveEtfSnapshot={vi.fn()}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    // Privacy banner with one-click Reveal to edit is shown
    const banner = screen.getByTestId('snapshots-privacy-lock-banner');
    fireEvent.click(within(banner).getByRole('button', { name: 'Reveal to edit' }));
    expect(onDisablePrivacyMask).toHaveBeenCalledTimes(1);

    // Clicking a masked desktop cell does NOT open a raw numeric input
    const desktopCell = screen.getByTestId(`acc-cell-${acc.id}-${CURRENT_YM}`);
    fireEvent.click(desktopCell);
    expect(within(desktopCell).queryByRole('spinbutton')).toBeNull();

    // Mobile check-in does NOT leak raw balance 12345 in any input
    const mobileSection = screen.getByTestId('mobile-monthly-checkin');
    expect(within(mobileSection).queryByDisplayValue('12345')).toBeNull();
  });

  it('skips no-op saves on unchanged desktop cell blur and preserves dirty mobile draft across snapshot reloads', () => {
    const onSaveAccountSnapshot = vi.fn();
    const acc = makeAccount('acc-noop', 'Checking');
    const initialSnap = makeAccSnap(CURRENT_YM, acc.id, 5000);

    const { rerender } = render(
      <SnapshotsMatrixScreen
        accounts={[acc]}
        holdings={[]}
        monthlySnapshots={[makeMonthly(CURRENT_YM)]}
        accountSnapshots={[initialSnap]}
        transactions={[]}
        onSaveAccountSnapshot={onSaveAccountSnapshot}
        onSaveEtfSnapshot={vi.fn()}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    // Focus and blur an unchanged desktop cell -> no SQLite write
    const cell = screen.getByTestId(`acc-cell-${acc.id}-${CURRENT_YM}`);
    fireEvent.click(cell);
    const input = within(cell).getByPlaceholderText('0') as HTMLInputElement;
    expect(input.value).toBe('5000');
    fireEvent.blur(input);
    expect(onSaveAccountSnapshot).not.toHaveBeenCalled();

    // Edit mobile check-in draft, then simulate background snapshot array refresh -> draft preserved
    const mobileSection = screen.getByTestId('mobile-monthly-checkin');
    const mobileInput = within(mobileSection).getByDisplayValue('5000') as HTMLInputElement;
    fireEvent.change(mobileInput, { target: { value: '6250' } });
    expect(mobileInput.value).toBe('6250');

    rerender(
      <SnapshotsMatrixScreen
        accounts={[acc]}
        holdings={[]}
        monthlySnapshots={[makeMonthly(CURRENT_YM)]}
        accountSnapshots={[{ ...initialSnap }]}
        transactions={[]}
        onSaveAccountSnapshot={onSaveAccountSnapshot}
        onSaveEtfSnapshot={vi.fn()}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    expect((within(mobileSection).getByDisplayValue('6250') as HTMLInputElement).value).toBe('6250');
  });

  it('shows dismissible MonthlyCheckInBanner when month is incomplete, opens GuidedCheckInModal with status badges, evaluates expressions, and saves atomically', async () => {
    localStorage.removeItem('valora_checkin_dismissed_ym');
    const onSaveBatchCheckIn = vi.fn().mockResolvedValue(undefined);
    const acc1 = makeAccount('acc-1', 'Main Bank');
    const acc2 = makeAccount('acc-2', 'Savings');
    const prevYm =
      CURRENT_MONTH === 1
        ? `${CURRENT_YEAR - 1}-12`
        : `${CURRENT_YEAR}-${String(CURRENT_MONTH - 1).padStart(2, '0')}`;

    render(
      <SnapshotsMatrixScreen
        accounts={[acc1, acc2]}
        holdings={[]}
        monthlySnapshots={[makeMonthly(prevYm), makeMonthly(CURRENT_YM)]}
        accountSnapshots={[
          makeAccSnap(prevYm, acc1.id, 3000),
          makeAccSnap(prevYm, acc2.id, 5000),
          makeAccSnap(CURRENT_YM, acc1.id, 3500),
        ]}
        transactions={[]}
        onSaveAccountSnapshot={vi.fn()}
        onSaveEtfSnapshot={vi.fn()}
        onSaveBatchCheckIn={onSaveBatchCheckIn}
        onAddAccount={vi.fn()}
        onAddEtf={vi.fn()}
      />,
    );

    // Banner shows "1 of 2 updated"
    const banner = screen.getByTestId('monthly-checkin-banner');
    expect(within(banner).getByTestId('monthly-checkin-progress-text').textContent).toContain(
      '1 of 2 updated',
    );

    // Click Start check-in -> opens GuidedCheckInModal
    fireEvent.click(within(banner).getByTestId('monthly-checkin-start-btn'));
    expect(screen.getByTestId('guided-checkin-live-summary')).toBeTruthy();
    expect(screen.getByTestId(`checkin-acc-row-${acc1.id}`).textContent).toContain('Updated');
    expect(screen.getByTestId(`checkin-acc-row-${acc2.id}`).textContent).toContain('Carried from');

    // Type an arithmetic expression in Savings and press Enter -> evaluates to 5450
    const acc1Input = screen.getByTestId(`checkin-acc-input-${acc1.id}`) as HTMLInputElement;
    const acc2Input = screen.getByTestId(`checkin-acc-input-${acc2.id}`) as HTMLInputElement;
    fireEvent.keyDown(acc1Input, { key: 'Enter' });
    expect(document.activeElement).toBe(acc2Input);

    fireEvent.change(acc2Input, { target: { value: '5000+450' } });
    fireEvent.blur(acc2Input);
    expect(acc2Input.value).toBe('5450');

    // Save commits all active accounts atomically
    fireEvent.click(screen.getByTestId('guided-checkin-save-btn'));
    expect(onSaveBatchCheckIn).toHaveBeenCalledWith({
      yearMonth: CURRENT_YM,
      accounts: [
        { accountId: acc1.id, balance: 3500 },
        { accountId: acc2.id, balance: 5450 },
      ],
      etfs: [],
    });

    // Dismissing banner hides it for this month
    fireEvent.click(screen.getByTestId('monthly-checkin-dismiss-btn'));
    expect(screen.queryByTestId('monthly-checkin-banner')).toBeNull();
    expect(localStorage.getItem('valora_checkin_dismissed_ym')).toBe(CURRENT_YM);
    localStorage.removeItem('valora_checkin_dismissed_ym');
  });
});
