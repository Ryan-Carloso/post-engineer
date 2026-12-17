import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));
vi.mock('../live-counts-store', () => ({ loadLivePosts: vi.fn(), youtubeSeriesFor: vi.fn() }));

import { fetchLast24h } from '../last-24h-fetch';
import { loadLivePosts, youtubeSeriesFor } from '../live-counts-store';
import type { Last24hQuery } from '@/lib/contracts/metrics';
import type { TargetSeries } from '../youtube-series';

const USER = '11111111-2222-4333-8444-555555555555';
const PERSONA = '22222222-3333-4444-8555-666666666666';
const ACCOUNT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const supabase = { from: vi.fn() } as unknown as SupabaseClient;
const loadLivePostsMock = vi.mocked(loadLivePosts);
const youtubeSeriesForMock = vi.mocked(youtubeSeriesFor);

const POSTS = [{ postId: 'p1' }, { postId: 'p2' }];

const SERIES: TargetSeries[] = [
  {
    target: {
      postId: 'p1',
      personaId: null,
      publishedAt: '2026-12-01T10:00:00.000Z',
      provider: 'youtube',
      accountId: 'yt',
      externalId: 'p1-vid',
    },
    days: [
      { date: '2026-12-09', views: 50, likes: 1, comments: 0 },
      { date: '2026-12-10', views: 120, likes: 3, comments: 2 },
    ],
    fetchedAt: '2026-12-11T08:00:00.000Z',
  },
];

function query(overrides: Partial<Last24hQuery> = {}): Last24hQuery {
  return { personaId: null, accountId: null, provider: 'youtube', ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  loadLivePostsMock.mockResolvedValue(POSTS as never);
  youtubeSeriesForMock.mockResolvedValue(SERIES);
});

describe('fetchLast24h', () => {
  it('returns nothing for a network that has no day series, without reading posts', async () => {
    const result = await fetchLast24h(supabase, USER, query({ provider: 'instagram' }));

    expect(result).toEqual({
      rows: [],
      totals: { views: 0, engagement: 0, videos: 0, measurements: 0 },
      skipped: { noBaseline: 0, stale: 0 },
      counterResets: 0,
      truncated: false,
      asOf: null,
    });
    expect(loadLivePostsMock).not.toHaveBeenCalled();
    expect(youtubeSeriesForMock).not.toHaveBeenCalled();
  });

  it('treats an unfiltered provider as youtube', async () => {
    const result = await fetchLast24h(supabase, USER, query({ provider: null }));

    expect(loadLivePostsMock).toHaveBeenCalledTimes(1);
    expect(youtubeSeriesForMock).toHaveBeenCalledTimes(1);
    expect(result.rows).toHaveLength(1);
  });

  it('computes the day from the series the store returns', async () => {
    const result = await fetchLast24h(supabase, USER, query());

    expect(result.rows.map((row) => [row.postId, row.views])).toEqual([['p1', 120]]);
    expect(result.totals).toEqual({ views: 120, engagement: 5, videos: 1, measurements: 1 });
    expect(result.asOf).not.toBeNull();
  });

  it('asks the series store for the posts it loaded, scoped to the account', async () => {
    await fetchLast24h(supabase, USER, query({ accountId: ACCOUNT }));

    expect(youtubeSeriesForMock).toHaveBeenCalledWith(supabase, USER, POSTS, ACCOUNT, { refresh: 'background' });
  });

  it('passes the persona filter through, and the cross-persona option when given', async () => {
    await fetchLast24h(supabase, USER, query({ personaId: PERSONA }));
    expect(loadLivePostsMock).toHaveBeenLastCalledWith(supabase, USER, { personaId: PERSONA, personaIds: null });

    await fetchLast24h(supabase, USER, query({ personaId: PERSONA }), { personaIds: [PERSONA] });
    expect(loadLivePostsMock).toHaveBeenLastCalledWith(supabase, USER, { personaId: PERSONA, personaIds: [PERSONA] });
  });

  it('returns an empty day when the user has no live posts', async () => {
    loadLivePostsMock.mockResolvedValue([] as never);
    youtubeSeriesForMock.mockResolvedValue([]);

    const result = await fetchLast24h(supabase, USER, query());

    expect(result.rows).toEqual([]);
    expect(result.totals.views).toBe(0);
    expect(result.asOf).toBeNull();
  });
});
