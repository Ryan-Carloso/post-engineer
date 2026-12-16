import { describe, expect, it } from 'vitest';
import type { MetricsRowView } from '../metrics-query';
import {
  breakdownBy,
  bucketOverTime,
  countWithoutViews,
  dayKeyToDate,
  heatmapLevel,
  localDayKey,
  localPublishSlot,
  medianHeatmapByPublishTime,
  rowMetricValue,
  scatterViewsEngagement,
  topVideosByViews,
} from '../metrics-chart-data';

function row(overrides: Partial<MetricsRowView> = {}): MetricsRowView {
  return {
    postId: 'post-1',
    personaId: null,
    provider: 'youtube',
    accountId: 'UC1',
    externalId: 'v1',
    publishedAt: new Date(Date.now() - 86400000).toISOString(),
    views: 100,
    likes: 10,
    comments: 3,
    saves: 1,
    analyticsViews: null,
    engagedViews: null,
    stayedToWatchPct: null,
    averageViewDurationSeconds: null,
    averageViewPercentage: null,
    contentType: null,
    analyticsStatus: null,
    provisional: false,
    ageHours: null,
    collectedAt: '2026-10-21T12:00:00Z',
    ...overrides,
  };
}

describe('rowMetricValue', () => {
  it('returns the reported value per metric', () => {
    const item = row({ views: 5, likes: 2, comments: 1, saves: 4 });
    expect(rowMetricValue(item, 'views')).toBe(5);
    expect(rowMetricValue(item, 'likes')).toBe(2);
    expect(rowMetricValue(item, 'comments')).toBe(1);
  });

  it('sums the reported engagement parts and skips nulls', () => {
    expect(rowMetricValue(row({ likes: 2, comments: null, saves: 4 }), 'engagement')).toBe(6);
    expect(rowMetricValue(row({ likes: null, comments: null, saves: null }), 'engagement')).toBeNull();
  });

  it('is null when the row reported nothing for the metric', () => {
    expect(rowMetricValue(row({ views: null }), 'views')).toBeNull();
  });
});

describe('localDayKey', () => {
  it('buckets by the day in the given time zone, not the UTC day', () => {
    expect(localDayKey('2026-10-21T02:30:00Z', { timeZone: 'America/Sao_Paulo' })).toBe('2026-10-20');
    expect(localDayKey('2026-10-21T02:30:00Z', { timeZone: 'Europe/Berlin' })).toBe('2026-10-21');
    expect(localDayKey('2026-10-21T02:30:00Z', { timeZone: 'UTC' })).toBe('2026-10-21');
  });

  it('uses the runtime time zone by default', () => {
    const iso = '2026-10-21T02:30:00Z';
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(localDayKey(iso)).toBe(localDayKey(iso, { timeZone: zone }));
  });

  it('returns null for a missing or unparseable date', () => {
    expect(localDayKey('')).toBeNull();
    expect(localDayKey('not-a-date')).toBeNull();
  });
});

describe('dayKeyToDate', () => {
  it('reconstructs the local noon of the keyed day', () => {
    const date = dayKeyToDate('2026-10-21');
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(9);
    expect(date.getDate()).toBe(21);
  });
});

