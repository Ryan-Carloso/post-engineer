import { describe, expect, it, vi } from 'vitest';
import { liveKey, type LivePost, type LiveTarget } from '../live-counts';
import { cumulativeDays, parseDailySeries, readYouTubeSeries, type SeriesDeps, type StoredSeries } from '../youtube-series';

function post(id: string, provider = 'youtube'): LivePost {
  return {
    id, personaId: null, publishedAt: '2026-12-01T00:00:00.000Z',
    outcomes: [{ provider, accountId: 'yt', status: 'published', videoUrl: `https://www.youtube.com/shorts/${id}vid` }],
  };
}

describe('parseDailySeries', () => {
  it('keeps well-formed days in date order and nulls bad counts', () => {
    expect(parseDailySeries([
      { date: '2026-12-02', views: 5, likes: 'x', comments: 1 },
      { date: '2026-12-01', views: 3, likes: 1, comments: 0 },
      { views: 9 },
      null,
    ])).toEqual([
      { date: '2026-12-01', views: 3, likes: 1, comments: 0 },
      { date: '2026-12-02', views: 5, likes: null, comments: 1 },
    ]);
    expect(parseDailySeries('nope')).toBeNull();
  });
});

describe('cumulativeDays', () => {
  it('adds the days up and skips missing values', () => {
    expect(cumulativeDays([
      { date: 'a', views: 3, likes: null, comments: 1 },
      { date: 'b', views: 4, likes: 2, comments: null },
    ])).toEqual([
      { date: 'a', views: 3, likes: null, comments: 1 },
      { date: 'b', views: 7, likes: 2, comments: 1 },
    ]);
  });
});

describe('readYouTubeSeries', () => {
  it('fetches only the claimed YouTube targets and reuses stored series for the rest', async () => {
    const stored: StoredSeries[] = [
      { postId: 'b', provider: 'youtube', externalId: 'bvid', days: [{ date: '2026-12-10', views: 1, likes: 0, comments: 0 }], fetchedAt: '2026-12-10T23:30:00.000Z' },
    ];
    const deps: SeriesDeps = {
      claim: vi.fn(async (_userId: string, targets: LiveTarget[]) => new Set(targets.filter((t) => t.postId === 'a').map(liveKey))),
      readSeries: vi.fn(async () => stored),
      fetchSeries: vi.fn(async () => [{ date: '2026-12-10', views: 9, likes: 1, comments: 0 }]),
      saveSeries: vi.fn(async (_userId, target, days, at) => {
        stored.push({ postId: target.postId, provider: target.provider, externalId: target.externalId, days, fetchedAt: at.toISOString() });
      }),
      resolveTarget: vi.fn(async (_userId, target) => target),
      now: () => new Date('2026-12-11T00:00:00.000Z'),
      logger: { warn: vi.fn(), info: vi.fn() },
    };
    const result = await readYouTubeSeries(deps, 'user-1', [post('a'), post('b')]);
    expect(deps.fetchSeries).toHaveBeenCalledTimes(1);
    expect(result.map((entry) => [entry.target.postId, entry.days?.[0]?.views])).toEqual([['a', 9], ['b', 1]]);
  });

  it('reads nothing when there is no YouTube post', async () => {
    const claim = vi.fn();
    const deps = { claim } as unknown as SeriesDeps;
    expect(await readYouTubeSeries(deps, 'user-1', [])).toEqual([]);
    expect(claim).not.toHaveBeenCalled();
  });

  it('returns the stored series and hands the claimed refresh to the scheduler in the background', async () => {
    const stored: StoredSeries[] = [
      { postId: 'a', provider: 'youtube', externalId: 'avid', days: [{ date: '2026-12-10', views: 1, likes: 0, comments: 0 }], fetchedAt: '2026-12-10T23:30:00.000Z' },
    ];
    const deps: SeriesDeps = {
      claim: vi.fn(async (_userId: string, targets: LiveTarget[]) => new Set(targets.map(liveKey))),
      readSeries: vi.fn(async () => stored),
      fetchSeries: vi.fn(async () => [{ date: '2026-12-10', views: 9, likes: 1, comments: 0 }]),
      saveSeries: vi.fn(async () => undefined),
      resolveTarget: vi.fn(async (_userId, target) => target),
      now: () => new Date('2026-12-11T00:00:00.000Z'),
      logger: { warn: vi.fn(), info: vi.fn() },
    };
    const scheduled: Array<() => Promise<void>> = [];
    const result = await readYouTubeSeries(deps, 'user-1', [post('a')], { accountId: null }, {
      refresh: 'background',
      schedule: (task) => scheduled.push(task),
    });
    expect(result.map((entry) => [entry.target.postId, entry.days?.[0]?.views])).toEqual([['a', 1]]);
    expect(scheduled).toHaveLength(1);
    expect(deps.fetchSeries).not.toHaveBeenCalled();
    await scheduled[0]();
    expect(deps.fetchSeries).toHaveBeenCalledTimes(1);
  });
});
