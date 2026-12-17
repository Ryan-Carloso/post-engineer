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

interface CoverageRpcPayload {
  posts: Record<string, unknown>[];
  done: unknown[];
  rows: Record<string, unknown>[];
  postsTruncated: boolean;
}

function asRecord(entry: unknown): Record<string, unknown> {
  return typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
}

function recordsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function parseCoveragePayload(data: unknown): CoverageRpcPayload {
  const record = asRecord(data);
  return {
    posts: recordsOf(record.posts),
    done: Array.isArray(record.done) ? record.done : [],
    rows: recordsOf(record.rows),
    postsTruncated: record.posts_truncated === true,
  };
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
  const { data, error } = await supabase.rpc('get_metrics_coverage', {
    p_user_id: userId,
    p_metrics_window: query.window,
    p_since: cutoff.toISOString(),
    p_post_id: query.postId,
  });
  if (error) throw new Error(`coverage lookup failed: ${error.message}`);
  const payload = parseCoveragePayload(data);
  if (payload.posts.length === 0) return { items: [], networks: [], truncated: false };
  const postsTruncated = payload.postsTruncated || payload.posts.length > METRICS_ROW_LIMIT;

  const posts: CoveragePostInput[] = [];
  const postIds: string[] = [];
  for (const record of payload.posts.slice(0, METRICS_ROW_LIMIT)) {
    if (typeof record.id !== 'string' || typeof record.published_at !== 'string') {
      logger.warn('[metrics-coverage] skipped post with missing id or published_at', { postId: record.id });
      continue;
    }
    postIds.push(record.id);
    posts.push({
      id: record.id,
      personaId: typeof record.persona_id === 'string' ? record.persona_id : null,
      publishedAt: record.published_at,
      outcomes: Array.isArray(record.outcomes) ? record.outcomes : [],
    });
  }
  if (postIds.length === 0) return { items: [], networks: [], truncated: postsTruncated };

  const donePostIds = new Set<string>();
  for (const postId of payload.done) {
    if (typeof postId === 'string') donePostIds.add(postId);
  }

  const rows: CoverageRowInput[] = [];
  for (const record of payload.rows) {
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
  if (payload.rows.length >= COVERAGE_ROWS_LIMIT) {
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
