import { describe, expect, it } from 'vitest';
import { ExperimentResultSchema } from '@/lib/contracts/experiment-tests';
import { evaluateTest, type MeasuredTestPost } from '../ab-evaluate';

const BASELINE = { views: [100, 100, 100, 100, 100], retention: [50, 50, 50, 50, 50] };

function post(arm: 'a' | 'b', day: number, views: number | null, retention: number | null): MeasuredTestPost {
  return { postId: `${arm}-${day}`, arm, publishedAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`, views, retention };
}

function arms(aViews: number[], bViews: number[]): MeasuredTestPost[] {
  return [
    ...aViews.map((views, index) => post('a', index * 2 + 1, views, 40)),
    ...bViews.map((views, index) => post('b', index * 2 + 2, views, 40)),
  ];
}

describe('evaluateTest', () => {
  it('waits until both arms reach the target with measured posts', () => {
    const posts = arms([100, 100, 100, 100, 100], [100, 100, 100, 100]);
    expect(evaluateTest({ metric: 'views_lift', targetPerVariant: 5 }, posts, BASELINE)).toBeNull();
  });

  it('does not count a post without views for a views test', () => {
    const posts = [...arms([100, 100, 100, 100], [100, 100, 100, 100, 100]), post('a', 30, null, 40)];
    expect(evaluateTest({ metric: 'views_lift', targetPerVariant: 5 }, posts, BASELINE)).toBeNull();
  });

  it('waits for a views test while the account has fewer than 5 other posts to compare with', () => {
    const posts = arms([100, 100, 100, 100, 100], [200, 200, 200, 200, 200]);
    expect(evaluateTest({ metric: 'views_lift', targetPerVariant: 5 }, posts, { views: [100, 100, 100, 100], retention: [] })).toBeNull();
  });

  it('calls B the clear leader on views lift when it wins every pair', () => {
    const posts = arms([80, 90, 70, 85, 95, 75], [200, 210, 190, 220, 230, 205]);
    const result = evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, BASELINE);
    expect(ExperimentResultSchema.parse(result)).toEqual(result);
    expect(result).toMatchObject({
      metric: 'views_lift',
      window: '7d',
      pairs: 6,
      label: 'clear',
      leader: 'b',
      pValue: 0.0313,
      difference: 1.25,
    });
    expect(result?.arms.b).toMatchObject({ posts: 6, median: 2.08, lift: 2.08, direction: 'above' });
    expect(result?.arms.a).toMatchObject({ posts: 6, lift: 0.83, direction: 'below' });
  });

  it('uses only the first target posts of each arm by publish time', () => {
    const posts = [...arms([100, 100, 100, 100, 100], [100, 100, 100, 100, 100]), post('b', 28, 9_000, 40)];
    const result = evaluateTest({ metric: 'views_lift', targetPerVariant: 5 }, posts, BASELINE);
    expect(result).toMatchObject({ pairs: 5, label: 'no_signal', leader: null, difference: 0 });
    expect(result?.arms.b.posts).toBe(5);
  });

  it('compares a hook test on retention and its lift against the account retention', () => {
    const posts = [
      ...[60, 62, 58, 61, 63].map((retention, index) => post('a', index * 2 + 1, 100, retention)),
      ...[40, 41, 39, 42, 38].map((retention, index) => post('b', index * 2 + 2, 100, retention)),
    ];
    const result = evaluateTest({ metric: 'retention', targetPerVariant: 5 }, posts, BASELINE);
    expect(result).toMatchObject({ metric: 'retention', pairs: 5, leader: 'a', difference: -21, label: 'indicative' });
    expect(result?.arms.a).toMatchObject({ median: 61, lift: 1.22, direction: 'above' });
    expect(result?.arms.b).toMatchObject({ median: 40, lift: 0.8, direction: 'below' });
  });

  it('still finishes a hook test without account retention to compare with, leaving the arm lift empty', () => {
    const posts = [
      ...[60, 62, 58, 61, 63].map((retention, index) => post('a', index * 2 + 1, 100, retention)),
      ...[40, 41, 39, 42, 38].map((retention, index) => post('b', index * 2 + 2, 100, retention)),
    ];
    const result = evaluateTest({ metric: 'retention', targetPerVariant: 5 }, posts, { views: [], retention: [] });
    expect(result?.arms.a).toMatchObject({ lift: null, pValue: null, label: 'insufficient', direction: null });
    expect(result?.leader).toBe('a');
  });
});
