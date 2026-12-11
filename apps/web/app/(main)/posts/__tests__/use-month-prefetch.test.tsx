import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/lib/schedule-range', () => ({
  scheduleRangeQueryOptions: vi.fn((monthKey: string, from: string, to: string) => ({
    queryKey: ['schedule-range', monthKey, from, to],
    queryFn: async () => ({ slots: [], truncated: false }),
  })),
}));

import { useMonthPrefetch } from '../use-month-prefetch';

function wrapper(client: QueryClient) {
  function PrefetchWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return PrefetchWrapper;
}

function prefetchedMonths(spy: { mock: { calls: unknown[][] } }): unknown[] {
  return spy.mock.calls.map((call) => (call[0] as { queryKey: unknown[] }).queryKey[1]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useMonthPrefetch', () => {
  it('prefetches the month before and after the open one', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const client = new QueryClient();
    const prefetch = vi.spyOn(client, 'prefetchQuery');

    renderHook(() => useMonthPrefetch(2030, 5, 'en', true), { wrapper: wrapper(client) });
    act(() => {
      vi.advanceTimersByTime(800);
    });

    expect(prefetchedMonths(prefetch)).toEqual(['2030-05', '2030-07']);
  });

  it('waits while the calendar is still loading', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const client = new QueryClient();
    const prefetch = vi.spyOn(client, 'prefetchQuery');

    renderHook(() => useMonthPrefetch(2030, 5, 'en', false), { wrapper: wrapper(client) });
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(prefetch).not.toHaveBeenCalled();
  });
});