describe('bucketOverTime', () => {
  const day1 = new Date(Date.now() - 2 * 86400000).toISOString();
  const day2 = new Date(Date.now() - 86400000).toISOString();

  it('sums one metric per publish day, oldest first', () => {
    const result = bucketOverTime([
      row({ postId: 'a', publishedAt: day1, views: 10 }),
      row({ postId: 'b', publishedAt: day1, views: 5 }),
      row({ postId: 'c', publishedAt: day2, views: 7 }),
    ], 'views');
    expect(result.points).toHaveLength(2);
    expect(result.points[0].value).toBe(15);
    expect(result.points[1].value).toBe(7);
    expect(result.withoutPublishDate).toBe(0);
    expect(result.withoutMetricValue).toBe(0);
  });

  it('excludes null values from sums and counts them', () => {
    const result = bucketOverTime([
      row({ postId: 'a', publishedAt: day1, views: null }),
      row({ postId: 'b', publishedAt: day1, views: 4 }),
    ], 'views');
    const day = localDayKey(day1);
    expect(day).not.toBeNull();
    expect(result.points).toEqual([{ day, value: 4 }]);
    expect(result.withoutMetricValue).toBe(1);
  });

  it('leaves rows without a publish date out and counts them', () => {
    const result = bucketOverTime([
      row({ postId: 'a', publishedAt: '', views: 9 }),
      row({ postId: 'b', publishedAt: day1, views: 3 }),
    ], 'views');
    expect(result.points).toHaveLength(1);
    expect(result.withoutPublishDate).toBe(1);
  });

  it('emits no zero point for a day with no published video', () => {
    const result = bucketOverTime([row({ publishedAt: day1, views: 2 })], 'views');
    expect(result.points).toHaveLength(1);
  });

  it('one point per local day with day keys that format to the same local date (axis aligns)', () => {
    const sameDayA = new Date();
    sameDayA.setHours(9, 0, 0, 0);
    const sameDayB = new Date();
    sameDayB.setHours(18, 0, 0, 0);
    const otherDay = new Date(Date.now() - 86400000);
    otherDay.setHours(10, 0, 0, 0);
    const result = bucketOverTime([
      row({ postId: 'a', publishedAt: sameDayA.toISOString(), views: 10 }),
      row({ postId: 'b', publishedAt: sameDayB.toISOString(), views: 5 }),
      row({ postId: 'c', publishedAt: otherDay.toISOString(), views: 7 }),
    ], 'views');
    expect(result.points).toHaveLength(2);
    const days = result.points.map((p) => p.day);
    expect(days).toEqual([...days].sort((a, b) => a.localeCompare(b)));
    for (const point of result.points) {
      const date = dayKeyToDate(point.day);
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      expect(point.day).toBe(`${date.getFullYear()}-${month}-${day}`);
    }
    expect(result.points[0].value).toBe(7);
    expect(result.points[1].value).toBe(15);
  });
});

describe('breakdownBy', () => {
  it('totals views per provider, highest first', () => {
    const groups = breakdownBy([
      row({ postId: 'a', provider: 'youtube', views: 10 }),
      row({ postId: 'b', provider: 'instagram', views: 30 }),
      row({ postId: 'c', provider: 'youtube', views: 5 }),
    ], 'provider');
    expect(groups).toEqual([
      { key: 'instagram', value: 30 },
      { key: 'youtube', value: 15 },
    ]);
  });

  it('totals views per persona with persona-less posts under one key', () => {
    const groups = breakdownBy([
      row({ postId: 'a', personaId: 'p1', views: 10 }),
      row({ postId: 'b', personaId: null, views: 20 }),
    ], 'persona');
    expect(groups).toEqual([
      { key: 'no-persona', value: 20 },
      { key: 'p1', value: 10 },
    ]);
  });

  it('skips null views', () => {
    expect(breakdownBy([row({ views: null })], 'provider')).toEqual([]);
  });

  it('orders equal totals by key and keeps a single group', () => {
    expect(breakdownBy([
      row({ postId: 'a', provider: 'youtube', views: 10 }),
      row({ postId: 'b', provider: 'instagram', views: 10 }),
    ], 'provider')).toEqual([
      { key: 'instagram', value: 10 },
      { key: 'youtube', value: 10 },
    ]);
    expect(breakdownBy([row({ views: 7 })], 'provider')).toEqual([{ key: 'youtube', value: 7 }]);
  });

});

describe('countWithoutViews', () => {
  it('counts rows with no reported views', () => {
    expect(countWithoutViews([
      row({ postId: 'a', views: null }),
      row({ postId: 'b', views: 0 }),
      row({ postId: 'c', views: 3 }),
    ])).toBe(1);
  });
});

describe('topVideosByViews', () => {
  it('returns the most-viewed rows up to the limit', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row({ postId: `p${i}`, views: i + 1 }));
    const top = topVideosByViews(rows, 10);
    expect(top).toHaveLength(10);
    expect(top[0].views).toBe(12);
    expect(top[9].views).toBe(3);
  });

  it('never lists a row without reported views', () => {
    expect(topVideosByViews([row({ views: null })])).toEqual([]);
  });

  it('breaks view ties on the newest collection', () => {
    const top = topVideosByViews([
      row({ postId: 'old', views: 5, collectedAt: '2026-10-20T12:00:00Z' }),
      row({ postId: 'new', views: 5, collectedAt: '2026-10-21T12:00:00Z' }),
    ]);
    expect(top.map((item) => item.postId)).toEqual(['new', 'old']);
  });
});

