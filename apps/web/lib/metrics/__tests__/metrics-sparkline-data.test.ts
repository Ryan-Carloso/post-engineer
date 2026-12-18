import { describe, expect, it } from 'vitest';
import type { MetricsRowView } from '../metrics-query';
import { bucketOverTime } from '../metrics-chart-data';
import { metricsStrings as metricsStringsEn } from '@/lib/i18n/locales/en/metrics';
import { metricsStrings as metricsStringsPt } from '@/lib/i18n/locales/pt/metrics';
import { sparkline, sparklineTrend } from '../metrics-sparkline-data';

function noon(day: number): string {
  return new Date(2026, 9, day, 12, 0, 0, 0).toISOString();
}

function row(overrides: Partial<MetricsRowView> = {}): MetricsRowView {
  return {
    postId: 'post-1',
    personaId: null,
    provider: 'youtube',
    accountId: 'UC1',
    externalId: 'v1',
    publishedAt: noon(21),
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

describe('sparkline series', () => {
  it('counts measurements per publish day, oldest first, including rows with no views', () => {
    const points = sparkline([
      row({ postId: 'late', publishedAt: noon(21), views: 1000 }),
      row({ postId: 'early-a', publishedAt: noon(19), views: 1 }),
      row({ postId: 'early-b', publishedAt: noon(19), views: 1 }),
      row({ postId: 'mid', publishedAt: noon(20), views: null }),
      row({ postId: 'undated', publishedAt: '', views: 50 }),
      row({ postId: 'bad', publishedAt: 'not-a-date', views: 50 }),
    ], 'measurements');
    expect(points.points).toEqual([2, 1, 1]);
  });

  it('uses the same views and engagement buckets as the over-time chart', () => {
    const rows = [
      row({ postId: 'a', publishedAt: noon(19), views: 10, likes: 2, comments: null, saves: 4 }),
      row({ postId: 'b', publishedAt: noon(19), views: null, likes: null, comments: null, saves: null }),
      row({ postId: 'c', publishedAt: noon(21), views: 7, likes: 1, comments: 1, saves: 0 }),
      row({ postId: 'd', publishedAt: noon(20), views: 4, likes: 0, comments: 0, saves: 3 }),
      row({ postId: 'e', publishedAt: '', views: 99, likes: 99, comments: 99, saves: 99 }),
    ];
    const views = sparkline(rows, 'views');
    const engagement = sparkline(rows, 'engagement');
    expect(views.points).toEqual(bucketOverTime(rows, 'views').points.map((point) => point.value));
    expect(engagement.points).toEqual(bucketOverTime(rows, 'engagement').points.map((point) => point.value));
    expect(views.points).toEqual([10, 4, 7]);
    expect(engagement.points).toEqual([6, 3, 2]);
  });
});

describe('sparklineTrend', () => {
  it('returns null until there are three publish days', () => {
    expect(sparklineTrend([])).toBeNull();
    expect(sparklineTrend([4])).toBeNull();
    expect(sparklineTrend([1, 100])).toBeNull();
    expect(sparkline([
      row({ postId: 'a', publishedAt: noon(19), views: 1 }),
      row({ postId: 'b', publishedAt: noon(20), views: 9 }),
    ], 'views').trend).toBeNull();
  });

  it('calls a series rising, falling, or flat from the two halves of publish days', () => {
    expect(sparklineTrend([1, 1, 10, 10])).toBe('rising');
    expect(sparklineTrend([10, 10, 1, 1])).toBe('falling');
    expect(sparklineTrend([5, 5, 5, 5])).toBe('flat');
    expect(sparklineTrend([1, 100, 1, 100])).toBe('flat');
    expect(sparklineTrend([0, 0, 0])).toBe('flat');
    expect(sparklineTrend([100, 100, 106, 106])).toBe('rising');
    expect(sparklineTrend([100, 100, 105, 105])).toBe('flat');
    expect(sparklineTrend([106, 106, 100, 100])).toBe('falling');
    expect(sparklineTrend([105, 105, 100, 100])).toBe('flat');
  });
});

describe('sparkline hint copy', () => {
  it('names rising, flat, and falling across publish days in Portuguese and English', () => {
    expect(metricsStringsEn.metrics.sparklineRising).toBe('Rising across publish days');
    expect(metricsStringsEn.metrics.sparklineFlat).toBe('Flat across publish days');
    expect(metricsStringsEn.metrics.sparklineFalling).toBe('Falling across publish days');
    expect(metricsStringsPt.metrics.sparklineRising).toBe('Em alta entre os dias de publicação');
    expect(metricsStringsPt.metrics.sparklineFlat).toBe('Estável entre os dias de publicação');
    expect(metricsStringsPt.metrics.sparklineFalling).toBe('Em queda entre os dias de publicação');
    const bothLocales = { en: metricsStringsEn, pt: metricsStringsPt };
    for (const locale of ['en', 'pt'] as const) {
      const hints = [
        bothLocales[locale].metrics.sparklineRising,
        bothLocales[locale].metrics.sparklineFlat,
        bothLocales[locale].metrics.sparklineFalling,
      ];
      for (const hint of hints) {
        expect(hint.toLowerCase()).not.toContain('last 7');
        expect(hint.toLowerCase()).not.toContain('últim');
        expect(hint.toLowerCase()).not.toContain('7d');
      }
    }
  });
});
