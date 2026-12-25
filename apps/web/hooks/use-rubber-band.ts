'use client';

import { useCallback } from 'react';
import { motionEnabled } from '@/lib/motion';

const MAX_STRETCH_PX = 72;
const SETTLE_MS = 90;
const SNAP_TRANSITION = 'transform 350ms cubic-bezier(0.22, 1, 0.36, 1)';

export function rubberBand(distance: number): number {
  const pulled = Math.abs(distance);
  return Math.sign(distance) * MAX_STRETCH_PX * (1 - 1 / (pulled / (MAX_STRETCH_PX * 2) + 1));
}

function isPastEdge(scroller: HTMLElement, delta: number): boolean {
  if (delta < 0) return scroller.scrollTop <= 0;
  return scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
}

function attachRubberBand(scroller: HTMLElement, content: HTMLElement): () => void {
  let pulled = 0;
  let touchY: number | null = null;
  let settle: ReturnType<typeof setTimeout> | undefined;

  const snapBack = (): void => {
    if (pulled === 0) return;
    pulled = 0;
    content.style.transition = SNAP_TRANSITION;
    content.style.transform = '';
  };

  const pull = (delta: number): void => {
    if (delta === 0) return;
    if (pulled === 0 && !isPastEdge(scroller, delta)) return;
    const next = pulled + delta;
    if (pulled !== 0 && Math.sign(next) !== Math.sign(pulled)) {
      snapBack();
      return;
    }
    pulled = next;
    content.style.transition = 'none';
    content.style.transform = `translateY(${-rubberBand(pulled)}px)`;
  };

  const onWheel = (event: WheelEvent): void => {
    pull(event.deltaY);
    clearTimeout(settle);
    settle = setTimeout(snapBack, SETTLE_MS);
  };
  const onTouchStart = (event: TouchEvent): void => {
    touchY = event.touches[0]?.clientY ?? null;
  };
  const onTouchMove = (event: TouchEvent): void => {
    const y = event.touches[0]?.clientY;
    if (y === undefined || touchY === null) return;
    pull(touchY - y);
    touchY = y;
  };
  const onTouchEnd = (): void => {
    touchY = null;
    snapBack();
  };

  const listening = new AbortController();
  const options = { passive: true, signal: listening.signal };
  scroller.addEventListener('wheel', onWheel, options);
  scroller.addEventListener('touchstart', onTouchStart, options);
  scroller.addEventListener('touchmove', onTouchMove, options);
  scroller.addEventListener('touchend', onTouchEnd, options);
  scroller.addEventListener('touchcancel', onTouchEnd, options);
  return () => {
    clearTimeout(settle);
    listening.abort();
  };
}

export function useRubberBand(): (scroller: HTMLElement | null) => (() => void) | undefined {
  return useCallback((scroller: HTMLElement | null) => {
    const content = scroller?.firstElementChild;
    if (!scroller || !(content instanceof HTMLElement) || !motionEnabled()) return undefined;
    return attachRubberBand(scroller, content);
  }, []);
}
