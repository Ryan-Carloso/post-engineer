import { describe, expect, it } from 'vitest';
import { MIN_COMPARED_VIDEOS } from '@/lib/experiments/prompt-comparison';
import { liftViewsByPost, totalsByPost, viewsLiftFor, type ContextMetricRow } from '../persona-context-metrics';

function row(postId: string, fields: Partial<ContextMetricRow>): ContextMetricRow {
  return {
    post_id: postId,
    provider: 'youtube',
    account_id: 'a1',
    external_id: `v-${postId}`,
    metrics_window: '7d',
    views: null,
    likes: null,
    comments: null,
    average_view_percentage: null,
    collected_at: '2026-12-05T10:00:00Z',
    ...fields,
  };
}

describe('totalsByPost', () => {
  it('keeps the highest reading per target, sums the targets and takes the newest view percentage', () => {
    const totals = totalsByPost([
      row('p1', { views: 100, likes: 4, average_view_percentage: 61.26, collected_at: '2026-12-09T10:00:00Z' }),
      row('p1', { views: 300, likes: 2, average_view_percentage: 40, collected_at: '2026-12-04T10:00:00Z' }),
      row('p1', { provider: 'instagram', external_id: 'm1', views: 50, comments: 3 }),
    ]);
    expect(totals.get('p1')).toEqual({ views: 350, likes: 4, comments: 3, averageViewPercentage: 61.3 });
  });

  it('reports nothing for a post with only empty readings', () => {
    expect(totalsByPost([row('p2', {})]).get('p2')).toEqual({ views: null, likes: null, comments: null, averageViewPercentage: null });
  });
});

describe('viewsLiftFor', () => {
  const others = Array.from({ length: MIN_COMPARED_VIDEOS }, (_, index) => row(`o${index}`, { views: (index + 1) * 100 }));
  const baseline = ['p1', ...others.map((entry) => entry.post_id)];

  it('compares the post with the median of the other baseline posts, rounded to two decimals', () => {
    const totals = totalsByPost([row('p1', { views: 1000 }), ...others]);
    expect(viewsLiftFor('p1', baseline, totals)).toBeCloseTo(3.33, 5);
  });

  it('has no lift without views or with fewer other posts than the comparison minimum', () => {
    const totals = totalsByPost([row('p1', { views: 1000 }), ...others.slice(1)]);
    expect(viewsLiftFor('p1', baseline, totals)).toBeNull();
    expect(viewsLiftFor('p9', baseline, totalsByPost(others))).toBeNull();
  });

  it('compares readings of the lift window on YouTube only', () => {
    const totals = liftViewsByPost([
      row('p1', { views: 1000 }),
      row('p1', { metrics_window: '28d', external_id: 'v-p1-late', views: 9000 }),
      row('p1', { provider: 'instagram', external_id: 'm1', views: 5000 }),
      ...others,
    ]);
    expect(viewsLiftFor('p1', baseline, totals)).toBeCloseTo(3.33, 5);
  });

  it('has no lift when the post only has a 24h reading and the baseline only 28d readings', () => {
    const totals = liftViewsByPost([
      row('p1', { metrics_window: '24h', views: 1000 }),
      ...others.map((entry) => ({ ...entry, metrics_window: '28d' })),
    ]);
    expect(viewsLiftFor('p1', baseline, totals)).toBeNull();
  });

  it('counts only baseline posts with a reading in the lift window', () => {
    const totals = liftViewsByPost([row('p1', { views: 1000 }), ...others.slice(1), row('o0', { metrics_window: '24h', views: 100 })]);
    expect(viewsLiftFor('p1', baseline, totals)).toBeNull();
  });
});
