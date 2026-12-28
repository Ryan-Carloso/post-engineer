import { describe, expect, it, vi } from 'vitest';
import { dailyDeltasFromTotals, readCounterSeries, withProvisionalYouTubeDays, type StoredDailyTotals } from '../counter-series';
import type { TargetSeries } from '../youtube-series';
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

  it('keeps the first views of a post published after the reading of that day', () => {
    const next = [{ date: '2026-12-02', views: 7, likes: 1, comments: 0 }];
    expect(dailyDeltasFromTotals(next, '2026-12-01T23:20:00.000Z')).toEqual(next);
    expect(dailyDeltasFromTotals(next, '2026-12-01T21:00:00.000Z')[0]?.views).toBeNull();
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
  it('builds delta series for every network, YouTube included', async () => {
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
    expect(readDaily).toHaveBeenCalledWith('user-1', ['ig-post', 'yt-post', 'fb-post']);
    expect(series.map((entry) => entry.target.provider)).toEqual(['instagram', 'youtube', 'facebook']);
    expect(series[0]?.days).toEqual([
      { date: '2026-12-09', views: null, likes: null, comments: null },
      { date: '2026-12-10', views: 60, likes: 4, comments: 1 },
    ]);
    expect(series[1]?.days).toBeNull();
    expect(series[2]?.days).toBeNull();
  });

  it('reads nothing without posts', async () => {
    const readDaily = vi.fn(async () => []);
    await expect(readCounterSeries({ readDaily }, 'user-1', [])).resolves.toEqual([]);
    expect(readDaily).not.toHaveBeenCalled();
  });
});

function series(provider: 'youtube' | 'instagram', externalId: string, days: Array<[string, number | null]>, fetchedAt: string | null = null): TargetSeries {
  return {
    target: { postId: externalId, personaId: 'persona-1', publishedAt: PUBLISHED, provider, accountId: 'acc', externalId, title: null },
    days: days.map(([date, views]) => ({ date, views, likes: 0, comments: 0 })),
    fetchedAt,
  };
}

describe('withProvisionalYouTubeDays', () => {
  it('adds only the days YouTube has not reported on the account yet', () => {
    const reported = [
      series('youtube', 'old', [['2026-12-24', 9], ['2026-12-25', 5]], '2026-12-28T10:00:00.000Z'),
      series('youtube', 'new', [], '2026-12-28T10:00:00.000Z'),
    ];
    const [, , recent] = withProvisionalYouTubeDays(reported, [
      series('youtube', 'new', [['2026-12-24', 1], ['2026-12-25', 2], ['2026-12-26', 3], ['2026-12-27', 4]]),
    ]);
    expect(recent.provisional).toBe(true);
    expect(recent.days?.map((day) => [day.date, day.views])).toEqual([['2026-12-26', 3], ['2026-12-27', 4]]);
  });

  it('keeps the recent days of a video read before YouTube reported them on another video', () => {
    const recentDays: Array<[string, number]> = [['2026-12-24', 1], ['2026-12-25', 2], ['2026-12-26', 3]];
    const [, , , early, unread] = withProvisionalYouTubeDays([
      series('youtube', 'fresh', [['2026-12-25', 5]], '2026-12-28T10:00:00.000Z'),
      series('youtube', 'early', [['2026-12-24', 1]], '2026-12-27T10:00:00.000Z'),
      series('youtube', 'unread', []),
    ], [series('youtube', 'early', recentDays), series('youtube', 'unread', recentDays)]);
    expect(early.days?.map((day) => day.date)).toEqual(['2026-12-25', '2026-12-26']);
    expect(unread.days?.map((day) => day.date)).toEqual(['2026-12-24', '2026-12-25', '2026-12-26']);
  });

  it('never repeats a day the video itself has reported', () => {
    const [, recent] = withProvisionalYouTubeDays(
      [series('youtube', 'own', [['2026-12-25', 5]])],
      [series('youtube', 'own', [['2026-12-25', 6], ['2026-12-26', 3]])],
    );
    expect(recent.days?.map((day) => day.date)).toEqual(['2026-12-26']);
  });

  it('drops a gain that spans several days, which would land on the wrong day', () => {
    const [recent] = withProvisionalYouTubeDays([], [
      series('youtube', 'gap', [['2026-12-24', null], ['2026-12-27', 40], ['2026-12-28', 2]]),
    ]);
    expect(recent.days?.map((day) => day.date)).toEqual(['2026-12-24', '2026-12-28']);
  });

  it('leaves the other networks untouched', () => {
    const instagram = series('instagram', 'ig', [['2026-12-24', null], ['2026-12-27', 40]]);
    expect(withProvisionalYouTubeDays([], [instagram])).toEqual([instagram]);
  });
});
