// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  BottomSheetOrModal,
  hasOpenModal,
  ScreenSkeleton,
} from '../../src/components/ui';
import { KeyboardShortcutsModal } from '../../src/components/ui/KeyboardShortcutsModal';
import { CashAdvisorWidget } from '../../src/components/dashboard/CashAdvisorWidget';
import { CategoriesWatchlistWidget } from '../../src/components/dashboard/CategoriesWatchlistWidget';
import { LatestTransactionsWidget } from '../../src/components/dashboard/LatestTransactionsWidget';
import { HomeScreen } from '../../src/screens/HomeScreen';
import { buildRealisticDataset } from '../fixtures/realisticDataset';

describe('Phase 9 — Cross-App Craft, Privacy Audit & Ergonomics', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('stacked BottomSheetOrModal closes only the topmost modal on Escape and tracks hasOpenModal()', () => {
    const onCloseBottom = vi.fn();
    const onCloseTop = vi.fn();

    expect(hasOpenModal()).toBe(false);

    const { rerender } = render(
      <>
        <BottomSheetOrModal open onClose={onCloseBottom} title="Bottom Modal">
          <button type="button">Bottom button</button>
        </BottomSheetOrModal>
        <BottomSheetOrModal open onClose={onCloseTop} title="Top Modal">
          <button type="button">Top button</button>
        </BottomSheetOrModal>
      </>,
    );

    expect(hasOpenModal()).toBe(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseTop).toHaveBeenCalledTimes(1);
    expect(onCloseBottom).not.toHaveBeenCalled();

    // After closing top modal, next Escape closes bottom modal
    rerender(
      <>
        <BottomSheetOrModal open onClose={onCloseBottom} title="Bottom Modal">
          <button type="button">Bottom button</button>
        </BottomSheetOrModal>
        <BottomSheetOrModal open={false} onClose={onCloseTop} title="Top Modal">
          <button type="button">Top button</button>
        </BottomSheetOrModal>
      </>,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseBottom).toHaveBeenCalledTimes(1);
  });

  it('CashAdvisorWidget locks Tune monetary inputs behind Reveal to edit when privacyMask is active', () => {
    const ds = buildRealisticDataset();
    render(
      <CashAdvisorWidget
        transactions={ds.transactions}
        accounts={ds.accounts}
        accountSnapshots={ds.accountSnapshots}
        monthlySnapshots={ds.monthlySnapshots}
        settings={{}}
        currency="€"
        privacyMask
        asOfYearMonth="2026-12"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Tune/i }));
    expect(screen.getByTestId('cash-advisor-reveal-btn')).toBeTruthy();
    expect(screen.queryByLabelText(/Monthly expense override/i)).toBeNull();

    fireEvent.click(screen.getByTestId('cash-advisor-reveal-btn'));
    expect(screen.getByLabelText(/Monthly expense override/i)).toBeTruthy();
  });

  it('CategoriesWatchlistWidget locks budget input behind Reveal to edit when privacyMask is active', () => {
    const ds = buildRealisticDataset();
    render(
      <CategoriesWatchlistWidget
        transactions={ds.transactions}
        categories={ds.categories}
        categoryBudgets={ds.categoryBudgets}
        period={{ mode: 'month', yearMonth: '2026-12', year: '2026' }}
        currency="€"
        privacyMask
      />,
    );

    fireEvent.click(screen.getByTestId('watch-category-btn'));
    expect(screen.getByTestId('watchlist-budget-reveal-btn')).toBeTruthy();
    expect(screen.queryByPlaceholderText(/Monthly budget/i)).toBeNull();

    fireEvent.click(screen.getByTestId('watchlist-budget-reveal-btn'));
    expect(screen.getByPlaceholderText(/Monthly budget/i)).toBeTruthy();
  });

  it('LatestTransactionsWidget rows are tap-to-edit and HomeScreen shows Today pill when stepped back', () => {
    const ds = buildRealisticDataset();
    const onEditTx = vi.fn();

    render(
      <LatestTransactionsWidget
        transactions={ds.transactions}
        categories={ds.categories}
        period={{ mode: 'month', yearMonth: '2026-12', year: '2026' }}
        currency="€"
        onEditTransaction={onEditTx}
      />,
    );

    const firstRow = screen.getByTestId('latest-tx-row-tx-2026-12-shop-refund');
    fireEvent.click(firstRow);
    expect(onEditTx).toHaveBeenCalledTimes(1);

    cleanup();

    render(
      <HomeScreen
        transactions={ds.transactions}
        categories={ds.categories}
        categoryBudgets={ds.categoryBudgets}
        accounts={ds.accounts}
        holdings={ds.holdings}
        monthlySnapshots={ds.monthlySnapshots}
        accountSnapshots={ds.accountSnapshots}
        holdingSnapshots={ds.holdingSnapshots}
        settings={{ currency_symbol: '€' }}
      />,
    );

    expect(screen.queryByTestId('home-period-today-btn')).toBeNull();
    fireEvent.click(screen.getByLabelText('Previous period'));
    expect(screen.getByTestId('home-period-today-btn')).toBeTruthy();

    fireEvent.click(screen.getByTestId('home-period-today-btn'));
    expect(screen.queryByTestId('home-period-today-btn')).toBeNull();
  });

  it('renders ScreenSkeleton and KeyboardShortcutsModal cleanly', () => {
    render(
      <>
        <ScreenSkeleton />
        <KeyboardShortcutsModal open onClose={vi.fn()} />
      </>,
    );
    expect(screen.getByTestId('screen-skeleton')).toBeTruthy();
    expect(screen.getByTestId('keyboard-shortcuts-modal')).toBeTruthy();
    expect(screen.getByText('Toggle Privacy Mode')).toBeTruthy();
  });
});
