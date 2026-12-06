// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  PortfolioPerformanceChart,
  computeNicePctTicks,
} from '../../src/components/charts/PortfolioPerformanceChart';
import type { PortfolioPerformancePoint } from '../../src/domain/portfolio';

afterEach(() => {
  cleanup();
});

function makePoint(
  period: string,
  twrPct: number,
  simpleReturnPct = 99.9,
  marketValue = 11000,
  netInvested = 10000,
): PortfolioPerformancePoint {
  return {
    period,
    marketValue,
    netInvested,
    periodNetFlow: 0,
    unrealizedGain: marketValue - netInvested,
    simpleReturnPct,
    twrPct,
  };
}

describe('computeNicePctTicks', () => {
  it('returns [-2, 0, 2] for flat zero series', () => {
    expect(computeNicePctTicks(0, 0)).toEqual({
      yMin: -2,
      yMax: 2,
      ticks: [-2, 0, 2],
    });
  });

  it('pins 0% at the bottom for all-positive series', () => {
    const res = computeNicePctTicks(0, 13.84);
    expect(res.yMin).toBe(0);
    expect(res.ticks[0]).toBe(0);
    expect(res.ticks).toContain(10);
    expect(res.yMax).toBeGreaterThanOrEqual(14);
  });

  it('pins 0% at the top for all-negative series', () => {
    const res = computeNicePctTicks(-12, 0);
    expect(res.yMax).toBe(0);
    expect(res.ticks[res.ticks.length - 1]).toBe(0);
    expect(res.yMin).toBeLessThanOrEqual(-12);
  });

  it('includes 0% and nice steps for mixed positive/negative series', () => {
    const res = computeNicePctTicks(-8, 14);
    expect(res.ticks).toContain(0);
    expect(res.yMin).toBeLessThanOrEqual(-8);
    expect(res.yMax).toBeGreaterThanOrEqual(14);
  });

  it('returns [-2, 0, 2] fallback for non-finite bounds', () => {
    expect(computeNicePctTicks(NaN, 10)).toEqual({
      yMin: -2,
      yMax: 2,
      ticks: [-2, 0, 2],
    });
    expect(computeNicePctTicks(-Infinity, 10)).toEqual({
      yMin: -2,
      yMax: 2,
      ticks: [-2, 0, 2],
    });
    expect(computeNicePctTicks(0, Infinity)).toEqual({
      yMin: -2,
      yMax: 2,
      ticks: [-2, 0, 2],
    });
  });

  it('normalizes inverted bounds such as (10, 5)', () => {
    const res = computeNicePctTicks(10, 5);
    expect(res.yMin).toBeLessThanOrEqual(5);
    expect(res.yMax).toBeGreaterThanOrEqual(10);
    expect(res.ticks).toContain(0);
    for (let i = 1; i < res.ticks.length; i++) {
      expect(res.ticks[i]).toBeGreaterThan(res.ticks[i - 1]);
    }
  });
});

