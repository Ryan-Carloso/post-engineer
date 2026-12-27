import { describe, expect, it, vi } from 'vitest';
import { dailyDeltasFromTotals, readCounterSeries, type StoredDailyTotals } from '../counter-series';
import type { LivePost } from '../live-counts';

const PUBLISHED = '2026-12-01T10:00:00.000Z';

describe('dailyDeltasFromTotals', () => {
  it('converts cumulative totals into day-over-day deltas', () => {
    expect(dailyDeltasFromTotals([
      { date: '2026-12-08', views: 100, likes: 10, comments: 2 },
      { date: '2026-12-09', views: 130, likes: 12, comments: 2 },
      { date: '2026-12-10', views: 190, likes: 20, comments: 5 },
    ], PUBLISHED)).toEqual([
      { date: '2026-12-08', views: null, likes: null, comments: null },
      { date: '2026-12-09', views: 30, likes: 2, comments: 0 },
      { date: '2026-12-10', views: 60, likes: 8, comments: 3 },
    ]);
  });

  it('uses the first snapshot as the delta when it lands on the publish day', () => {
    expect(dailyDeltasFromTotals([
      { date: '2026-12-01', views: 40, likes: 3, comments: 1 },
      { date: '2026-12-02', views: 55, likes: 4, comments: 1 },
    ], PUBLISHED)).toEqual([
      { date: '2026-12-01', views: 40, likes: 3, comments: 1 },
      { date: '2026-12-02', views: 15, likes: 1, comments: 0 },
    ]);
  });

  it('returns null for a field whose total went down or is missing on either side', () => {
    expect(dailyDeltasFromTotals([
      { date: '2026-12-08', views: 100, likes: 10, comments: null },
      { date: '2026-12-09', views: 90, likes: null, comments: 4 },
    ], PUBLISHED)).toEqual([
      { date: '2026-12-08', views: null, likes: null, comments: null },
      { date: '2026-12-09', views: null, likes: null, comments: null },
    ]);
  });

  it('sorts snapshots by date before diffing them', () => {
    expect(dailyDeltasFromTotals([
      { date: '2026-12-10', views: 190, likes: 20, comments: 5 },
      { date: '2026-12-09', views: 130, likes: 12, comments: 2 },
    ], PUBLISHED)).toEqual([
      { date: '2026-12-09', views: null, likes: null, comments: null },
      { date: '2026-12-10', views: 60, likes: 8, comments: 3 },
    ]);
  });
});

function post(id: string, provider: string, accountId: string): LivePost {
  const outcome = provider === 'youtube'
    ? { provider, accountId, status: 'published', videoUrl: `https://www.youtube.com/shorts/${id}vid` }
    : { provider, accountId, status: 'published', postId: `${id}ext` };
  return { id, personaId: 'persona-1', publishedAt: PUBLISHED, outcomes: [outcome] };
}

describe('readCounterSeries', () => {
  it('builds delta series for non-YouTube targets and skips YouTube', async () => {
    const stored: StoredDailyTotals[] = [{
      postId: 'ig-post', provider: 'instagram', externalId: 'ig-postext',
      days: [
        { date: '2026-12-09', views: 100, likes: 10, comments: 2 },
        { date: '2026-12-10', views: 160, likes: 14, comments: 3 },
      ],
    }];
    const readDaily = vi.fn(async () => stored);
    const series = await readCounterSeries({ readDaily }, 'user-1', [
      post('ig-post', 'instagram', 'ig'),
      post('yt-post', 'youtube', 'yt'),
      post('fb-post', 'facebook', 'fb'),
    ]);
    expect(readDaily).toHaveBeenCalledWith('user-1', ['ig-post', 'fb-post']);
    expect(series.map((entry) => entry.target.provider)).toEqual(['instagram', 'facebook']);
    expect(series[0]?.days).toEqual([
      { date: '2026-12-09', views: null, likes: null, comments: null },
      { date: '2026-12-10', views: 60, likes: 4, comments: 1 },
    ]);
    expect(series[1]?.days).toBeNull();
  });

  it('returns nothing when every post is on YouTube', async () => {
    const readDaily = vi.fn(async () => []);
    await expect(readCounterSeries({ readDaily }, 'user-1', [post('yt-post', 'youtube', 'yt')])).resolves.toEqual([]);
    expect(readDaily).not.toHaveBeenCalled();
  });
});
