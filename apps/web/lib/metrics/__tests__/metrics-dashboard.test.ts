import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMetrics, metricsQueryKey, sortByViews, summarize } from '../metrics-dashboard';
import {
  METRICS_FILTER_MAX_LENGTH, METRICS_NONE, isProvisional, metricsSearchParams, numericOrNull, parseMetricsQuery, stayedToWatchPct,
  type MetricsRowView,
} from '../metrics-query';
import { accountOption, PROVIDER_LABELS } from '@/lib/account-options';
import { ACCOUNT_PROVIDERS } from '@/lib/providers/registry';

const PUBLISHED_AT = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

function view(overrides: Partial<MetricsRowView> = {}): MetricsRowView {
  return {
    postId: 'p', personaId: 'persona-a', provider: 'youtube', accountId: 'yt', externalId: 'v',
    publishedAt: PUBLISHED_AT, views: 100, likes: null, comments: 3, saves: null, collectedAt: '2026-10-21T12:00:00Z',
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: null,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('metricsQueryKey', () => {
  it('separates cache entries by every filter, postId included', () => {
    const base = { window: '28d', personaId: null, accountId: null, provider: null, postId: null } as const;
    const post = '22222222-3333-4444-8555-666666666666';
    expect(metricsQueryKey(base)).toEqual(['metrics', '28d', null, null, null, null]);
    expect(metricsQueryKey({ ...base, postId: post })).toEqual(['metrics', '28d', null, null, null, post]);
    expect(metricsQueryKey({ ...base, postId: post })).not.toEqual(metricsQueryKey(base));
  });
});

describe('summarize', () => {
  it('sums views and engagement over the visible rows (screenshot fixture: 248 views)', () => {
    const rows = [3, 0, 134, 1, 0, 0, 110, 0].map((views, i) =>
      view({ postId: `p${i}`, views, likes: 1, comments: 1, saves: 1 }),
    );
    expect(summarize(rows)).toEqual({ measurements: 8, views: 248, engagement: 24 });
  });

  it('skips null values instead of counting them as 0', () => {
    const rows = [
      view({ views: null, likes: null, comments: null, saves: null }),
      view({ views: 10, likes: 5, comments: null, saves: 2 }),
    ];
    expect(summarize(rows)).toEqual({ measurements: 2, views: 10, engagement: 7 });
  });

  it('counts one measurement per row, so one post on two networks is two measurements', () => {
    const rows = [
      view({ postId: 'p1', provider: 'youtube', accountId: 'yt', externalId: 'yt-1', views: 10 }),
      view({ postId: 'p1', provider: 'instagram', accountId: 'ig', externalId: 'ig-1', views: 20 }),
      view({ postId: 'p2', provider: 'youtube', accountId: 'yt', externalId: 'yt-2', views: 30 }),
    ];
    expect(summarize(rows).measurements).toBe(3);
  });

  it('returns zeros for empty rows', () => {
    expect(summarize([])).toEqual({ measurements: 0, views: 0, engagement: 0 });
  });
});

describe('sortByViews', () => {
  it('orders highest first, nulls last, ties broken by newest collectedAt', () => {
    const rows = [
      view({ postId: 'd', views: 10, collectedAt: '2026-10-18T12:00:00Z' }),
      view({ postId: 'b', views: null, collectedAt: '2026-10-20T12:00:00Z' }),
      view({ postId: 'c', views: 300, collectedAt: '2026-10-19T12:00:00Z' }),
      view({ postId: 'a', views: 10, collectedAt: '2026-10-21T12:00:00Z' }),
    ];
    expect(sortByViews(rows).map((row) => row.postId)).toEqual(['c', 'a', 'd', 'b']);
  });

  it('does not mutate the input array', () => {
    const rows = [view({ views: 1 }), view({ views: 2 })];
    const sorted = sortByViews(rows);
    expect(rows[0].views).toBe(1);
    expect(sorted[0].views).toBe(2);
  });
});

describe('fetchMetrics', () => {
  const query = { window: '3d' as const, personaId: null, accountId: 'yt', provider: null, postId: null };

  it('returns rows on success and sends the filters', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, rows: [view()], truncated: false })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchMetrics(query)).resolves.toEqual({
      success: true, rows: [view()], truncated: false, coverage: [], coverageByNetwork: [], coverageTruncated: false, asOf: null, live: [],
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/metrics?window=3d&account=yt');
  });

  it('passes the live counts through and drops malformed ones', async () => {
    const live = {
      postId: 'p', personaId: null, provider: 'youtube', accountId: 'yt', externalId: 'v',
      publishedAt: '2026-10-21T12:00:00.000Z', views: 50, likes: 1, comments: 0, saves: null,
      fetchedAt: '2026-10-22T12:00:00.000Z', viewsPerDay: 50,
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true, rows: [], truncated: false, live: [live, { postId: 'bad' }],
    }))));
    await expect(fetchMetrics(query)).resolves.toMatchObject({ success: true, live: [live] });
  });

  it('returns coverage and the as-of timestamp when the response carries them', async () => {
    const item = {
      postId: 'p', personaId: null, provider: 'youtube', accountId: 'yt', externalId: 'v',
      reason: 'retrying', publishedAt: '2026-10-21T12:00:00.000Z',
      windowOpensAt: '2026-10-22T12:00:00.000Z', windowClosesAt: '2026-10-23T12:00:00.000Z',
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true, rows: [view()], truncated: false, coverage: [item], coverageByNetwork: [{
        provider: 'youtube', collected: 3, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0,
      }], coverageTruncated: false, asOf: '2026-10-21T12:00:00Z',
    }))));
    await expect(fetchMetrics(query)).resolves.toEqual({
      success: true, rows: [view()], truncated: false, coverage: [item], coverageByNetwork: [{
        provider: 'youtube', collected: 3, waiting: 1, missed: 0, noTarget: 0, publishFailed: 0,
      }], coverageTruncated: false, asOf: '2026-10-21T12:00:00Z', live: [],
    });
  });

  it('drops malformed coverage items instead of losing the rows', async () => {
    const item = {
      postId: 'p', personaId: null, provider: 'youtube', accountId: 'yt', externalId: 'v',
      reason: 'retrying', publishedAt: '2026-10-21T12:00:00.000Z',
      windowOpensAt: '2026-10-22T12:00:00.000Z', windowClosesAt: '2026-10-23T12:00:00.000Z',
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true, rows: [view()], truncated: false,
      coverage: [item, { postId: 'bad', reason: 'nonsense' }, 'nope'],
      coverageByNetwork: [
        { provider: 'youtube', collected: 1, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0 },
        { provider: 'tiktok', collected: 1, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0 },
        { provider: 'instagram', collected: 1.5, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0 },
        { provider: 'threads', collected: -1, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0 },
      ],
      coverageTruncated: 'yes', asOf: 42,
    }))));
    await expect(fetchMetrics(query)).resolves.toEqual({
      success: true, rows: [view()], truncated: false, coverage: [item], coverageByNetwork: [{
        provider: 'youtube', collected: 1, waiting: 0, missed: 0, noTarget: 0, publishFailed: 0,
      }], coverageTruncated: false, asOf: null, live: [],
    });
  });

  it('never throws: non-2xx, HTML bodies and network errors become failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    await expect(fetchMetrics(query)).resolves.toEqual({ success: false, error: 'status 500' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })));
    await expect(fetchMetrics(query)).resolves.toEqual({ success: false, error: 'unexpected response' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(fetchMetrics(query)).resolves.toEqual({ success: false, error: 'offline' });
  });

  it('keeps the failure contract on a 401 but notifies the session-expiry handler once', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { pathname: '/metrics', search: '', assign } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 401 })));
    await expect(fetchMetrics(query)).resolves.toEqual({ success: false, error: 'status 401' });
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith('/login?next=%2Fmetrics');
  });

  it('does not notify on non-401 failures', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { pathname: '/metrics', search: '', assign } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    await expect(fetchMetrics(query)).resolves.toEqual({ success: false, error: 'status 500' });
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('parseMetricsQuery / metricsSearchParams', () => {
  it('round-trips a full query', () => {
    const query = {
      window: '7d' as const, personaId: METRICS_NONE, accountId: 'a', provider: 'linkedin' as const,
      postId: '11111111-2222-4333-8444-555555555555',
    };
    expect(parseMetricsQuery(metricsSearchParams(query))).toEqual({ ok: true, query });
    expect(metricsSearchParams(query).get('post')).toBe(query.postId);
  });

  it('rejects a post filter that is not a uuid', () => {
    expect(parseMetricsQuery(new URLSearchParams({ window: '3d', post: 'post-1' })))
      .toEqual({ ok: false, error: 'post must be a uuid.', field: 'post' });
  });

  it('lowercases uuid filters, so JS comparisons match the lowercase ids Postgres returns', () => {
    const parsed = parseMetricsQuery(new URLSearchParams({
      window: '3d',
      post: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'.toUpperCase(),
      persona: 'ffffffff-1111-4222-8333-444444444444'.toUpperCase(),
    }));
    expect(parsed).toMatchObject({
      ok: true,
      query: {
        postId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        personaId: 'ffffffff-1111-4222-8333-444444444444',
      },
    });
  });

  it('rejects the removed angle filter as an unknown parameter', () => {
    expect(parseMetricsQuery(new URLSearchParams({ window: '3d', angle: 'myth' })).ok).toBe(false);
  });

  it('rejects over-length filters', () => {
    const params = new URLSearchParams({ window: '3d', account: 'a'.repeat(METRICS_FILTER_MAX_LENGTH + 1) });
    expect(parseMetricsQuery(params)).toEqual({ ok: false, error: 'account is too long.', field: 'account' });
  });
});

describe('accountOption', () => {
  it('maps every provider shape to the id post_metrics stores', () => {
    expect(accountOption({ provider: 'youtube', recordId: 'r', channelId: 'UC1', channelName: 'Chan' } as never))
      .toEqual({ id: 'UC1', provider: 'youtube', label: 'Chan' });
    expect(accountOption({ provider: 'instagram', recordId: 'r', igUserId: 'ig1', username: 'me' } as never))
      .toEqual({ id: 'ig1', provider: 'instagram', label: '@me' });
    expect(accountOption({ provider: 'bluesky', recordId: 'r', did: 'did:plc:x', handle: 'me.bsky.social', connectedAt: 0, lastUsed: 0 }))
      .toEqual({ id: 'did:plc:x', provider: 'bluesky', label: '@me.bsky.social' });
    expect(accountOption({ provider: 'linkedin', recordId: 'r', providerAccountId: 'li1', accountName: null, connectedAt: 0, lastUsed: 0 }))
      .toEqual({ id: 'li1', provider: 'linkedin', label: 'li1' });
  });

  it('has a label for every provider', () => {
    expect(Object.keys(PROVIDER_LABELS).sort()).toEqual([...ACCOUNT_PROVIDERS].sort());
  });
});

describe('retention helpers (metrics-query)', () => {
  it('derives stayed-to-watch with one decimal and null for no views', () => {
    expect(stayedToWatchPct(641, 1000)).toBe(64.1);
    expect(stayedToWatchPct(2, 3)).toBe(66.7);
    expect(stayedToWatchPct(0, 0)).toBeNull();
    expect(stayedToWatchPct(null, 10)).toBeNull();
    expect(stayedToWatchPct(5, null)).toBeNull();
  });

  it('flags a range ending within 3 days of collection as provisional', () => {
    expect(isProvisional('2026-10-21', '2026-10-21T12:00:00Z')).toBe(true);
    expect(isProvisional('2026-10-19', '2026-10-21T12:00:00Z')).toBe(true);
    expect(isProvisional('2026-10-18', '2026-10-21T12:00:00Z')).toBe(false);
    expect(isProvisional(null, '2026-10-21T12:00:00Z')).toBe(false);
  });

  it('accepts the 3d, 7d and 28d windows, reads old 24h history, and rejects anything else', () => {
    expect(parseMetricsQuery(new URLSearchParams({ window: '28d' })).ok).toBe(true);
    expect(parseMetricsQuery(new URLSearchParams({ window: '3d' })).ok).toBe(true);
    expect(parseMetricsQuery(new URLSearchParams({ window: '24h' }))).toMatchObject({ ok: true, query: { window: '24h' } });
    expect(parseMetricsQuery(new URLSearchParams({ window: '2d' })).ok).toBe(false);
    expect(parseMetricsQuery(new URLSearchParams({ window: '30d' }))).toEqual({
      ok: false,
      error: 'window must be 3d, 7d or 28d.',
      field: 'window',
    });
  });

  it('reads numeric columns from numbers or decimal strings only', () => {
    expect(numericOrNull('21.4')).toBe(21.4);
    expect(numericOrNull(3)).toBe(3);
    expect(numericOrNull('')).toBeNull();
    expect(numericOrNull('x')).toBeNull();
    expect(numericOrNull(null)).toBeNull();
  });
});
