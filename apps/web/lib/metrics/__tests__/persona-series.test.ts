import { describe, expect, it } from 'vitest';
import { aggregatePersonaSeries, aggregateWhopSales, personaSeriesDays } from '../persona-series';
import { parsePersonaSeriesQuery } from '../metrics-query';
import type { TargetSeries } from '../youtube-series';

function series(
  postId: string,
  days: TargetSeries['days'],
  publishedAt = '2026-11-01T10:00:00.000Z',
  title: string | null = null,
): TargetSeries {
  return {
    target: { postId, personaId: 'persona-1', publishedAt, provider: 'youtube', accountId: 'yt', externalId: `${postId}-vid`, title },
    days,
    fetchedAt: '2026-12-11T08:00:00.000Z',
  };
}

describe('personaSeriesDays', () => {
  it('builds the ascending day list ending at the given date', () => {
    expect(personaSeriesDays(3, '2026-12-10')).toEqual(['2026-12-08', '2026-12-09', '2026-12-10']);
    expect(personaSeriesDays(1, '2026-12-10')).toEqual(['2026-12-10']);
  });
});

describe('aggregatePersonaSeries', () => {
  it('sums views and interactions per network per day inside the window only', () => {
    const result = aggregatePersonaSeries([
      series('a', [
        { date: '2026-12-03', views: 999, likes: 9, comments: 9 },
        { date: '2026-12-09', views: 50, likes: 1, comments: 0 },
        { date: '2026-12-10', views: 120, likes: 3, comments: 2 },
      ]),
      series('b', [{ date: '2026-12-10', views: 400, likes: 10, comments: 1 }]),
    ], 7, '2026-12-10');
    expect(result.days).toEqual([
      '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10',
    ]);
    expect(result.networks).toEqual([
      { provider: 'youtube', views: [null, null, null, null, null, 50, 520], interactions: [null, null, null, null, null, 1, 16], dataThrough: '2026-12-10' },
    ]);
  });

  it('ranks posts by views gained in the period regardless of publish age', () => {
    const result = aggregatePersonaSeries([
      series('old', [
        { date: '2026-12-09', views: 30, likes: 0, comments: 0 },
        { date: '2026-12-10', views: 70, likes: 0, comments: 0 },
      ], '2026-08-01T10:00:00.000Z', 'Old video'),
      series('new', [{ date: '2026-12-10', views: 40, likes: 0, comments: 0 }], '2026-12-10T09:00:00.000Z'),
      series('flat', [{ date: '2026-12-10', views: 0, likes: 5, comments: 0 }]),
    ], 7, '2026-12-10');
    expect(result.posts.map((post) => [post.postId, post.views])).toEqual([['old', 100], ['new', 40]]);
    expect(result.posts[0]).toMatchObject({ title: 'Old video', provider: 'youtube' });
  });

  it('falls back to the given end date when no series exists', () => {
    const result = aggregatePersonaSeries([], 7, '2026-12-10');
    expect(result.days).toHaveLength(7);
    expect(result.days.at(-1)).toBe('2026-12-10');
    expect(result.networks).toEqual([]);
    expect(result.posts).toEqual([]);
  });

  it('keeps null readings as gaps inside a network that has real readings', () => {
    const result = aggregatePersonaSeries([
      series('a', [
        { date: '2026-12-09', views: null, likes: null, comments: null },
        { date: '2026-12-10', views: 25, likes: null, comments: null },
      ]),
    ], 7, '2026-12-10');
    expect(result.networks).toEqual([
      { provider: 'youtube', views: [null, null, null, null, null, null, 25], interactions: [null, null, null, null, null, null, null], dataThrough: '2026-12-10' },
    ]);
  });

  it('omits a network whose readings are all null or missing', () => {
    const result = aggregatePersonaSeries([
      series('a', [{ date: '2026-12-10', views: null, likes: null, comments: null }]),
      series('b', null),
    ], 1, '2026-12-10');
    expect(result.networks).toEqual([]);
    expect(result.posts).toEqual([]);
  });

  it('always ends the window on the given end date even when the series is stale', () => {
    const result = aggregatePersonaSeries([
      series('a', [{ date: '2020-01-01', views: 10, likes: 1, comments: 0 }]),
    ], 7, '2026-12-10');
    expect(result.days).toEqual([
      '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10',
    ]);
    expect(result.networks).toEqual([]);
    expect(result.posts).toEqual([]);
  });

  it('keeps a bound network with stale data visible with its data-through date', () => {
    const result = aggregatePersonaSeries([
      series('a', [{ date: '2020-01-01', views: 10, likes: 1, comments: 0 }]),
    ], 7, '2026-12-10', ['youtube']);
    expect(result.networks).toEqual([
      {
        provider: 'youtube',
        views: [null, null, null, null, null, null, null],
        interactions: [null, null, null, null, null, null, null],
        dataThrough: '2020-01-01',
      },
    ]);
  });

  it('lists a bound network with no snapshots at all as having no daily data yet', () => {
    const result = aggregatePersonaSeries([
      series('a', [{ date: '2026-12-10', views: 25, likes: 1, comments: 0 }]),
    ], 7, '2026-12-10', ['instagram', 'youtube']);
    expect(result.networks).toEqual([
      {
        provider: 'instagram',
        views: [null, null, null, null, null, null, null],
        interactions: [null, null, null, null, null, null, null],
        dataThrough: null,
      },
      {
        provider: 'youtube',
        views: [null, null, null, null, null, null, 25],
        interactions: [null, null, null, null, null, null, 1],
        dataThrough: '2026-12-10',
      },
    ]);
  });

  it('reports no data-through date for a bound network whose snapshots are all empty', () => {
    const result = aggregatePersonaSeries([
      series('a', [
        { date: '2026-12-09', views: null, likes: null, comments: null },
        { date: '2026-12-10', views: null, likes: null, comments: null },
      ]),
    ], 7, '2026-12-10', ['youtube']);
    expect(result.networks).toEqual([
      {
        provider: 'youtube',
        views: [null, null, null, null, null, null, null],
        interactions: [null, null, null, null, null, null, null],
        dataThrough: null,
      },
    ]);
  });

  it('includes a non-YouTube post in the views-now ranking from its counter deltas', () => {
    const instagram: TargetSeries = {
      target: { postId: 'ig-1', personaId: 'persona-1', publishedAt: '2026-08-01T10:00:00.000Z', provider: 'instagram', accountId: 'ig', externalId: 'ig-1ext', title: 'Reel' },
      days: [
        { date: '2026-12-09', views: null, likes: null, comments: null },
        { date: '2026-12-10', views: 80, likes: 4, comments: 1 },
      ],
      fetchedAt: null,
    };
    const result = aggregatePersonaSeries([instagram], 7, '2026-12-10');
    expect(result.networks).toEqual([
      {
        provider: 'instagram',
        views: [null, null, null, null, null, null, 80],
        interactions: [null, null, null, null, null, null, 5],
        dataThrough: '2026-12-10',
      },
    ]);
    expect(result.posts.map((post) => [post.postId, post.views])).toEqual([['ig-1', 80]]);
  });
});

