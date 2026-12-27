'use client';

import { useCallback, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Locale } from '@/lib/i18n';
import { scheduleRangeQueryOptions } from '@/lib/schedule-range';
import { FIRST_WEEKDAY, buildMonthGrid, gridRange, monthKey } from './calendar-days';

const PREFETCH_IDLE_TIMEOUT_MS = 2500;
const PREFETCH_FALLBACK_DELAY_MS = 800;
const PREFETCH_STALE_TIME_MS = 5 * 60_000;

export function useMonthPrefetch(year: number, month: number, locale: Locale, enabled: boolean): void {
  const queryClient = useQueryClient();
  const firstWeekday = FIRST_WEEKDAY[locale];

  const prefetchMonth = useCallback(
    (targetYear: number, targetMonth: number) => {
      const range = gridRange(buildMonthGrid(targetYear, targetMonth, firstWeekday));
      void queryClient.prefetchQuery({
        ...scheduleRangeQueryOptions(monthKey(targetYear, targetMonth), range.from, range.to, false),
        staleTime: PREFETCH_STALE_TIME_MS,
      });
    },
    [queryClient, firstWeekday],
  );

  useEffect(() => {
    if (!enabled) return;
    const prefetchNeighbours = () => {
      const previous = new Date(year, month - 1, 1);
      const next = new Date(year, month + 1, 1);
      prefetchMonth(previous.getFullYear(), previous.getMonth());
      prefetchMonth(next.getFullYear(), next.getMonth());
    };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(prefetchNeighbours, { timeout: PREFETCH_IDLE_TIMEOUT_MS });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(prefetchNeighbours, PREFETCH_FALLBACK_DELAY_MS);
    return () => window.clearTimeout(handle);
  }, [year, month, enabled, prefetchMonth]);
}