describe('scatterViewsEngagement', () => {
  it('derives engagement and rate with the same semantics as rowMetricValue', () => {
    const result = scatterViewsEngagement([
      row({ postId: 'a', views: 100, likes: 2, comments: null, saves: 4 }),
      row({ postId: 'b', views: 50, likes: 0, comments: 0, saves: 0 }),
    ]);
    expect(result.points).toHaveLength(2);
    expect(result.points[0]).toMatchObject({ views: 100, engagement: 6, engagementRate: 0.06 });
    expect(result.points[1]).toMatchObject({ views: 50, engagement: 0, engagementRate: 0 });
    expect(result.excluded).toBe(0);
  });

  it('excludes rows with missing or zero views and rows without engagement', () => {
    const result = scatterViewsEngagement([
      row({ postId: 'a', views: null, likes: 5, comments: 1, saves: 1 }),
      row({ postId: 'b', views: 0, likes: 5, comments: 1, saves: 1 }),
      row({ postId: 'c', views: 10, likes: null, comments: null, saves: null }),
      row({ postId: 'd', views: 10, likes: 1, comments: 0, saves: 0 }),
    ]);
    expect(result.points.map((point) => point.row.postId)).toEqual(['d']);
    expect(result.excluded).toBe(3);
  });

  it('computes medians for odd and even point counts', () => {
    const odd = scatterViewsEngagement([
      row({ postId: 'a', views: 30, likes: 3, comments: 0, saves: 0 }),
      row({ postId: 'b', views: 10, likes: 2, comments: 0, saves: 0 }),
      row({ postId: 'c', views: 20, likes: 1, comments: 0, saves: 0 }),
    ]);
    expect(odd.medianViews).toBe(20);
    expect(odd.medianEngagementRate).toBeCloseTo(0.1);

    const even = scatterViewsEngagement([
      row({ postId: 'a', views: 10, likes: 1, comments: 0, saves: 0 }),
      row({ postId: 'b', views: 30, likes: 3, comments: 0, saves: 0 }),
    ]);
    expect(even.medianViews).toBe(20);
    expect(even.medianEngagementRate).toBeCloseTo(0.1);
  });

  it('groups points by provider in provider order', () => {
    const result = scatterViewsEngagement([
      row({ postId: 'a', provider: 'youtube', views: 10, likes: 1, comments: 0, saves: 0 }),
      row({ postId: 'b', provider: 'instagram', views: 20, likes: 2, comments: 0, saves: 0 }),
      row({ postId: 'c', provider: 'youtube', views: 30, likes: 3, comments: 0, saves: 0 }),
    ]);
    expect(result.byProvider.map((group) => group.provider)).toEqual(['instagram', 'youtube']);
    expect(result.byProvider[1]?.points.map((point) => point.row.postId)).toEqual(['a', 'c']);
    expect(result.points).toHaveLength(3);
  });

  it('reports null medians and no exclusions for empty input', () => {
    const result = scatterViewsEngagement([]);
    expect(result.points).toEqual([]);
    expect(result.byProvider).toEqual([]);
    expect(result.medianViews).toBeNull();
    expect(result.medianEngagementRate).toBeNull();
    expect(result.excluded).toBe(0);
  });
});

describe('localPublishSlot', () => {
  it('buckets weekday and 3h band in the given time zone, not UTC', () => {
    expect(localPublishSlot('2024-01-01T02:00:00Z', { timeZone: 'UTC' })).toEqual({ weekday: 1, band: 0 });
    expect(localPublishSlot('2024-01-01T02:00:00Z', { timeZone: 'America/Sao_Paulo' })).toEqual({ weekday: 0, band: 7 });
    expect(localPublishSlot('2024-01-01T02:00:00Z', { timeZone: 'Europe/Berlin' })).toEqual({ weekday: 1, band: 1 });
  });

  it('puts boundary hours in the band that starts at that hour', () => {
    expect(localPublishSlot('2024-01-01T00:00:00Z', { timeZone: 'UTC' })).toEqual({ weekday: 1, band: 0 });
    expect(localPublishSlot('2024-01-01T02:59:00Z', { timeZone: 'UTC' })).toEqual({ weekday: 1, band: 0 });
    expect(localPublishSlot('2024-01-01T03:00:00Z', { timeZone: 'UTC' })).toEqual({ weekday: 1, band: 1 });
    expect(localPublishSlot('2024-01-01T23:59:00Z', { timeZone: 'UTC' })).toEqual({ weekday: 1, band: 7 });
  });

  it('uses the runtime time zone by default', () => {
    const iso = '2024-01-01T02:00:00Z';
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(localPublishSlot(iso)).toEqual(localPublishSlot(iso, { timeZone: zone }));
  });

  it('returns null for a missing or unparseable date', () => {
    expect(localPublishSlot('')).toBeNull();
    expect(localPublishSlot('not-a-date')).toBeNull();
  });
});