describe('aggregateWhopSales', () => {
  const days = ['2026-12-09', '2026-12-10'];

  it('counts credited sales per day and sums revenue per currency', () => {
    const result = aggregateWhopSales([
      { kind: 'new_sale', amount: '29.00', currency: 'usd', credited: true, created_at: '2026-12-09T12:00:00.000Z' },
      { kind: 'renewal', amount: '29.00', currency: 'usd', credited: true, created_at: '2026-12-10T12:00:00.000Z' },
      { kind: 'new_sale', amount: '10.50', currency: 'eur', credited: true, created_at: '2026-12-10T13:00:00.000Z' },
      { kind: 'new_sale', amount: '99.00', currency: 'usd', credited: false, created_at: '2026-12-10T14:00:00.000Z' },
      { kind: 'trial_started', amount: '0.00', currency: 'usd', credited: true, created_at: '2026-12-10T15:00:00.000Z' },
      { kind: 'new_sale', amount: '5.00', currency: 'usd', credited: true, created_at: '2026-12-01T12:00:00.000Z' },
    ], days, true);
    expect(result).toEqual({
      connected: true,
      days: ['2026-12-09', '2026-12-10'],
      sales: [1, 2],
      totalSales: 3,
      revenue: [
        { currency: 'eur', gross: '10.50' },
        { currency: 'usd', gross: '58.00' },
      ],
    });
  });

  it('reports an honest zero when nothing was sold', () => {
    expect(aggregateWhopSales([], days, false)).toEqual({ connected: false, days: ['2026-12-09', '2026-12-10'], sales: [0, 0], totalSales: 0, revenue: [] });
  });
});

describe('parsePersonaSeriesQuery', () => {
  const PERSONA = '11111111-2222-4333-8444-555555555555';

  it('accepts a persona uuid and a known period', () => {
    expect(parsePersonaSeriesQuery(new URLSearchParams(`persona=${PERSONA}&period=7d`))).toEqual({
      ok: true,
      query: { personaId: PERSONA, period: '7d' },
    });
  });

  it('rejects a missing persona, an unknown period and unknown parameters', () => {
    expect(parsePersonaSeriesQuery(new URLSearchParams('period=7d')).ok).toBe(false);
    expect(parsePersonaSeriesQuery(new URLSearchParams(`persona=${PERSONA}&period=90d`)).ok).toBe(false);
    expect(parsePersonaSeriesQuery(new URLSearchParams(`persona=${PERSONA}&period=7d&extra=1`)).ok).toBe(false);
    expect(parsePersonaSeriesQuery(new URLSearchParams('persona=nope&period=7d')).ok).toBe(false);
  });
});
