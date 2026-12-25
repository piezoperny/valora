import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseSvgChartScrubOptions {
  /** X-coordinates in SVG user space for each selectable data point. */
  pointXs: readonly number[];
  /** ViewBox width (used as fallback if getScreenCTM is unavailable). */
  viewBoxWidth: number;
  /** ViewBox height (used as fallback if getScreenCTM is unavailable). */
  viewBoxHeight: number;
  /** Optional key that resets activeIndex when the dataset/period/filter changes. */
  resetKey?: string | number;
  /** Optional callback fired whenever active index changes. */
  onChangeIndex?: (idx: number | null) => void;
}

export interface UseSvgChartScrubResult {
  svgRef: React.RefObject<SVGSVGElement | null>;
  activeIndex: number | null;
  setActiveIndex: (idx: number | null) => void;
  svgHandlers: {
    onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => void;
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => void;
    onPointerUp: (e: React.PointerEvent<SVGSVGElement>) => void;
    onPointerLeave: () => void;
    onPointerCancel: () => void;
    onMouseLeave: () => void;
  };
}

export function clientToSvgX(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  vbWidth: number,
  vbHeight: number,
): number {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (ctm && typeof svg.createSVGPoint === 'function') {
    try {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const local = pt.matrixTransform(ctm.inverse());
      if (Number.isFinite(local.x)) return local.x;
    } catch {
      // Fallback to preserveAspectRatio="xMidYMid meet" calculation
    }
  }
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return 0;
  const scale = Math.min(rect.width / vbWidth, rect.height / vbHeight);
  const renderedW = vbWidth * scale;
  const offsetX = (rect.width - renderedW) / 2;
  return (clientX - rect.left - offsetX) / scale;
}

/**
 * Shared SVG pointer/touch scrubbing hook using getScreenCTM() for accurate
 * cursor & finger alignment across desktop mouse hover and mobile touch drag.
 */
export function useSvgChartScrub({
  pointXs,
  viewBoxWidth,
  viewBoxHeight,
  resetKey,
  onChangeIndex,
}: UseSvgChartScrubOptions): UseSvgChartScrubResult {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [activeIndex, setActiveIndexState] = useState<number | null>(null);
  const activeIndexRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const onChangeRef = useRef(onChangeIndex);
  onChangeRef.current = onChangeIndex;

  const setActiveIndex = useCallback((idx: number | null) => {
    if (activeIndexRef.current === idx) return;
    activeIndexRef.current = idx;
    setActiveIndexState(idx);
    onChangeRef.current?.(idx);
  }, []);

  const cancelPendingRaf = useCallback(() => {
    if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafIdRef.current);
    }
    rafIdRef.current = null;
    pendingCoordsRef.current = null;
  }, []);

  useEffect(() => {
    cancelPendingRaf();
    activeIndexRef.current = null;
    setActiveIndexState(null);
    onChangeRef.current?.(null);
  }, [resetKey, pointXs.length, cancelPendingRaf]);

  useEffect(() => cancelPendingRaf, [cancelPendingRaf]);

  const resolveNearestIndex = useCallback(
    (clientX: number, clientY: number): number | null => {
      const svg = svgRef.current;
      if (!svg || pointXs.length === 0) return null;
      const svgX = clientToSvgX(svg, clientX, clientY, viewBoxWidth, viewBoxHeight);
      let nearest = 0;
      let bestDist = Infinity;
      for (let i = 0; i < pointXs.length; i++) {
        const dist = Math.abs(pointXs[i] - svgX);
        if (dist < bestDist) {
          bestDist = dist;
          nearest = i;
        }
      }
      return nearest;
    },
    [pointXs, viewBoxWidth, viewBoxHeight],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (pointXs.length === 0) return;
      draggingRef.current = true;
      if (e.pointerType !== 'mouse' && typeof e.currentTarget.setPointerCapture === 'function') {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors in synthetic test environments
        }
      }
      cancelPendingRaf();
      const idx = resolveNearestIndex(e.clientX, e.clientY);
      if (idx !== null) setActiveIndex(idx);
    },
    [pointXs.length, resolveNearestIndex, setActiveIndex, cancelPendingRaf],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (pointXs.length === 0) return;
      if ((e.pointerType === 'touch' || e.pointerType === 'pen') && !draggingRef.current) return;
      if (typeof requestAnimationFrame !== 'function') {
        const idx = resolveNearestIndex(e.clientX, e.clientY);
        if (idx !== null) setActiveIndex(idx);
        return;
      }
      if (rafIdRef.current === null) {
        // Leading-edge update for zero-latency response, then throttle subsequent
        // high-frequency moves to at most once per animation frame.
        const idx = resolveNearestIndex(e.clientX, e.clientY);
        if (idx !== null) setActiveIndex(idx);
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          const coords = pendingCoordsRef.current;
          pendingCoordsRef.current = null;
          if (!coords) return;
          const trailingIdx = resolveNearestIndex(coords.x, coords.y);
          if (trailingIdx !== null) setActiveIndex(trailingIdx);
        });
      } else {
        pendingCoordsRef.current = { x: e.clientX, y: e.clientY };
      }
    },
    [pointXs.length, resolveNearestIndex, setActiveIndex],
  );

  const onPointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    draggingRef.current = false;
    if (typeof e.currentTarget.releasePointerCapture === 'function') {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
    }
  }, []);

  const clear = useCallback(() => {
    draggingRef.current = false;
    cancelPendingRaf();
    setActiveIndex(null);
  }, [setActiveIndex, cancelPendingRaf]);

  return {
    svgRef,
    activeIndex,
    setActiveIndex,
    svgHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerLeave: clear,
      onPointerCancel: clear,
      onMouseLeave: clear,
    },
  };
}
