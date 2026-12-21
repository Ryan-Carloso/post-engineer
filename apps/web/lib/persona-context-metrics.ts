import { z } from 'zod';
import { liftAgainstOthers } from '@/lib/experiments/prompt-comparison';
import { PERSONA_CONTEXT_LIFT_MIN_OTHERS, PERSONA_CONTEXT_LIFT_WINDOW } from '@/lib/contracts/persona-context';
import type { MetricsWindow } from '@/lib/contracts/metrics';

export const LIFT_METRICS_WINDOW: MetricsWindow = PERSONA_CONTEXT_LIFT_WINDOW;
export const LIFT_PROVIDER = 'youtube';
export const CONTEXT_METRIC_COLUMNS =
  'post_id, provider, account_id, external_id, metrics_window, views, likes, comments, average_view_percentage, collected_at';

export const ContextMetricRowSchema = z.object({
  post_id: z.string().min(1),
  provider: z.string(),
  account_id: z.string(),
  external_id: z.string(),
  metrics_window: z.string().min(1),
  views: z.number().nullable(),
  likes: z.number().nullable(),
  comments: z.number().nullable(),
  average_view_percentage: z.number().nullable(),
  collected_at: z.string(),
});

export type ContextMetricRow = z.infer<typeof ContextMetricRowSchema>;

export interface ContextPostTotals {
  views: number | null;
  likes: number | null;
  comments: number | null;
  averageViewPercentage: number | null;
}

interface Counts {
  views: number | null;
  likes: number | null;
  comments: number | null;
}

const EMPTY_COUNTS: Counts = { views: null, likes: null, comments: null };

function maxOrNull(current: number | null, value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return current;
  return current === null ? value : Math.max(current, value);
}

function sumOrNull(left: number | null, right: number | null): number | null {
  if (left === null) return right;
  if (right === null) return left;
  return left + right;
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function newestViewPercentage(rows: readonly ContextMetricRow[]): Map<string, number> {
  const newest = new Map<string, { at: string; value: number }>();
  for (const row of rows) {
    if (row.average_view_percentage === null || !Number.isFinite(row.average_view_percentage)) continue;
    const current = newest.get(row.post_id);
    if (current === undefined || row.collected_at > current.at) {
      newest.set(row.post_id, { at: row.collected_at, value: row.average_view_percentage });
    }
  }
  return new Map([...newest].map(([postId, entry]) => [postId, roundTo(entry.value, 1)]));
}

export function totalsByPost(rows: readonly ContextMetricRow[]): Map<string, ContextPostTotals> {
  const perTarget = new Map<string, { postId: string; counts: Counts }>();
  for (const row of rows) {
    const key = `${row.post_id}:${row.provider}:${row.account_id}:${row.external_id}`;
    const entry = perTarget.get(key) ?? { postId: row.post_id, counts: EMPTY_COUNTS };
    entry.counts = {
      views: maxOrNull(entry.counts.views, row.views),
      likes: maxOrNull(entry.counts.likes, row.likes),
      comments: maxOrNull(entry.counts.comments, row.comments),
    };
    perTarget.set(key, entry);
  }
  const counts = new Map<string, Counts>();
  for (const { postId, counts: target } of perTarget.values()) {
    const current = counts.get(postId) ?? EMPTY_COUNTS;
    counts.set(postId, {
      views: sumOrNull(current.views, target.views),
      likes: sumOrNull(current.likes, target.likes),
      comments: sumOrNull(current.comments, target.comments),
    });
  }
  const percentages = newestViewPercentage(rows);
  return new Map(
    [...counts].map(([postId, total]) => {
      const averageViewPercentage = percentages.get(postId);
      return [postId, { ...total, averageViewPercentage: averageViewPercentage === undefined ? null : averageViewPercentage }];
    }),
  );
}

export function liftViewsByPost(rows: readonly ContextMetricRow[]): Map<string, ContextPostTotals> {
  return totalsByPost(rows.filter((row) => row.metrics_window === LIFT_METRICS_WINDOW && row.provider === LIFT_PROVIDER));
}

export function viewsLiftFor(
  postId: string,
  baselinePostIds: readonly string[],
  totals: ReadonlyMap<string, ContextPostTotals>,
): number | null {
  const own = totals.get(postId)?.views;
  if (own === undefined || own === null) return null;
  const others = baselinePostIds.flatMap((id) => {
    const views = id === postId ? null : totals.get(id)?.views;
    return views === undefined || views === null ? [] : [views];
  });
  if (others.length < PERSONA_CONTEXT_LIFT_MIN_OTHERS) return null;
  const lift = liftAgainstOthers([own, ...others], 0);
  return lift === null ? null : roundTo(lift, 2);
}
