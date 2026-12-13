// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  BottomSheetOrModal,
  FilterChip,
  TabularAmount,
  ValoraLogo,
  formatAmountParts,
} from '../../src/components/ui';

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('TabularAmount', () => {
  it('guards non-finite numbers (NaN, Infinity, -Infinity) with em-dash', () => {
    expect(formatAmountParts(Number.NaN).formatted).toBe('—');
    expect(formatAmountParts(Number.POSITIVE_INFINITY).formatted).toBe('—');

    const { rerender } = render(<TabularAmount amount={Number.NaN} data-testid="amt" />);
    expect(screen.getByTestId('amt').textContent).toBe('—');

    rerender(<TabularAmount amount={Number.NEGATIVE_INFINITY} data-testid="amt" />);
    expect(screen.getByTestId('amt').textContent).toBe('—');
  });

  it('computes sign from the rounded value so -0.001 does not render -€0.00', () => {
    const { rerender } = render(
      <TabularAmount amount={-0.001} decimals={2} showSign colorize data-testid="amt" />,
    );
    const el = screen.getByTestId('amt');
    expect(el.textContent).toBe('€0.00');
    expect(el.getAttribute('data-sign')).toBe('');
    expect(el.className).not.toContain('text-coral');

    rerender(<TabularAmount amount={0.001} decimals={2} showSign colorize data-testid="amt" />);
    expect(screen.getByTestId('amt').textContent).toBe('€0.00');
    expect(screen.getByTestId('amt').className).not.toContain('text-pine-text');
  });

  it('supports M suffix in compact mode and accessible pine-text colorize token', () => {
    render(
      <>
        <TabularAmount amount={1_500_000} compact colorize showSign data-testid="m" />
        <TabularAmount amount={999_990} compact data-testid="m-round" />
        <TabularAmount amount={-12_500} compact colorize data-testid="k" />
      </>,
    );
    const mEl = screen.getByTestId('m');
    expect(mEl.textContent).toBe('+€1.5M');
    expect(mEl.className).toContain('text-pine-text');
    expect(screen.getByTestId('m-round').textContent).toBe('€1M');
    expect(screen.getByTestId('k').textContent).toBe('-€12.5k');
    expect(screen.getByTestId('k').className).toContain('text-coral');
  });
});

describe('FilterChip', () => {
  it('renders a single button without onRemove and sibling buttons with onRemove', () => {
    const onSelect = vi.fn();
    const onRemove = vi.fn();

    const { container, rerender } = render(
      <FilterChip label="Groceries" selected count={4} onClick={onSelect} />,
    );
    expect(container.querySelectorAll('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Groceries/i }).getAttribute('aria-pressed')).toBe('true');

    rerender(
      <FilterChip label="Groceries" selected count={4} onClick={onSelect} onRemove={onRemove} />,
    );
    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    // Ensure no button is nested inside another button
    buttons.forEach((btn) => {
      expect(btn.querySelector('button')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Groceries' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^Groceries/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('BottomSheetOrModal', () => {
  it('locks body scroll while open, restores on close, and always renders a close button', () => {
    document.body.style.overflow = 'auto';
    const onClose = vi.fn();

    const { rerender, unmount } = render(
      <BottomSheetOrModal open={true} onClose={onClose}>
        <p>Body without title</p>
      </BottomSheetOrModal>,
    );

    expect(document.body.style.overflow).toBe('hidden');
    const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(
      <BottomSheetOrModal open={false} onClose={onClose}>
        <p>Body without title</p>
      </BottomSheetOrModal>,
    );
    expect(document.body.style.overflow).toBe('auto');

    rerender(
      <BottomSheetOrModal open={true} onClose={onClose} title="With title">
        <p>Body</p>
      </BottomSheetOrModal>,
    );
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('auto');
  });

  it('does not close on backdrop click if pointerdown began inside modal content', () => {
    const onClose = vi.fn();
    render(
      <BottomSheetOrModal open={true} onClose={onClose} title="Drag Test">
        <input data-testid="inside-input" />
      </BottomSheetOrModal>,
    );

    const dialog = screen.getByRole('dialog');
    const inside = screen.getByTestId('inside-input');
    // Simulate drag-select starting inside modal and releasing on backdrop
    fireEvent.pointerDown(inside);
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    // True backdrop click (pointerDown + click on backdrop) DOES close
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps body scroll locked across overlapping modals until the last one closes', () => {
    document.body.style.overflow = 'auto';
    const first = render(
      <BottomSheetOrModal open={true} onClose={() => {}} title="Modal 1">
        <span>One</span>
      </BottomSheetOrModal>,
    );
    const second = render(
      <BottomSheetOrModal open={true} onClose={() => {}} title="Modal 2">
        <span>Two</span>
      </BottomSheetOrModal>,
    );
    expect(document.body.style.overflow).toBe('hidden');
    second.unmount();
    expect(document.body.style.overflow).toBe('hidden');
    first.unmount();
    expect(document.body.style.overflow).toBe('auto');
  });
});

describe('ValoraLogo', () => {
  it('supports tile (default) and mark variants with unique SVG IDs across instances', () => {
    const { container } = render(
      <>
        <ValoraLogo size={36} />
        <ValoraLogo variant="tile" size={48} />
        <ValoraLogo variant="mark" size={24} />
      </>,
    );

    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(3);
    expect(svgs[0].getAttribute('data-variant')).toBe('tile');
    expect(svgs[1].getAttribute('data-variant')).toBe('tile');
    expect(svgs[2].getAttribute('data-variant')).toBe('mark');

    const ids = Array.from(container.querySelectorAll('[id]')).map((el) => el.getAttribute('id'));
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
