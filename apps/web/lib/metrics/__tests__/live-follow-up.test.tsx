import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { liveFollowUpDelayMs, useMetricsQuery } from '../metrics-dashboard';
import { METRICS_REFRESH_MIN_AGE_MS, type LiveCountView, type MetricsQuery } from '../metrics-query';

const NOW = Date.parse('2026-12-25T12:00:00.000Z');
const STALE = new Date(NOW - METRICS_REFRESH_MIN_AGE_MS).toISOString();
const FRESH = new Date(NOW - METRICS_REFRESH_MIN_AGE_MS + 1).toISOString();
const QUERY: MetricsQuery = { window: '3d', personaId: null, accountId: null, provider: null, postId: null };

function live(fetchedAt: string | null, views: number | null = 10): LiveCountView {
  return {
    postId: 'p', personaId: null, provider: 'youtube', accountId: 'yt', externalId: 'v',
    publishedAt: '2026-12-01T12:00:00.000Z', views, likes: null, comments: null, saves: null,
    fetchedAt, viewsPerDay: null,
  };
}

function answer(...counts: LiveCountView[]): Response {
  return new Response(JSON.stringify({ success: true, rows: [], live: counts, truncated: false }));
}

function renderMetrics(options: { enabled?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }): React.ReactElement => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    (props: { query: MetricsQuery; enabled?: boolean }) => useMetricsQuery(props.query, { enabled: props.enabled }),
    { wrapper, initialProps: { query: QUERY, ...options } },
  );
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function shownViews(result: { current: ReturnType<typeof useMetricsQuery> }): Array<number | null> | null {
  const data = result.current.data;
  return data?.success === true ? data.live.map((entry) => entry.views) : null;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('liveFollowUpDelayMs', () => {
  it('waits for nothing when every count was read within the hour', () => {
    expect(liveFollowUpDelayMs([], NOW)).toBeNull();
    expect(liveFollowUpDelayMs([live(FRESH)], NOW)).toBeNull();
  });

  it('waits longer when more counts are old or were never read, up to the server budget', () => {
    expect(liveFollowUpDelayMs([live(FRESH), live(STALE)], NOW)).toBe(2_100);
    expect(liveFollowUpDelayMs([live(null), live(STALE)], NOW)).toBe(2_200);
    expect(liveFollowUpDelayMs(Array.from({ length: 100 }, () => live(STALE)), NOW)).toBe(12_000);
    expect(liveFollowUpDelayMs(Array.from({ length: 1_000 }, () => live(null)), NOW)).toBe(45_000);
  });
});

describe('useMetricsQuery follow-up', () => {
  it('shows the saved counts at once, then the refreshed ones after one follow-up', async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(async () => answer(live(STALE, 10)))
      .mockImplementation(async () => answer(live(new Date(Date.now()).toISOString(), 25)));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderMetrics();
    await advance(0);
    expect(shownViews(result)).toEqual([10]);
    await advance(2_099);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(shownViews(result)).toEqual([25]);
    await advance(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks again only once when the counts never become fresh', async () => {
    const fetchMock = vi.fn(async () => answer(live(null, null)));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderMetrics();
    await advance(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(shownViews(result)).toEqual([null]);
  });

  it('does not ask again when the first answer is fresh', async () => {
    const fetchMock = vi.fn(async () => answer(live(FRESH)));
    vi.stubGlobal('fetch', fetchMock);
    renderMetrics();
    await advance(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the numbers on screen when the connection drops during the follow-up', async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(async () => answer(live(STALE, 10)))
      .mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderMetrics();
    await advance(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(shownViews(result)).toEqual([10]);
  });

  it('cancels the follow-up when the page closes or the view is switched off', async () => {
    const fetchMock = vi.fn(async () => answer(live(STALE)));
    vi.stubGlobal('fetch', fetchMock);
    const closed = renderMetrics();
    await advance(0);
    closed.unmount();
    const switchedOff = renderMetrics();
    await advance(0);
    switchedOff.rerender({ query: QUERY, enabled: false });
    await advance(10 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('follows up the filters on screen, not the ones the user left', async () => {
    const fetchMock = vi.fn(async (_url: string) => answer(live(STALE)));
    vi.stubGlobal('fetch', fetchMock);
    const { rerender } = renderMetrics();
    await advance(1_000);
    rerender({ query: { ...QUERY, window: '7d' } });
    await advance(10 * 60_000);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/metrics?window=3d', '/api/metrics?window=7d', '/api/metrics?window=7d',
    ]);
  });
});
