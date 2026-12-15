import { describe, it, expect, vi, afterEach } from 'vitest';
import { Last24hResponseSchema, type Last24hRowView, type MetricsQuery } from '@/lib/contracts/metrics';
import {
  counterTotal,
  engagementOf,
  fetchLast24hMetrics,
  last24hTotals,
  last24hUrl,
  skippedCount,
  toLast24hQuery,
} from '../last-24h-query';

const QUERY: MetricsQuery = {
  window: '7d',
  personaId: '11111111-2222-4333-8444-555555555555',
  accountId: 'UC1',
  provider: 'youtube',
  postId: null,
};

function row(overrides: Partial<Last24hRowView> = {}): Last24hRowView {
  return {
    postId: 'post-1',
    personaId: QUERY.personaId,
    provider: 'youtube',
    accountId: 'UC1',
    externalId: 'v1',
    publishedAt: '2026-12-04T12:00:00.000Z',
    views: 5,
    likes: 1,
    comments: 0,
    saves: 0,
    baseline: 'reading',
    collectedAt: '2026-12-07T12:00:00.000Z',
    baselineCollectedAt: '2026-12-06T12:00:00.000Z',
    ...overrides,
  };
}

function payload(rows: Last24hRowView[], extras: Record<string, unknown> = {}): unknown {
  return {
    success: true,
    rows,
    totals: { views: 0, engagement: 0, videos: rows.length, measurements: rows.length },
    skipped: { noBaseline: 0, stale: 0 },
    counterResets: 0,
    truncated: false,
    asOf: '2026-12-07T12:00:00.000Z',
    ...extras,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('last 24h query', () => {
  it('forwards persona, account and provider and drops the life-window param', () => {
    expect(toLast24hQuery(QUERY)).toEqual({
      personaId: QUERY.personaId,
      accountId: 'UC1',
      provider: 'youtube',
    });
    expect(last24hUrl(toLast24hQuery(QUERY))).toBe(
      `/api/metrics/last-24h?persona=${QUERY.personaId}&account=UC1&provider=youtube`,
    );
    expect(last24hUrl(toLast24hQuery({ ...QUERY, personaId: null, accountId: null, provider: null }))).toBe(
      '/api/metrics/last-24h',
    );
  });

  it('adds only reported counters and stays unknown when none was reported', () => {
    expect(counterTotal([4, null, 1])).toBe(5);
    expect(counterTotal([null, null])).toBeNull();
    expect(counterTotal([0, 2])).toBe(2);
    expect(counterTotal([])).toBe(0);
    expect(engagementOf(row({ likes: 1, comments: null, saves: 0 }))).toBe(1);
    expect(engagementOf(row({ likes: null, comments: null, saves: null }))).toBeNull();
    expect(engagementOf(row({ likes: 0, comments: 0, saves: 0 }))).toBe(0);
    const totals = last24hTotals([
      row({ postId: 'same', views: 10, likes: 1, comments: 1, saves: 1 }),
      row({ postId: 'same', provider: 'instagram', externalId: 'ig', views: null, likes: 2, comments: 0, saves: 0 }),
    ]);
    expect(totals).toEqual({ videos: 1, measurements: 2, views: 10, engagement: 5 });
    expect(last24hTotals([
      row({ provider: 'youtube', views: 30, likes: 3, comments: 1, saves: null }),
      row({ provider: 'bluesky', externalId: 'bsky', views: null, likes: 2, comments: 0, saves: null }),
    ])).toEqual({ videos: 1, measurements: 2, views: 30, engagement: 6 });
  });

  it('counts videos left out of the gain', () => {
    expect(skippedCount({ noBaseline: 2, stale: 1 })).toBe(3);
    expect(skippedCount({ noBaseline: 0, stale: 0 })).toBe(0);
  });

  it('rejects a payload that omits counters instead of reading them as zero', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      rows: [{ ...row(), views: undefined }],
      totals: { views: 0, engagement: 0, videos: 1, measurements: 1 },
      skipped: { noBaseline: 0, stale: 0 },
      counterResets: 0,
      truncated: false,
      asOf: null,
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchLast24hMetrics(toLast24hQuery(QUERY))).resolves.toEqual({
      success: false,
      error: 'unexpected response',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/metrics/last-24h?persona=${QUERY.personaId}&account=UC1&provider=youtube`,
    );
  });

  it('returns a parsed payload and a status error without inventing rows', async () => {
    const body = payload([row({ views: null })]);
    expect(Last24hResponseSchema.safeParse(body).success).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
    const parsed = await fetchLast24hMetrics({ personaId: null, accountId: null, provider: null });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.rows[0]?.views).toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'nope' }), { status: 500 })));
    await expect(fetchLast24hMetrics({ personaId: null, accountId: null, provider: null })).resolves.toEqual({
      success: false,
      error: 'status 500',
    });

    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('offline');
    }));
    await expect(fetchLast24hMetrics({ personaId: null, accountId: null, provider: null })).resolves.toEqual({
      success: false,
      error: 'offline',
    });
  });
});
