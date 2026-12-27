import type { DailySeriesPoint } from '@/lib/youtube-analytics';
import { LIVE_MAX_POSTS, liveKey, liveTargets, type LivePost } from './live-counts';
import type { TargetSeries } from './youtube-series';

export interface DailyTotalsPoint {
  date: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
}

export interface StoredDailyTotals {
  postId: string;
  provider: string;
  externalId: string;
  days: DailyTotalsPoint[];
}

export interface CounterSeriesDeps {
  readDaily: (userId: string, postIds: string[]) => Promise<StoredDailyTotals[]>;
}

function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  return current >= previous ? current - previous : null;
}

export function dailyDeltasFromTotals(
  days: readonly DailyTotalsPoint[],
  publishedAt: string,
): DailySeriesPoint[] {
  const byDate = new Map<string, DailyTotalsPoint>();
  for (const point of days) byDate.set(point.date, point);
  const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const publishDate = publishedAt.slice(0, 10);
  const out: DailySeriesPoint[] = [];
  let previous: DailyTotalsPoint | null = null;
  for (const point of sorted) {
    if (previous === null) {
      out.push(point.date === publishDate
        ? { date: point.date, views: point.views, likes: point.likes, comments: point.comments }
        : { date: point.date, views: null, likes: null, comments: null });
    } else {
      out.push({
        date: point.date,
        views: delta(point.views, previous.views),
        likes: delta(point.likes, previous.likes),
        comments: delta(point.comments, previous.comments),
      });
    }
    previous = point;
  }
  return out;
}

export async function readCounterSeries(
  deps: CounterSeriesDeps,
  userId: string,
  posts: readonly LivePost[],
): Promise<TargetSeries[]> {
  const targets = liveTargets(posts.slice(0, LIVE_MAX_POSTS))
    .filter((target) => target.provider !== 'youtube');
  if (targets.length === 0) return [];
  const stored = await deps.readDaily(userId, [...new Set(targets.map((target) => target.postId))]);
  const byKey = new Map(stored.map((entry) => [liveKey(entry), entry]));
  return targets.map((target) => {
    const entry = byKey.get(liveKey(target));
    return {
      target,
      days: entry === undefined ? null : dailyDeltasFromTotals(entry.days, target.publishedAt),
      fetchedAt: null,
    };
  });
}