describe('PortfolioPerformanceChart Return % mode', () => {
  it('plots twrPct (not simpleReturnPct) in KPI header and shows period label', () => {
    const series: PortfolioPerformancePoint[] = [
      makePoint('2026-01', 0, 50, 10000, 10000),
      makePoint('2026-02', 6.25, 75, 10625, 10000),
      makePoint('2026-03', 13.84, 99.9, 11384, 10000),
    ];

    render(
      <PortfolioPerformanceChart
        series={series}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Return %'));

    const kpi = screen.getByTestId('return-kpi-value');
    expect(kpi.textContent).toBe('+13.84%');
    expect(screen.queryByText(/99\.90%/)).toBeNull();
    expect(screen.getAllByText('Mar 2026').length).toBeGreaterThanOrEqual(1);
  });

  it('renders Y-axis % ticks, horizontal gridlines, 0% baseline, and dual-tone clipPath groups', () => {
    const series: PortfolioPerformancePoint[] = [
      makePoint('2026-01', 0),
      makePoint('2026-02', -7.5),
      makePoint('2026-03', 12.4),
    ];

    const { container } = render(
      <PortfolioPerformanceChart
        series={series}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Return %'));

    // 0% tick label and 0% baseline with strokeOpacity 0.22
    expect(screen.getByText('0%')).toBeTruthy();
    const zeroLine = container.querySelector('line[stroke-opacity="0.22"]');
    expect(zeroLine).toBeTruthy();

    // Dual-tone clipPath groups and userSpaceOnUse gradients
    const aboveGroup = screen.getByTestId('return-above-zero-group');
    const belowGroup = screen.getByTestId('return-below-zero-group');
    expect(aboveGroup.getAttribute('clip-path')).toMatch(
      /^url\(#portfolioAboveZeroClip-/,
    );
    expect(belowGroup.getAttribute('clip-path')).toMatch(
      /^url\(#portfolioBelowZeroClip-/,
    );

    const pinePath = aboveGroup.querySelector('path[stroke="#2D7A59"]');
    const coralPath = belowGroup.querySelector('path[stroke="#E57373"]');
    expect(pinePath).toBeTruthy();
    expect(coralPath).toBeTruthy();

    const userSpaceGrads = container.querySelectorAll(
      'linearGradient[gradientUnits="userSpaceOnUse"]',
    );
    expect(userSpaceGrads.length).toBe(2);
  });

  it('generates distinct clipPath and gradient IDs across multiple chart instances', () => {
    const series: PortfolioPerformancePoint[] = [
      makePoint('2026-01', 0),
      makePoint('2026-02', 5),
    ];

    const { container } = render(
      <div>
        <PortfolioPerformanceChart
          series={series}
          range="3M"
          onRangeChange={vi.fn()}
        />
        <PortfolioPerformanceChart
          series={series}
          range="3M"
          onRangeChange={vi.fn()}
        />
      </div>,
    );

    const clipPaths = container.querySelectorAll('clipPath');
    expect(clipPaths.length).toBe(4);
    const ids = Array.from(clipPaths).map((el) => el.id);
    expect(new Set(ids).size).toBe(4);
  });

  it('handles all-positive, all-negative, flat-zero, single-point, and empty series cleanly', () => {
    // 1. All-negative
    const { rerender } = render(
      <PortfolioPerformanceChart
        series={[makePoint('2026-01', 0), makePoint('2026-02', -8.5)]}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('Return %'));
    expect(screen.getByTestId('return-kpi-value').textContent).toBe('-8.50%');
    expect(screen.getByTestId('return-kpi-value').className).toContain(
      'text-[#E57373]',
    );

    // 2. Flat zero
    rerender(
      <PortfolioPerformanceChart
        series={[makePoint('2026-01', 0), makePoint('2026-02', 0)]}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );
    expect(screen.getByText('-2%')).toBeTruthy();
    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.getByText('2%')).toBeTruthy();

    // 3. Single point
    rerender(
      <PortfolioPerformanceChart
        series={[makePoint('2026-01', 4.2)]}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId('single-point-dot')).toBeTruthy();

    // 4. Empty series
    rerender(
      <PortfolioPerformanceChart
        series={[]}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );
    expect(
      screen.getByText('No portfolio snapshot history in this range yet.'),
    ).toBeTruthy();
  });

  it('updates hovered KPI on pointer move and resets on pointer cancel/leave, and respects privacyMask', () => {
    const series: PortfolioPerformancePoint[] = [
      makePoint('2026-01', 0),
      makePoint('2026-02', -4.5),
      makePoint('2026-03', 9.1),
    ];

    const { rerender } = render(
      <PortfolioPerformanceChart
        series={series}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('Return %'));

    const svg = screen.getByRole('img', {
      name: 'Portfolio time-weighted return percentage chart',
    });
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 680,
      height: 220,
      right: 680,
      bottom: 220,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Pointer near middle (~Feb 2026, -4.50%)
    fireEvent.pointerMove(svg, { clientX: 350, clientY: 100 });
    expect(screen.getByTestId('return-kpi-value').textContent).toBe('-4.50%');

    // Pointer cancel resets back to latest point (+9.10%)
    fireEvent.pointerCancel(svg);
    expect(screen.getByTestId('return-kpi-value').textContent).toBe('+9.10%');

    // Privacy mask
    rerender(
      <PortfolioPerformanceChart
        series={series}
        range="3M"
        onRangeChange={vi.fn()}
        privacyMask
      />,
    );
    expect(screen.getByTestId('return-kpi-value').textContent).toBe('••••');
  });

  it('sanitizes non-finite twrPct (NaN) so all SVG attributes are finite and Y-axis ticks + 0% baseline render cleanly', () => {
    const series: PortfolioPerformancePoint[] = [
      makePoint('2026-01', 0),
      makePoint('2026-02', NaN),
      makePoint('2026-03', 10),
    ];

    const { container } = render(
      <PortfolioPerformanceChart
        series={series}
        range="3M"
        onRangeChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Return %'));

    expect(screen.getByText('0%')).toBeTruthy();
    const zeroLine = container.querySelector('line[stroke-opacity="0.22"]');
    expect(zeroLine).toBeTruthy();

    const paths = Array.from(container.querySelectorAll('path'));
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      const d = path.getAttribute('d') ?? '';
      expect(d).not.toContain('NaN');
      expect(d).not.toContain('Infinity');
    }

    const lines = Array.from(container.querySelectorAll('line'));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      for (const attr of ['x1', 'y1', 'x2', 'y2']) {
        const val = Number(line.getAttribute(attr));
        expect(Number.isFinite(val)).toBe(true);
      }
    }

    const rects = Array.from(container.querySelectorAll('rect'));
    expect(rects.length).toBeGreaterThan(0);
    for (const rect of rects) {
      for (const attr of ['x', 'y', 'width', 'height']) {
        const val = Number(rect.getAttribute(attr));
        expect(Number.isFinite(val)).toBe(true);
      }
    }
  });
});
