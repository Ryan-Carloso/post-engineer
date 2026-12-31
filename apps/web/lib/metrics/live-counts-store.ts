import 'server-only';

import { after } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { DAILY_METRICS_COUNTER_PROVIDERS } from '@/lib/contracts/providers';
import { isSocialProvider } from '@/lib/providers/registry';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { analyticsDate, queryVideoDailySeries } from '@/lib/youtube-analytics';
import {
  METRICS_REFRESH_MIN_AGE_MS,
  liveKey,
  readLiveCounts,
  type LiveCountsDeps,
  type LiveFilter,
  type LivePost,
  type LiveReading,
  type LiveRefresh,
  type LiveRefreshOptions,
  type LiveTarget,
} from './live-counts';
import { METRICS_NONE, numericOrNull, type LiveCountView } from './metrics-query';
import { YOUTUBE_STATISTICS_MAX_IDS } from '@/lib/youtube';
import { collectDailySnapshots } from './daily-snapshots';
import { fetchLiveCounters, fetchYouTubeCounters } from './provider-counters';
import { createCounterBatch, type CounterBatch } from './youtube-counter-batch';
import { readCounterSeries, type DailyTotalsPoint, type StoredDailyTotals } from './counter-series';
import { parseDailySeries, readYouTubeSeries, type SeriesDeps, type TargetSeries } from './youtube-series';
import { resolveYouTubeMetricsTarget } from './youtube-account-resolution';

const LIVE_POST_SCAN = 200;
const PERSONA_SCHEDULE_SCAN = 1000;
const READ_PAGE_SIZE = 500;

export interface LivePostFilter {
  personaId: string | null;
  postId?: string;
}

export interface LiveCountsOptions {
  refresh?: LiveRefresh;
  maxPosts?: number;
}

export interface CounterSeriesOptions extends LiveCountsOptions {
  since: string;
  until: string;
}

function scheduleRefresh(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task();
  }
}

function refreshOptions(options: LiveCountsOptions): LiveRefreshOptions {
  return { refresh: options.refresh ?? 'inline', schedule: scheduleRefresh, maxPosts: options.maxPosts };
}

async function readAllRows(
  label: string,
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + READ_PAGE_SIZE - 1);
    if (error) throw new Error(`${label} failed: ${error.message}`);
    const batch = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    rows.push(...batch);
    if (batch.length < READ_PAGE_SIZE) return rows;
  }
}

async function readSchedulePersonas(
  supabase: SupabaseClient,
  userId: string,
  records: Array<Record<string, unknown>>,
): Promise<Map<string, string | null>> {
  const scheduleIds = [...new Set(records
    .map((record) => (typeof record.schedule_id === 'string' ? record.schedule_id : null))
    .filter((id): id is string => id !== null))];
  const personaBySchedule = new Map<string, string | null>();
  if (scheduleIds.length === 0) return personaBySchedule;
  const { data, error } = await supabase
    .from('schedules')
    .select('id, persona_id')
    .eq('user_id', userId)
    .in('id', scheduleIds)
    .limit(scheduleIds.length);
  if (error) throw new Error(`live schedules lookup failed: ${error.message}`);
  for (const record of Array.isArray(data) ? data : []) {
    if (typeof record.id !== 'string') continue;
    personaBySchedule.set(record.id, typeof record.persona_id === 'string' ? record.persona_id : null);
  }
  return personaBySchedule;
}

function personaMatches(filter: string | null, personaId: string | null): boolean {
  if (filter === METRICS_NONE) return personaId === null;
  return filter === null || personaId === filter;
}

function toLivePost(record: Record<string, unknown>, personaBySchedule: Map<string, string | null>): LivePost | null {
  if (typeof record.id !== 'string' || typeof record.published_at !== 'string') return null;
  const scheduleId = typeof record.schedule_id === 'string' ? record.schedule_id : null;
  return {
    id: record.id,
    personaId: scheduleId === null ? null : (personaBySchedule.get(scheduleId) ?? null),
    publishedAt: record.published_at,
    outcomes: Array.isArray(record.publish_outcomes) ? record.publish_outcomes : [],
    title: typeof record.title === 'string' ? record.title : null,
  };
}

