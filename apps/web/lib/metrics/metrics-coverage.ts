import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { isSocialProvider, type SocialProvider } from '@/lib/providers/registry';
import {
  METRICS_NONE,
  METRICS_ROW_LIMIT,
  METRICS_WINDOW_LOOKBACK_HOURS,
  isHistoryMetricsWindow,
  metricsWindowRange,
  type CoverageItem,
  type CoverageNetworkTotal,
  type CoverageReason,
  type MetricsQuery,
} from './metrics-query';
import { countCoverage, coverageNetworks, type CoverageNetworkCounts, type CoverageSegment } from './metrics-coverage-bars';
import { metricsTargets } from './post-metrics';
import { postInPersonaScope } from './post-scope';

export interface CoveragePostInput {
  id: string;
  personaId: string | null;
  publishedAt: string;
  outcomes: unknown[];
}

export interface CoverageRowInput {
  postId: string;
  provider: SocialProvider;
  externalId: string;
}

const COVERAGE_ROWS_LIMIT = 5000;

function classifyReason(now: Date, opensAt: Date, closesAt: Date, done: boolean): CoverageReason {
  if (now.getTime() < opensAt.getTime()) return 'pending';
  if (now.getTime() < closesAt.getTime()) return 'retrying';
  return done ? 'no-target' : 'missed';
}

function gapSegment(reason: CoverageReason): CoverageSegment {
  if (reason === 'pending' || reason === 'retrying') return 'waiting';
  if (reason === 'no-target') return 'noTarget';
  if (reason === 'publish-failed') return 'publishFailed';
  return 'missed';
}

function publishedAtInQuery(
  post: CoveragePostInput,
  query: MetricsQuery,
  scope: ReadonlyArray<string> | null,
  cutoff: number,
): number | null {
  if (query.postId !== null && post.id !== query.postId) return null;
  const published = Date.parse(post.publishedAt);
  if (Number.isNaN(published) || published < cutoff) return null;
  if (query.personaId === METRICS_NONE) {
    if (post.personaId !== null) return null;
  } else if (query.personaId !== null && post.personaId !== query.personaId) {
    return null;
  }
  if (!postInPersonaScope(post.personaId, scope)) return null;
  return published;
}

