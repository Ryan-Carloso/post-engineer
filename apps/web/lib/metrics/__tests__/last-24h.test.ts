import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../live-counts-store', () => ({ loadLivePosts: vi.fn(), youtubeSeriesFor: vi.fn() }));

import { computeLastDay } from '../last-24h';
import { fetchLast24h } from '../last-24h-fetch';
import { loadLivePosts, youtubeSeriesFor } from '../live-counts-store';
import type { TargetSeries } from '../youtube-series';

function series(postId: string, days: TargetSeries['days'], publishedAt = '2026-12-01T10:00:00.000Z'): TargetSeries {
  return {
    target: { postId, personaId: null, publishedAt, provider: 'youtube', accountId: 'yt', externalId: `${postId}-vid` },
    days,
    fetchedAt: '2026-12-11T08:00:00.000Z',
  };
}

describe('computeLastDay', () => {
  it('reads the latest Analytics day per YouTube video', () => {
    const result = computeLastDay([
      series('a', [
        { date: '2026-12-09', views: 50, likes: 1, comments: 0 },
        { date: '2026-12-10', views: 120, likes: 3, comments: 2 },
      ]),
      series('b', [{ date: '2026-12-10', views: 400, likes: 10, comments: 1 }]),
    ]);
    expect(result.rows.map((row) => [row.postId, row.views])).toEqual([['b', 400], ['a', 120]]);
    expect(result.rows[1]).toMatchObject({
      baseline: 'reading',
      collectedAt: '2026-12-11T00:00:00.000Z',
      baselineCollectedAt: '2026-12-10T00:00:00.000Z',
      saves: null,
    });
    expect(result.totals).toEqual({ views: 520, engagement: 16, videos: 2, measurements: 2 });
    expect(result.asOf).toBe('2026-12-11T00:00:00.000Z');
  });

  it('calls a single day that starts before the video was published a lifetime reading', () => {
    const result = computeLastDay([
      series('a', [{ date: '2026-12-10', views: 80, likes: 0, comments: 0 }], '2026-12-10T15:00:00.000Z'),
    ]);
    expect(result.rows[0]).toMatchObject({ baseline: 'lifetime', baselineCollectedAt: null });
  });

  it('counts videos without a series as missing a baseline', () => {
    const result = computeLastDay([series('a', null), series('b', [])]);
    expect(result.rows).toEqual([]);
    expect(result.skipped).toEqual({ noBaseline: 2, stale: 0 });
    expect(result.asOf).toBeNull();
  });
});

describe('fetchLast24h', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadLivePosts).mockResolvedValue([]);
    vi.mocked(youtubeSeriesFor).mockResolvedValue([
      series('a', [{ date: '2026-12-10', views: 9, likes: 1, comments: 1 }]),
    ]);
  });

  it('answers nothing for a network other than YouTube without reading', async () => {
    const result = await fetchLast24h({} as never, 'user-1', { personaId: null, accountId: null, provider: 'instagram' });
    expect(result.rows).toEqual([]);
    expect(loadLivePosts).not.toHaveBeenCalled();
  });

  it('reads the YouTube series for the scoped posts and account', async () => {
    const client = { marker: 1 } as never;
    const result = await fetchLast24h(
      client, 'user-1', { personaId: 'p1', accountId: 'yt', provider: 'youtube' }, { personaIds: ['p1'] },
    );
    expect(loadLivePosts).toHaveBeenCalledWith(client, 'user-1', { personaId: 'p1', personaIds: ['p1'] });
    expect(youtubeSeriesFor).toHaveBeenCalledWith(client, 'user-1', [], 'yt', { refresh: 'background' });
    expect(result.totals.views).toBe(9);
  });
});
