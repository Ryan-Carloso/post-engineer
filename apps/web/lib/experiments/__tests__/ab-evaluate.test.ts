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
    const posts = arms([100, 100, 100, 100, 100, 100], [100, 100, 100, 100, 100]);
    expect(evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, BASELINE)).toBeNull();
  });

  it('does not count a post without views for a views test', () => {
    const posts = [...arms([100, 100, 100, 100, 100], [100, 100, 100, 100, 100, 100]), post('a', 30, null, 40)];
    expect(evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, BASELINE)).toBeNull();
  });

  it('drops a pair whose metric is missing instead of pairing later posts by rank', () => {
    const posts = [
      post('a', 1, null, 40),
      ...[100, 100, 100, 100, 100, 100].map((views, index) => post('a', index * 2 + 3, views, 40)),
      post('b', 2, 150, 40),
      ...[90, 90, 90, 90, 90, 90].map((views, index) => post('b', index * 2 + 4, views, 40)),
    ];
    const result = evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, BASELINE);
    expect(result).toMatchObject({ pairs: 6, leader: 'a', label: 'clear', pValue: 0.0313, difference: -10 });
    expect(result?.arms.a).toMatchObject({ posts: 6, median: 100 });
    expect(result?.arms.b).toMatchObject({ posts: 6, median: 90 });
  });

  it('finishes a views test on raw 7d views without an account baseline, leaving the arm lift empty', () => {
    const posts = arms([100, 100, 100, 100, 100, 100], [200, 200, 200, 200, 200, 200]);
    const result = evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, { views: [100, 100, 100, 100], retention: [] });
    expect(result).toMatchObject({ pairs: 6, label: 'clear', leader: 'b', difference: 100 });
    expect(result?.arms.a).toMatchObject({ median: 100, lift: null, pValue: null, label: 'insufficient', direction: null });
    expect(result?.arms.b).toMatchObject({ median: 200, lift: null, pValue: null, label: 'insufficient', direction: null });
  });

  it('calls B the clear leader on 7d views when it wins every pair, with each arm lift against the account median', () => {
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
      difference: 125,
    });
    expect(result?.arms.b).toMatchObject({ posts: 6, median: 207.5, lift: 2.08, direction: 'above' });
    expect(result?.arms.a).toMatchObject({ posts: 6, median: 82.5, lift: 0.83, direction: 'below' });
  });

  it('pairs the same posts whatever the account baseline, so the leader never depends on it', () => {
    const posts = arms([80, 90, 70, 85, 95, 75], [200, 210, 190, 220, 230, 205]);
    const withBaseline = evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, BASELINE);
    const otherBaseline = evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, { views: [400, 400, 400, 400, 400], retention: [] });
    expect(otherBaseline).toMatchObject({ label: withBaseline?.label, leader: withBaseline?.leader, pValue: withBaseline?.pValue, difference: withBaseline?.difference });
    expect(otherBaseline?.arms.b).toMatchObject({ lift: 0.52 });
  });

  it('uses only the first target posts of each arm by publish time', () => {
    const posts = [...arms([100, 100, 100, 100, 100, 100], [100, 100, 100, 100, 100, 100]), post('b', 28, 9_000, 40)];
    const result = evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, BASELINE);
    expect(result).toMatchObject({ pairs: 6, leader: null, difference: 0 });
    expect(result?.arms.b.posts).toBe(6);
  });

  it('leaves tied pairs out of the sign test, so too few decided pairs stay insufficient', () => {
    const posts = arms([100, 100, 100, 100, 100, 100], [100, 100, 200, 200, 200, 200]);
    const result = evaluateTest({ metric: 'views_lift', targetPerVariant: 6 }, posts, BASELINE);
    expect(result).toMatchObject({ pairs: 6, label: 'insufficient', leader: 'b', pValue: 0.125 });
  });

  it('compares a hook test on retention and its lift against the account retention', () => {
    const posts = [
      ...[60, 62, 58, 61, 63, 59].map((retention, index) => post('a', index * 2 + 1, 100, retention)),
      ...[40, 41, 39, 42, 38, 43].map((retention, index) => post('b', index * 2 + 2, 100, retention)),
    ];
    const result = evaluateTest({ metric: 'retention', targetPerVariant: 6 }, posts, BASELINE);
    expect(result).toMatchObject({ metric: 'retention', pairs: 6, leader: 'a', difference: -20, label: 'clear' });
    expect(result?.arms.a).toMatchObject({ median: 60.5, lift: 1.21, direction: 'above' });
    expect(result?.arms.b).toMatchObject({ median: 40.5, lift: 0.81, direction: 'below' });
  });

  it('still finishes a hook test without account retention to compare with, leaving the arm lift empty', () => {
    const posts = [
      ...[60, 62, 58, 61, 63, 59].map((retention, index) => post('a', index * 2 + 1, 100, retention)),
      ...[40, 41, 39, 42, 38, 43].map((retention, index) => post('b', index * 2 + 2, 100, retention)),
    ];
    const result = evaluateTest({ metric: 'retention', targetPerVariant: 6 }, posts, { views: [], retention: [] });
    expect(result?.arms.a).toMatchObject({ lift: null, pValue: null, label: 'insufficient', direction: null });
    expect(result?.leader).toBe('a');
  });
});
