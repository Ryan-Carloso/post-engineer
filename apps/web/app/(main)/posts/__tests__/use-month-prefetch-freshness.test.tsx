import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useScheduleRangeQuery } from '@/lib/schedule-range';
import { buildMonthGrid, gridRange, monthKey } from '../calendar-days';
import { useMonthPrefetch } from '../use-month-prefetch';

const PREFETCH_DELAY_MS = 800;
const MINUTE_MS = 60_000;
const YEAR = 2030;
const JUNE = 5;
const JULY = 6;

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
let client: QueryClient;

function rangeOf(month: number) {
  return gridRange(buildMonthGrid(YEAR, month, 0));
}

function requestsFor(month: number): number {
  const query = new URLSearchParams({ ...rangeOf(month), mediaUrls: 'false' }).toString();
  return fetchMock.mock.calls.filter(([url]) => url === `/api/schedule/status?${query}`).length;
}

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function visitJune() {
  const view = renderHook(() => useMonthPrefetch(YEAR, JUNE, 'en', true), { wrapper });
  await advance(PREFETCH_DELAY_MS);
  view.unmount();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestIdleCallback', undefined);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ success: true, slots: [], truncated: false }));
  vi.stubGlobal('fetch', fetchMock);
  client = new QueryClient();
});

afterEach(() => {
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useMonthPrefetch freshness', () => {
  it('reuses the prefetched months when the page reopens within five minutes', async () => {
    await visitJune();
    await advance(2 * MINUTE_MS);
    await visitJune();
    await advance(2 * MINUTE_MS);
    await visitJune();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestsFor(JULY)).toBe(1);
  });

  it('prefetches again once five minutes have passed', async () => {
    await visitJune();
    await advance(5 * MINUTE_MS);
    await visitJune();

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('prefetches again after the schedule range is invalidated', async () => {
    await visitJune();
    await client.invalidateQueries({ queryKey: ['schedule-range'] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await visitJune();

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('shows a prefetched month older than 30 seconds and refetches it at once', async () => {
    await visitJune();
    await advance(31_000);
    const { from, to } = rangeOf(JULY);
    const view = renderHook(() => useScheduleRangeQuery(monthKey(YEAR, JULY), from, to, true, false), { wrapper });

    expect(view.result.current.data).toEqual({ slots: [], truncated: false, dismissals: [], mutes: [] });
    expect(view.result.current.isFetching).toBe(true);
    expect(requestsFor(JULY)).toBe(2);
  });

  it('does not refetch a prefetched month younger than 30 seconds', async () => {
    await visitJune();
    await advance(20_000);
    const { from, to } = rangeOf(JULY);
    renderHook(() => useScheduleRangeQuery(monthKey(YEAR, JULY), from, to, true, false), { wrapper });

    expect(requestsFor(JULY)).toBe(1);
  });
});
