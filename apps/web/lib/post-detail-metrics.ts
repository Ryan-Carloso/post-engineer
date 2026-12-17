import type { SupabaseClient } from '@supabase/supabase-js';

import { METRICS_WINDOWS, isAnalyticsStatus, isMetricsWindow, type MetricsWindow } from '@/lib/contracts/metrics';
import { ageHoursOf, isProvisional, stayedToWatchPct } from '@/lib/metrics/metrics-query';
import { isSocialProvider } from '@/lib/providers/registry';
import { logger } from '@/lib/logger';
import type { LivePost } from '@/lib/metrics/live-counts';
import { liveCountsForPosts, youtubeSeriesFor } from '@/lib/metrics/live-counts-store';
import { cumulativeDays, type TargetSeries } from '@/lib/metrics/youtube-series';
import type { LiveCountView } from '@/lib/metrics/metrics-query';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import type { PostDailyMetric, PostMetricEntry, PostMetricsWindow } from './slot-detail';

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isCollected(provider: string, analyticsStatus: string | null): boolean {
  if (provider !== 'youtube') return true;
  return analyticsStatus !== null && analyticsStatus !== 'scope_missing';
}

export async function readPostMetrics(
  supabase: SupabaseClient,
  slotId: string,
  userId: string,
  personaScope: readonly string[] | null,
  personaId: string | null,
  publishedAt: string | null,
): Promise<PostMetricsWindow[]> {
  const empty: PostMetricsWindow[] = METRICS_WINDOWS.map((window) => ({ window, entries: [] }));
  const { data, error } = await supabase
    .from('post_metrics')
    .select(
      'post_id, persona_id, provider, account_id, external_id, metrics_window, views, likes, comments, saves, collected_at, age_seconds, analytics_status, analytics_views, engaged_views, average_view_duration_seconds, average_view_percentage, content_type, analytics_end_date',
    )
    .eq('user_id', userId)
    .eq('post_id', slotId)
    .order('collected_at', { ascending: false })
    .limit(60);
  if (error) {
    logger.error('[post-detail] post metrics lookup failed', error, { slotId });
    return empty;
  }
  const rows = Array.isArray(data) ? data : [];
  const byWindow = new Map<MetricsWindow, Map<string, PostMetricEntry>>();
  for (const window of METRICS_WINDOWS) byWindow.set(window, new Map());
  for (const raw of rows) {
    const record = raw as Record<string, unknown>;
    const provider = record.provider;
    const window = record.metrics_window;
    if (!isSocialProvider(provider)) continue;
    if (!isMetricsWindow(window)) continue;
    if (typeof record.account_id !== 'string' || typeof record.external_id !== 'string') continue;
    if (typeof record.collected_at !== 'string') continue;
    if (personaScope !== null && personaId !== null && record.persona_id !== personaId) continue;
    const analyticsStatus = isAnalyticsStatus(record.analytics_status) ? record.analytics_status : null;
    const key = `${provider}:${record.account_id}:${record.external_id}`;
    const bucket = byWindow.get(window);
    if (bucket === undefined || bucket.has(key)) continue;
    bucket.set(key, {
      postId: typeof record.post_id === 'string' ? record.post_id : slotId,
      personaId: typeof record.persona_id === 'string' ? record.persona_id : null,
      provider,
      accountId: record.account_id,
      externalId: record.external_id,
      publishedAt: publishedAt ?? record.collected_at,
      views: numberOrNull(record.views),
      likes: numberOrNull(record.likes),
      comments: numberOrNull(record.comments),
      saves: numberOrNull(record.saves),
      analyticsViews: numberOrNull(record.analytics_views),
      engagedViews: numberOrNull(record.engaged_views),
      stayedToWatchPct: stayedToWatchPct(numberOrNull(record.engaged_views), numberOrNull(record.analytics_views)),
      averageViewDurationSeconds: numberOrNull(record.average_view_duration_seconds),
      averageViewPercentage: numberOrNull(record.average_view_percentage),
      contentType: typeof record.content_type === 'string' ? record.content_type : null,
      analyticsStatus,
      provisional: isProvisional(typeof record.analytics_end_date === 'string' ? record.analytics_end_date : null, record.collected_at),
      collected: isCollected(provider, analyticsStatus),
      collectedAt: record.collected_at,
      ageHours: ageHoursOf(record.age_seconds),
    });
  }
  return METRICS_WINDOWS.map((window) => ({ window, entries: [...(byWindow.get(window)?.values() ?? [])] }));
}

function dailyMetricsFromSeries(series: readonly TargetSeries[]): PostDailyMetric[] {
  const daily: PostDailyMetric[] = [];
  for (const entry of series) {
    if (entry.days === null) continue;
    for (const day of cumulativeDays(entry.days)) {
      daily.push({
        provider: entry.target.provider,
        externalId: entry.target.externalId,
        views: day.views,
        likes: day.likes,
        comments: day.comments,
        saves: null,
        collectedAt: `${day.date}T23:59:59.000Z`,
        snapshotDate: day.date,
      });
    }
  }
  return daily;
}

export interface LivePostMetrics {
  live: LiveCountView[];
  dailyMetrics: PostDailyMetric[];
}

export async function readLivePostMetrics(userId: string, post: LivePost): Promise<LivePostMetrics> {
  const supabase = createSupabaseServiceClient();
  const filter = { provider: null, accountId: null };
  const [live, dailyMetrics] = await Promise.all([
    liveCountsForPosts(supabase, userId, [post], filter, { refresh: 'background' }),
    youtubeSeriesFor(supabase, userId, [post], null, { refresh: 'background' })
      .then(dailyMetricsFromSeries)
      .catch((error: unknown) => {
        logger.warn('[post-detail] YouTube daily series unavailable', {
          slotId: post.id,
          error: error instanceof Error ? error.message : String(error),
        });
        return [] as PostDailyMetric[];
      }),
  ]);
  return { live, dailyMetrics };
}
