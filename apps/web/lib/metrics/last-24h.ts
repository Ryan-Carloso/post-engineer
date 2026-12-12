import { METRICS_ROW_LIMIT, type Last24hResponse, type Last24hRowView } from './metrics-query';
import type { TargetSeries } from './youtube-series';

export type Last24hComputed = Omit<Last24hResponse, 'success'>;

const DAY_MS = 24 * 60 * 60 * 1000;

function compareRows(a: Last24hRowView, b: Last24hRowView): number {
  if (a.views === null && b.views !== null) return 1;
  if (a.views !== null && b.views === null) return -1;
  if (a.views !== null && b.views !== null && a.views !== b.views) return b.views - a.views;
  return b.collectedAt.localeCompare(a.collectedAt)
    || a.postId.localeCompare(b.postId)
    || a.externalId.localeCompare(b.externalId);
}

function dayStart(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

export function computeLastDay(series: readonly TargetSeries[]): Last24hComputed {
  const rows: Last24hRowView[] = [];
  let noBaseline = 0;
  for (const entry of series) {
    const latest = entry.days?.at(-1);
    if (latest === undefined || Number.isNaN(dayStart(latest.date))) {
      noBaseline += 1;
      continue;
    }
    const start = dayStart(latest.date);
    const published = Date.parse(entry.target.publishedAt);
    const lifetime = entry.days?.length === 1 && !Number.isNaN(published) && published >= start;
    rows.push({
      postId: entry.target.postId,
      personaId: entry.target.personaId,
      provider: entry.target.provider,
      accountId: entry.target.accountId,
      externalId: entry.target.externalId,
      publishedAt: entry.target.publishedAt,
      views: latest.views,
      likes: latest.likes,
      comments: latest.comments,
      saves: null,
      baseline: lifetime ? 'lifetime' : 'reading',
      collectedAt: new Date(start + DAY_MS).toISOString(),
      baselineCollectedAt: lifetime ? null : new Date(start).toISOString(),
    });
  }
  rows.sort(compareRows);
  const kept = rows.slice(0, METRICS_ROW_LIMIT);
  let views = 0;
  let engagement = 0;
  for (const row of kept) {
    views += row.views ?? 0;
    engagement += (row.likes ?? 0) + (row.comments ?? 0);
  }
  return {
    rows: kept,
    totals: { views, engagement, videos: new Set(kept.map((row) => row.postId)).size, measurements: kept.length },
    skipped: { noBaseline, stale: 0 },
    counterResets: 0,
    truncated: rows.length > METRICS_ROW_LIMIT,
    asOf: kept.reduce<string | null>(
      (max, row) => (max === null || row.collectedAt > max ? row.collectedAt : max),
      null,
    ),
  };
}
