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

const AFTER_DAILY_READ_MS = 75 * 60 * 1000;

function firstReadableDays(publishedAt: string): string[] {
  const readAfter = new Date(Date.parse(publishedAt) + AFTER_DAILY_READ_MS);
  return [publishedAt.slice(0, 10), readAfter.toISOString().slice(0, 10)];
}

export function dailyDeltasFromTotals(
  days: readonly DailyTotalsPoint[],
  publishedAt: string,
): DailySeriesPoint[] {
  const byDate = new Map<string, DailyTotalsPoint>();
  for (const point of days) byDate.set(point.date, point);
  const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const firstDays = firstReadableDays(publishedAt);
  const out: DailySeriesPoint[] = [];
  let previous: DailyTotalsPoint | null = null;
  for (const point of sorted) {
    if (previous === null) {
      out.push(firstDays.includes(point.date)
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

const DAY_MS = 24 * 60 * 60 * 1000;

function isNextDay(date: string, previous: string): boolean {
  return Date.parse(date) - Date.parse(previous) === DAY_MS;
}

function singleDayDeltas(days: readonly DailySeriesPoint[]): DailySeriesPoint[] {
  return days.filter((day, index) => index === 0 || isNextDay(day.date, days[index - 1].date));
}

interface ReportedReading {
  key: string;
  accountId: string;
  readAt: number;
  lastDay: string;
}

function readingTime(entry: TargetSeries): number {
  return entry.fetchedAt === null ? Number.NEGATIVE_INFINITY : Date.parse(entry.fetchedAt);
}

function reportedReadings(youtube: readonly TargetSeries[]): ReportedReading[] {
  return youtube.flatMap((entry) => {
    const lastDay = entry.days?.filter((day) => day.views !== null).at(-1)?.date;
    if (lastDay === undefined) return [];
    return [{ key: liveKey(entry.target), accountId: entry.target.accountId, readAt: readingTime(entry), lastDay }];
  });
}

function lastKnownDay(video: TargetSeries, readings: readonly ReportedReading[]): string | undefined {
  const key = liveKey(video.target);
  const readAt = readingTime(video);
  return readings
    .filter((reading) => reading.key === key || (reading.accountId === video.target.accountId && reading.readAt <= readAt))
    .map((reading) => reading.lastDay)
    .sort()
    .at(-1);
}

export function withProvisionalYouTubeDays(
  youtube: readonly TargetSeries[],
  counters: readonly TargetSeries[],
): TargetSeries[] {
  const readings = reportedReadings(youtube);
  const videos = new Map(youtube.map((entry) => [liveKey(entry.target), entry]));
  const recent = counters.map((entry): TargetSeries => {
    if (entry.target.provider !== 'youtube') return entry;
    if (entry.days === null) return { ...entry, provisional: true };
    const video = videos.get(liveKey(entry.target));
    const lastDay = video === undefined ? undefined : lastKnownDay(video, readings);
    const days = singleDayDeltas(entry.days)
      .filter((day) => lastDay === undefined || day.date > lastDay);
    return { ...entry, days, provisional: true };
  });
  return [...youtube, ...recent];
}

export async function readCounterSeries(
  deps: CounterSeriesDeps,
  userId: string,
  posts: readonly LivePost[],
  maxPosts: number = LIVE_MAX_POSTS,
): Promise<TargetSeries[]> {
  const targets = liveTargets(posts.slice(0, maxPosts));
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
