import type { DailySeriesPoint } from '@/lib/youtube-analytics';
import type { MetricsTarget } from './post-metrics';
import {
  dispatchRefresh,
  LIVE_BUDGET_MS,
  LIVE_MAX_POSTS,
  liveKey,
  liveTargets,
  runWithinBudget,
  type LiveFilter,
  type LiveLogger,
  type LivePost,
  type LiveRefreshOptions,
  type LiveTarget,
} from './live-counts';

export interface StoredSeries {
  postId: string;
  provider: string;
  externalId: string;
  days: DailySeriesPoint[] | null;
  fetchedAt: string | null;
}

export interface SeriesDeps {
  claim: (userId: string, targets: LiveTarget[], now: Date) => Promise<Set<string>>;
  readSeries: (userId: string, postIds: string[]) => Promise<StoredSeries[]>;
  fetchSeries: (userId: string, target: LiveTarget) => Promise<DailySeriesPoint[] | null>;
  saveSeries: (userId: string, target: LiveTarget, days: DailySeriesPoint[] | null, fetchedAt: Date) => Promise<void>;
  resolveTarget: (userId: string, target: MetricsTarget) => Promise<MetricsTarget | null>;
  now: () => Date;
  logger: LiveLogger;
}

export interface TargetSeries {
  target: LiveTarget;
  days: DailySeriesPoint[] | null;
  fetchedAt: string | null;
  provisional?: boolean;
}

function countOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function parseDailySeries(value: unknown): DailySeriesPoint[] | null {
  if (!Array.isArray(value)) return null;
  const days: DailySeriesPoint[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue;
    const point = raw as Record<string, unknown>;
    if (typeof point.date !== 'string') continue;
    days.push({
      date: point.date,
      views: countOrNull(point.views),
      likes: countOrNull(point.likes),
      comments: countOrNull(point.comments),
    });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

async function refreshSeries(deps: SeriesDeps, userId: string, target: LiveTarget): Promise<void> {
  try {
    const resolved = await deps.resolveTarget(userId, target);
    if (resolved === null) return;
    const owned = { ...target, accountId: resolved.accountId };
    await deps.saveSeries(userId, owned, await deps.fetchSeries(userId, owned), deps.now());
  } catch (error) {
    deps.logger.warn('[metrics-live] YouTube daily series not read', {
      postId: target.postId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function readYouTubeSeries(
  deps: SeriesDeps,
  userId: string,
  posts: readonly LivePost[],
  filter: Omit<LiveFilter, 'provider'> = { accountId: null },
  options: LiveRefreshOptions = {},
): Promise<TargetSeries[]> {
  const targets = liveTargets(posts.slice(0, options.maxPosts ?? LIVE_MAX_POSTS), { provider: 'youtube', accountId: filter.accountId });
  if (targets.length === 0) return [];
  const startedAt = deps.now();
  const claimed = await deps.claim(userId, targets, startedAt);
  const stale = targets.filter((target) => claimed.has(liveKey(target)));
  await dispatchRefresh(async () => {
    await runWithinBudget(
      stale,
      (target) => refreshSeries(deps, userId, target),
      { now: deps.now, startedAt, budgetMs: LIVE_BUDGET_MS },
    );
  }, options);
  const stored = await deps.readSeries(userId, [...new Set(targets.map((target) => target.postId))]);
  const byKey = new Map(stored.map((series) => [liveKey(series), series]));
  return targets.map((target) => {
    const series = byKey.get(liveKey(target));
    return { target, days: series?.days ?? null, fetchedAt: series?.fetchedAt ?? null };
  });
}

export interface CumulativeDay {
  date: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
}

function addCount(total: number | null, value: number | null): number | null {
  if (value === null) return total;
  return (total ?? 0) + value;
}

export function cumulativeDays(days: readonly DailySeriesPoint[]): CumulativeDay[] {
  const out: CumulativeDay[] = [];
  let views: number | null = null;
  let likes: number | null = null;
  let comments: number | null = null;
  for (const day of days) {
    views = addCount(views, day.views);
    likes = addCount(likes, day.likes);
    comments = addCount(comments, day.comments);
    out.push({ date: day.date, views, likes, comments });
  }
  return out;
}