describe('medianHeatmapByPublishTime', () => {
  function cellAt(result: ReturnType<typeof medianHeatmapByPublishTime>, weekday: number, band: number) {
    return result.cells.find((cell) => cell.weekday === weekday && cell.band === band);
  }

  function atHour(hour: number): string {
    const date = new Date(2024, 0, 1, hour, 0, 0, 0);
    return date.toISOString();
  }

  it('takes the median (not the sum) per cell, odd and even counts', () => {
    const result = medianHeatmapByPublishTime([
      row({ postId: 'a', publishedAt: atHour(9), views: 30 }),
      row({ postId: 'b', publishedAt: atHour(10), views: 10 }),
      row({ postId: 'c', publishedAt: atHour(11), views: 20 }),
      row({ postId: 'd', publishedAt: atHour(9), views: 100 }),
    ], 'views');
    expect(cellAt(result, 1, 3)).toEqual({ weekday: 1, band: 3, median: 25, count: 4 });
  });

  it('keeps every empty cell empty and out of the min/max medians', () => {
    const result = medianHeatmapByPublishTime([
      row({ postId: 'a', publishedAt: atHour(0), views: 40 }),
      row({ postId: 'b', publishedAt: atHour(21), views: 80 }),
    ], 'views');
    expect(result.cells).toHaveLength(56);
    expect(cellAt(result, 1, 0)).toEqual({ weekday: 1, band: 0, median: 40, count: 1 });
    expect(cellAt(result, 1, 7)).toEqual({ weekday: 1, band: 7, median: 80, count: 1 });
    expect(cellAt(result, 3, 4)).toEqual({ weekday: 3, band: 4, median: null, count: 0 });
    expect(result.minMedian).toBe(40);
    expect(result.maxMedian).toBe(80);
  });

  it('counts rows without a valid publish date or metric value', () => {
    const result = medianHeatmapByPublishTime([
      row({ postId: 'a', publishedAt: '', views: 9 }),
      row({ postId: 'b', publishedAt: 'not-a-date', views: 9 }),
      row({ postId: 'c', publishedAt: atHour(9), views: null }),
      row({ postId: 'd', publishedAt: atHour(9), views: 5 }),
    ], 'views');
    expect(result.withoutPublishDate).toBe(2);
    expect(result.withoutMetricValue).toBe(1);
    expect(cellAt(result, 1, 3)).toEqual({ weekday: 1, band: 3, median: 5, count: 1 });
  });

  it('medians follow the chosen metric', () => {
    const rows = [
      row({ postId: 'a', publishedAt: atHour(9), views: 100, likes: 4 }),
      row({ postId: 'b', publishedAt: atHour(10), views: 300, likes: 8 }),
    ];
    expect(cellAt(medianHeatmapByPublishTime(rows, 'views'), 1, 3)?.median).toBe(200);
    expect(cellAt(medianHeatmapByPublishTime(rows, 'likes'), 1, 3)?.median).toBe(6);
  });

  it('buckets by the given time zone', () => {
    const rows = [row({ postId: 'a', publishedAt: '2024-01-01T02:00:00Z', views: 7 })];
    const saoPaulo = medianHeatmapByPublishTime(rows, 'views', { timeZone: 'America/Sao_Paulo' });
    expect(cellAt(saoPaulo, 0, 7)).toEqual({ weekday: 0, band: 7, median: 7, count: 1 });
    expect(cellAt(saoPaulo, 1, 0)?.count).toBe(0);
  });

  it('reports null bounds and no exclusions for empty input', () => {
    const result = medianHeatmapByPublishTime([], 'views');
    expect(result.minMedian).toBeNull();
    expect(result.maxMedian).toBeNull();
    expect(result.cells.every((cell) => cell.median === null && cell.count === 0)).toBe(true);
    expect(result.withoutPublishDate).toBe(0);
    expect(result.withoutMetricValue).toBe(0);
  });
});

describe('heatmapLevel', () => {
  it('buckets medians from lowest to highest, clamping the maximum', () => {
    expect(heatmapLevel(0, 0, 100)).toBe(0);
    expect(heatmapLevel(19, 0, 100)).toBe(0);
    expect(heatmapLevel(20, 0, 100)).toBe(1);
    expect(heatmapLevel(99, 0, 100)).toBe(4);
    expect(heatmapLevel(100, 0, 100)).toBe(4);
  });

  it('uses the middle bucket when all medians are equal and -1 without a median', () => {
    expect(heatmapLevel(50, 50, 50)).toBe(2);
    expect(heatmapLevel(null, 0, 100)).toBe(-1);
    expect(heatmapLevel(50, null, null)).toBe(-1);
  });
});