export async function loadLivePosts(
  supabase: SupabaseClient,
  userId: string,
  filter: LivePostFilter,
): Promise<LivePost[]> {
  let select = supabase
    .from('scheduled_posts')
    .select('id, schedule_id, published_at, publish_outcomes, title')
    .eq('user_id', userId)
    .eq('status', 'published')
    .not('published_at', 'is', null);
  if (filter.postId !== undefined) select = select.eq('id', filter.postId);
  if (filter.personaId !== undefined && filter.personaId !== null && filter.personaId !== METRICS_NONE) {
    const { data: personaSchedules, error: scheduleError } = await supabase
      .from('schedules')
      .select('id')
      .eq('user_id', userId)
      .eq('persona_id', filter.personaId)
      .limit(PERSONA_SCHEDULE_SCAN);
    if (scheduleError) throw new Error(`live posts schedule lookup failed: ${scheduleError.message}`);
    const scheduleIds = (Array.isArray(personaSchedules) ? personaSchedules : [])
      .map((row) => (row as { id?: unknown }).id)
      .filter((id): id is string => typeof id === 'string');
    if (scheduleIds.length === 0) return [];
    select = select.in('schedule_id', scheduleIds);
  }
  const { data, error } = await select
    .order('published_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(LIVE_POST_SCAN);
  if (error) throw new Error(`live posts lookup failed: ${error.message}`);
  const records = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  const personaBySchedule = await readSchedulePersonas(supabase, userId, records);
  return records
    .map((record) => toLivePost(record, personaBySchedule))
    .filter((post): post is LivePost => post !== null
      && personaMatches(filter.personaId, post.personaId));
}

function claimFor(supabase: SupabaseClient, series: boolean): LiveCountsDeps['claim'] {
  return async (userId, targets, now) => {
    const { data, error } = await supabase.rpc('claim_post_metrics_refresh', {
      p_user_id: userId,
      p_targets: targets.map((target) => ({
        post_id: target.postId,
        provider: target.provider,
        account_id: target.accountId,
        external_id: target.externalId,
      })),
      p_now: now.toISOString(),
      p_min_age: `${Math.round(METRICS_REFRESH_MIN_AGE_MS / 1000)} seconds`,
      p_series: series,
    });
    if (error) throw new Error(`live refresh claim failed: ${error.message}`);
    const claimed = new Set<string>();
    for (const row of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
      if (typeof row.post_id === 'string' && typeof row.provider === 'string' && typeof row.external_id === 'string') {
        claimed.add(`${row.post_id}:${row.provider}:${row.external_id}`);
      }
    }
    return claimed;
  };
}

async function readLatestRows(
  supabase: SupabaseClient,
  userId: string,
  postIds: string[],
  columns: string,
): Promise<Array<Record<string, unknown>>> {
  if (postIds.length === 0) return [];
  return readAllRows('live readings lookup', (from, to) => supabase
    .from('post_metrics_latest')
    .select(columns)
    .eq('user_id', userId)
    .in('post_id', postIds)
    .order('id', { ascending: true })
    .range(from, to));
}

function targetMatch(supabase: SupabaseClient, userId: string, target: LiveTarget, values: Record<string, unknown>) {
  return supabase
    .from('post_metrics_latest')
    .update({ ...values, account_id: target.accountId })
    .eq('user_id', userId)
    .eq('post_id', target.postId)
    .eq('provider', target.provider)
    .eq('external_id', target.externalId);
}

function counterBatch(): CounterBatch {
  return createCounterBatch(fetchYouTubeCounters, fetchLiveCounters, YOUTUBE_STATISTICS_MAX_IDS);
}

const SNAPSHOT_KEY = 'post_id,provider,external_id';

export async function storeDailySnapshots(supabase: SupabaseClient, userId: string): Promise<number> {
  return collectDailySnapshots({
    loadPosts: (owner) => loadLivePosts(supabase, owner, { personaId: null }),
    counters: counterBatch(),
    resolveTarget: resolveYouTubeMetricsTarget,
    async save(owner, rows, fetchedAt) {
      const readings = rows.map(({ target, counters }) => ({
        post_id: target.postId,
        user_id: owner,
        provider: target.provider,
        account_id: target.accountId,
        external_id: target.externalId,
        views: counters.views,
        likes: counters.likes,
        comments: counters.comments,
        saves: counters.saves,
      }));
      const day = fetchedAt.toISOString().slice(0, 10);
      const { error } = await supabase.from('post_metrics_snapshots')
        .upsert(readings.map((reading) => ({ ...reading, day })), { onConflict: `${SNAPSHOT_KEY},day` });
      if (error) throw new Error(`daily snapshots write failed: ${error.message}`);
      const { error: latestError } = await supabase.from('post_metrics_latest')
        .upsert(readings.map((reading) => ({ ...reading, fetched_at: fetchedAt.toISOString() })), { onConflict: SNAPSHOT_KEY });
      if (latestError) throw new Error(`latest counts write failed: ${latestError.message}`);
    },
    now: () => new Date(),
    logger,
  }, userId);
}

function liveDeps(supabase: SupabaseClient): LiveCountsDeps {
  const batch = counterBatch();
  const claim = claimFor(supabase, false);
  return {
    async claim(userId, targets, now) {
      const claimed = await claim(userId, targets, now);
      batch.plan(targets.filter((target) => claimed.has(liveKey(target))));
      return claimed;
    },
    async readLatest(userId, postIds) {
      const rows = await readLatestRows(
        supabase, userId, postIds, 'post_id, provider, account_id, external_id, views, likes, comments, saves, fetched_at',
      );
      const readings: LiveReading[] = [];
      for (const row of rows) {
        if (typeof row.post_id !== 'string' || !isSocialProvider(row.provider)) continue;
        if (typeof row.account_id !== 'string' || typeof row.external_id !== 'string') continue;
        readings.push({
          postId: row.post_id,
          provider: row.provider,
          accountId: row.account_id,
          externalId: row.external_id,
          views: numericOrNull(row.views),
          likes: numericOrNull(row.likes),
          comments: numericOrNull(row.comments),
          saves: numericOrNull(row.saves),
          fetchedAt: typeof row.fetched_at === 'string' ? row.fetched_at : null,
        });
      }
      return readings;
    },
    fetchCounters: batch.fetch,
    resolveTarget: resolveYouTubeMetricsTarget,
    async save(userId, target, counters, fetchedAt) {
      const { error } = await targetMatch(supabase, userId, target, {
        views: counters.views,
        likes: counters.likes,
        comments: counters.comments,
        saves: counters.saves,
        fetched_at: fetchedAt.toISOString(),
      });
      if (error) throw new Error(`live reading write failed: ${error.message}`);
      const { error: dailyError } = await supabase.from('post_metrics_snapshots').upsert({
        post_id: target.postId,
        user_id: userId,
        provider: target.provider,
        account_id: target.accountId,
        external_id: target.externalId,
        day: fetchedAt.toISOString().slice(0, 10),
        views: counters.views,
        likes: counters.likes,
        comments: counters.comments,
        saves: counters.saves,
      }, { onConflict: `${SNAPSHOT_KEY},day` });
      if (dailyError) {
        logger.warn('[metrics-live] daily metrics snapshot write failed', {
          post_id: target.postId,
          provider: target.provider,
          external_id: target.externalId,
          error: dailyError.message,
        });
      }
    },
    async deferRefresh(userId, target, until) {
      const { error } = await targetMatch(supabase, userId, target, {
        refresh_claimed_at: until.toISOString(),
      });
      if (error) throw new Error(`live refresh backoff write failed: ${error.message}`);
    },
    now: () => new Date(),
    logger,
  };
}

function seriesDeps(supabase: SupabaseClient): SeriesDeps {
  return {
    claim: claimFor(supabase, true),
    async readSeries(userId, postIds) {
      const rows = await readLatestRows(supabase, userId, postIds, 'post_id, provider, external_id, daily_series, series_fetched_at');
      return rows
        .filter((row) => typeof row.post_id === 'string' && typeof row.provider === 'string' && typeof row.external_id === 'string')
        .map((row) => ({
          postId: row.post_id as string,
          provider: row.provider as string,
          externalId: row.external_id as string,
          days: parseDailySeries(row.daily_series),
          fetchedAt: typeof row.series_fetched_at === 'string' ? row.series_fetched_at : null,
        }));
    },
    async fetchSeries(userId, target) {
      const client = await getAuthenticatedClient(userId, target.accountId);
      const result = await queryVideoDailySeries(client, {
        videoId: target.externalId,
        startDate: analyticsDate(new Date(target.publishedAt)),
        endDate: analyticsDate(new Date()),
      });
      return result.kind === 'ok' ? result.days : null;
    },
    async saveSeries(userId, target, days, fetchedAt) {
      const { error } = await targetMatch(supabase, userId, target, {
        daily_series: days,
        series_fetched_at: fetchedAt.toISOString(),
      });
      if (error) throw new Error(`YouTube series write failed: ${error.message}`);
    },
    resolveTarget: resolveYouTubeMetricsTarget,
    now: () => new Date(),
    logger,
  };
}

export async function liveCountsForPosts(
  supabase: SupabaseClient,
  userId: string,
  posts: readonly LivePost[],
  filter: LiveFilter,
  options: LiveCountsOptions = {},
): Promise<LiveCountView[]> {
  try {
    return await readLiveCounts(liveDeps(supabase), userId, posts, filter, refreshOptions(options));
  } catch (error) {
    logger.warn('[metrics-live] live counts unavailable', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

export async function liveCountsFor(
  supabase: SupabaseClient,
  userId: string,
  postFilter: LivePostFilter,
  filter: LiveFilter,
  options: LiveCountsOptions = {},
): Promise<LiveCountView[]> {
  let posts: LivePost[];
  try {
    posts = await loadLivePosts(supabase, userId, postFilter);
  } catch (error) {
    logger.warn('[metrics-live] live posts unavailable', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
  return liveCountsForPosts(supabase, userId, posts, filter, options);
}

export async function youtubeSeriesFor(
  supabase: SupabaseClient,
  userId: string,
  posts: readonly LivePost[],
  accountId: string | null,
  options: LiveCountsOptions = {},
): Promise<TargetSeries[]> {
  return readYouTubeSeries(seriesDeps(supabase), userId, posts, { accountId }, refreshOptions(options));
}

export async function counterSeriesFor(
  supabase: SupabaseClient,
  userId: string,
  posts: readonly LivePost[],
  options: CounterSeriesOptions,
): Promise<TargetSeries[]> {
  await liveCountsForPosts(supabase, userId, posts, { provider: null, accountId: null }, refreshOptions(options));
  try {
    return await readCounterSeries({
      async readDaily(uid, postIds) {
        if (postIds.length === 0) return [];
        const rows = await readAllRows('daily metrics lookup', (from, to) => supabase
          .from('post_metrics_snapshots')
          .select('post_id, provider, external_id, day, views, likes, comments')
          .eq('user_id', uid)
          .in('post_id', postIds)
          .gte('day', options.since)
          .lte('day', options.until)
          .in('provider', [...DAILY_METRICS_COUNTER_PROVIDERS])
          .order('day', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to));
        const byKey = new Map<string, StoredDailyTotals>();
        for (const row of rows) {
          if (typeof row.post_id !== 'string' || typeof row.provider !== 'string') continue;
          if (typeof row.external_id !== 'string' || typeof row.day !== 'string') continue;
          const key = `${row.post_id}:${row.provider}:${row.external_id}`;
          let entry = byKey.get(key);
          if (entry === undefined) {
            entry = { postId: row.post_id, provider: row.provider, externalId: row.external_id, days: [] };
            byKey.set(key, entry);
          }
          const point: DailyTotalsPoint = {
            date: row.day,
            views: numericOrNull(row.views),
            likes: numericOrNull(row.likes),
            comments: numericOrNull(row.comments),
          };
          entry.days.push(point);
        }
        return [...byKey.values()];
      },
    }, userId, posts, options.maxPosts);
  } catch (error) {
    logger.warn('[metrics-live] counter series unavailable', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}