export function computeCoverage(input: {
  posts: CoveragePostInput[];
  rows: CoverageRowInput[];
  donePostIds: ReadonlySet<string>;
  query: MetricsQuery;
  now: Date;
  personaIds?: ReadonlyArray<string> | null;
}): { items: CoverageItem[]; networks: CoverageNetworkTotal[]; truncated: boolean; unknownProviders: string[] } {
  const { posts, rows, donePostIds, query, now } = input;
  const scope = input.personaIds ?? null;
  const cutoff = now.getTime() - METRICS_WINDOW_LOOKBACK_HOURS * 60 * 60 * 1000;

  const collected = new Set<string>();
  for (const row of rows) {
    collected.add(`${row.postId}:${row.provider}:${row.externalId}`);
  }

  const items: CoverageItem[] = [];
  const counts = new Map<SocialProvider, CoverageNetworkCounts>();
  const unknownProviders: string[] = [];
  for (const post of posts) {
    const published = publishedAtInQuery(post, query, scope, cutoff);
    if (published === null) continue;
    const { opensAt, closesAt } = metricsWindowRange(query.window, new Date(published));
    const found = metricsTargets(post.outcomes);
    unknownProviders.push(...found.unknownProviders);
    for (const target of found.targets) {
      if (query.provider !== null && target.provider !== query.provider) continue;
      if (query.accountId !== null && target.accountId !== query.accountId) continue;
      if (collected.has(`${post.id}:${target.provider}:${target.externalId}`)) {
        countCoverage(counts, target.provider, 'collected');
        continue;
      }
      const reason = classifyReason(now, opensAt, closesAt, donePostIds.has(post.id));
      countCoverage(counts, target.provider, gapSegment(reason));
      items.push({
        postId: post.id,
        personaId: post.personaId,
        provider: target.provider,
        accountId: target.accountId,
        externalId: target.externalId,
        reason,
        publishedAt: post.publishedAt,
        windowOpensAt: opensAt.toISOString(),
        windowClosesAt: closesAt.toISOString(),
      });
    }
    const failedSeen = new Set<string>();
    for (const entry of post.outcomes) {
      if (typeof entry !== 'object' || entry === null) continue;
      const record = entry as Record<string, unknown>;
      if (record.status !== 'failed') continue;
      if (!isSocialProvider(record.provider)) continue;
      const accountId = typeof record.accountId === 'string' && record.accountId !== '' ? record.accountId : null;
      if (accountId === null) continue;
      if (query.provider !== null && record.provider !== query.provider) continue;
      if (query.accountId !== null && accountId !== query.accountId) continue;
      const dedupeKey = `${record.provider}:${accountId}`;
      if (failedSeen.has(dedupeKey)) continue;
      failedSeen.add(dedupeKey);
      countCoverage(counts, record.provider, 'publishFailed');
      items.push({
        postId: post.id,
        personaId: post.personaId,
        provider: record.provider,
        accountId,
        externalId: null,
        reason: 'publish-failed',
        publishedAt: post.publishedAt,
        windowOpensAt: opensAt.toISOString(),
        windowClosesAt: closesAt.toISOString(),
      });
    }
  }
  items.sort(
    (a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.postId.localeCompare(b.postId),
  );
  const truncated = items.length > METRICS_ROW_LIMIT;
  return { items: items.slice(0, METRICS_ROW_LIMIT), networks: coverageNetworks(counts), truncated, unknownProviders };
}

function settled<R extends { data: unknown; error: { message: string } | null }>(
  query: PromiseLike<R> | null,
): Promise<R> | null {
  if (query === null) return null;
  return Promise.resolve(query).catch((error: unknown) => ({
    data: null,
    error: { message: error instanceof Error ? error.message : String(error) },
  }) as R);
}

export async function fetchCoverage(
  supabase: SupabaseClient,
  userId: string,
  query: MetricsQuery,
  now: Date,
  options?: { personaIds?: ReadonlyArray<string> | null },
): Promise<{ items: CoverageItem[]; networks: CoverageNetworkTotal[]; truncated: boolean }> {
  if (isHistoryMetricsWindow(query.window)) return { items: [], networks: [], truncated: false };
  const cutoff = new Date(now.getTime() - METRICS_WINDOW_LOOKBACK_HOURS * 60 * 60 * 1000);
  let postSelect = supabase
    .from('scheduled_posts')
    .select('id, schedule_id, user_id, status, published_at, publish_outcomes')
    .eq('user_id', userId)
    .eq('status', 'published')
    .gte('published_at', cutoff.toISOString());
  if (query.postId !== null) postSelect = postSelect.eq('id', query.postId);
  const { data: postData, error: postError } = await postSelect
    .order('published_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(METRICS_ROW_LIMIT + 1);
  if (postError) throw new Error(`coverage posts lookup failed: ${postError.message}`);
  const postRecords = Array.isArray(postData) ? postData : [];
  if (postRecords.length === 0) return { items: [], networks: [], truncated: false };
  const postsTruncated = postRecords.length > METRICS_ROW_LIMIT;

  const scheduleIds = [...new Set(postRecords
    .map((record) => (typeof record.schedule_id === 'string' ? record.schedule_id : null))
    .filter((id): id is string => id !== null))];
  const postIds: string[] = [];
  for (const record of postRecords.slice(0, METRICS_ROW_LIMIT)) {
    if (typeof record.id === 'string' && typeof record.published_at === 'string') {
      postIds.push(record.id);
    }
  }

  const scheduleQuery = scheduleIds.length > 0
    ? supabase
      .from('schedules')
      .select('id, persona_id')
      .eq('user_id', userId)
      .in('id', scheduleIds)
      .limit(scheduleIds.length)
    : null;
  const doneQuery = postIds.length > 0
    ? supabase
      .from('post_metrics_done')
      .select('post_id')
      .eq('metrics_window', query.window)
      .in('post_id', postIds)
      .limit(METRICS_ROW_LIMIT + 1)
    : null;
  const rowsQuery = postIds.length > 0
    ? supabase
      .from('post_metrics')
      .select('post_id, provider, external_id')
      .eq('user_id', userId)
      .eq('metrics_window', query.window)
      .in('post_id', postIds)
      .order('collected_at', { ascending: false })
      .limit(COVERAGE_ROWS_LIMIT)
    : null;

  const [scheduleResult, doneResult, rowResult] = await Promise.all([
    settled(scheduleQuery),
    settled(doneQuery),
    settled(rowsQuery),
  ]);

  const personaBySchedule = new Map<string, string | null>();
  if (scheduleResult !== null) {
    if (scheduleResult.error) throw new Error(`coverage schedules lookup failed: ${scheduleResult.error.message}`);
    for (const record of Array.isArray(scheduleResult.data) ? scheduleResult.data : []) {
      if (typeof record.id === 'string') {
        personaBySchedule.set(record.id, typeof record.persona_id === 'string' ? record.persona_id : null);
      }
    }
  }

  const posts: CoveragePostInput[] = [];
  for (const record of postRecords.slice(0, METRICS_ROW_LIMIT)) {
    if (typeof record.id !== 'string' || typeof record.published_at !== 'string') {
      logger.warn('[metrics-coverage] skipped post with missing id or published_at', { postId: record.id });
      continue;
    }
    posts.push({
      id: record.id,
      personaId: typeof record.schedule_id === 'string' ? (personaBySchedule.get(record.schedule_id) ?? null) : null,
      publishedAt: record.published_at,
      outcomes: Array.isArray(record.publish_outcomes) ? record.publish_outcomes : [],
    });
  }
  if (postIds.length === 0) return { items: [], networks: [], truncated: postsTruncated };

  if (doneResult?.error) throw new Error(`coverage done lookup failed: ${doneResult.error.message}`);
  const donePostIds = new Set<string>();
  for (const record of Array.isArray(doneResult?.data) ? doneResult.data : []) {
    if (typeof record.post_id === 'string') donePostIds.add(record.post_id);
  }

  if (rowResult?.error) throw new Error(`coverage rows lookup failed: ${rowResult.error.message}`);
  const rows: CoverageRowInput[] = [];
  for (const record of Array.isArray(rowResult?.data) ? rowResult.data : []) {
    if (
      typeof record.post_id !== 'string'
      || !isSocialProvider(record.provider)
      || typeof record.external_id !== 'string'
    ) {
      logger.warn('[metrics-coverage] skipped row with unknown provider or missing id', { provider: record.provider });
      continue;
    }
    rows.push({
      postId: record.post_id,
      provider: record.provider,
      externalId: record.external_id,
    });
  }
  if (Array.isArray(rowResult?.data) && rowResult.data.length >= COVERAGE_ROWS_LIMIT) {
    logger.warn('[metrics-coverage] rows read hit its cap; coverage may overstate missing snapshots', {
      userId,
      window: query.window,
    });
  }

  const { items, networks, truncated, unknownProviders } = computeCoverage({
    posts,
    rows,
    donePostIds,
    query,
    now,
    personaIds: options?.personaIds ?? null,
  });
  for (const provider of unknownProviders) {
    logger.warn('[metrics-coverage] unknown provider in publish outcomes', { provider });
  }
  return { items, networks, truncated: postsTruncated || truncated };
}
