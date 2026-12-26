import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { selectPosts, type PersonaScope } from '@/lib/posts-by-persona';
import { META_PROVIDERS, isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';
import { classifyProviderError } from '@/lib/upload/provider-error-class';
import { METRICS_NONE, isFailureCategory, type FailureCategory, type PublishFailureBar, type PublishFailuresQuery } from './metrics-query';
import { postInPersonaScope } from './post-scope';

export const PARETO_TOP_LIMIT = 8;
const PARETO_OTHER_CATEGORY: FailureCategory = 'other';

const FAILURE_POSTS_LIMIT = 5000;
const FAILED_OUTCOME = JSON.stringify([{ status: 'failed' }]);

const AUTH_CODES: ReadonlySet<string> = new Set([
  'token_expired',
  'token_missing',
  'invalid_token',
  'invalid_credentials',
  'disconnected',
  'email_not_verified',
  'unauthorized',
  'account_suspended',
  'suspended',
  'insufficient_scopes',
  'access_lapsed',
  'access_lapsed_kept',
  'access_lapsed_removed',
  'token_undecryptable',
  'invalid_site_url',
]);

const RATE_LIMIT_CODES: ReadonlySet<string> = new Set(['upload_limit', 'rate_limit', 'rate_limited']);

const PROVIDER_CODES: ReadonlySet<string> = new Set([
  'transient',
  'retries_exhausted',
  'publish_rejected',
  'publish_unknown',
  'server_error',
  'timeout',
  'network_error',
]);

const VALIDATION_CODES: ReadonlySet<string> = new Set([
  'content_rejected',
  'validation',
  'validation_error',
  'invalid_content',
]);

function categoryForCode(code: string): FailureCategory | null {
  if (AUTH_CODES.has(code)) return 'auth';
  if (RATE_LIMIT_CODES.has(code)) return 'rate_limit';
  if (VALIDATION_CODES.has(code)) return 'validation';
  if (PROVIDER_CODES.has(code)) return 'provider';
  return null;
}

function numericField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function toCategory(code: string): FailureCategory {
  const mapped = categoryForCode(code);
  return mapped !== null && isFailureCategory(mapped) ? mapped : PARETO_OTHER_CATEGORY;
}

export function failureCategoryOf(outcome: Record<string, unknown>): FailureCategory {
  const code = outcome.code;
  if (typeof code === 'string' && code.trim() !== '') {
    return toCategory(code.trim());
  }
  const legacyCode = outcome.errorCode;
  if (typeof legacyCode === 'string' && legacyCode.trim() !== '') {
    return toCategory(legacyCode.trim());
  }
  const providerCode = numericField(outcome, 'providerCode');
  const provider = outcome.provider;
  if (
    providerCode === 190
    && typeof provider === 'string'
    && (META_PROVIDERS as readonly string[]).includes(provider)
  ) {
    return 'auth';
  }
  const status = numericField(outcome, 'httpStatus') ?? numericField(outcome, 'statusCode');
  if (status === undefined && providerCode === undefined) return PARETO_OTHER_CATEGORY;
  const classified = classifyProviderError({ message: '', status, providerCode });
  return toCategory(classified.code);
}

export interface FailurePostInput {
  id: string;
  personaId: string | null;
  slotAt: string;
  status: string;
  outcomes: unknown[];
}

export interface PublishFailurePareto {
  period: PublishFailuresQuery['period'];
  bars: PublishFailureBar[];
  total: number;
  truncated: boolean;
}

function emptyPareto(period: PublishFailuresQuery['period']): PublishFailurePareto {
  return { period, bars: [], total: 0, truncated: false };
}

interface FailureCount {
  provider: SocialProvider;
  category: FailureCategory;
  count: number;
}

function periodCutoff(period: PublishFailuresQuery['period'], now: Date): number {
  const days = period === '7d' ? 7 : 28;
  return now.getTime() - days * 24 * 60 * 60 * 1000;
}

function postInScope(
  post: FailurePostInput,
  query: PublishFailuresQuery,
  scope: ReadonlyArray<string> | null,
  cutoff: number,
): boolean {
  if (post.status !== 'failed' && post.status !== 'published') return false;
  const slotAt = Date.parse(post.slotAt);
  if (Number.isNaN(slotAt) || slotAt < cutoff) return false;
  if (query.personaId === METRICS_NONE) {
    if (post.personaId !== null) return false;
  } else if (query.personaId !== null && post.personaId !== query.personaId) {
    return false;
  }
  return postInPersonaScope(post.personaId, scope);
}

function countOutcome(
  counts: Map<string, FailureCount>,
  entry: unknown,
  query: PublishFailuresQuery,
): void {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return;
  const outcome = entry as Record<string, unknown>;
  if (outcome.status !== 'failed') return;
  if (!isSocialProvider(outcome.provider)) return;
  if (query.provider !== null && outcome.provider !== query.provider) return;
  if (query.accountId !== null && outcome.accountId !== query.accountId) return;
  const category = failureCategoryOf(outcome);
  const key = `${outcome.provider}:${category}`;
  const found = counts.get(key);
  if (found === undefined) counts.set(key, { provider: outcome.provider, category, count: 1 });
  else found.count += 1;
}

export function computePublishFailurePareto(input: {
  posts: FailurePostInput[];
  query: PublishFailuresQuery;
  now: Date;
  personaIds?: ReadonlyArray<string> | null;
  truncated?: boolean;
}): PublishFailurePareto {
  const { query, now } = input;
  const scope = input.personaIds ?? null;
  const cutoff = periodCutoff(query.period, now);
  const counts = new Map<string, FailureCount>();
  for (const post of input.posts) {
    if (!postInScope(post, query, scope, cutoff)) continue;
    for (const entry of post.outcomes) countOutcome(counts, entry, query);
  }
  const total = [...counts.values()].reduce((sum, bar) => sum + bar.count, 0);
  if (total === 0) return { ...emptyPareto(query.period), truncated: input.truncated ?? false };
  const sorted = [...counts.values()].sort(
    (a, b) => b.count - a.count || a.provider.localeCompare(b.provider) || a.category.localeCompare(b.category),
  );
  const head = sorted.slice(0, PARETO_TOP_LIMIT);
  const tail = sorted.slice(PARETO_TOP_LIMIT);
  const bars: PublishFailureBar[] = [];
  let cumulative = 0;
  const pushBar = (provider: SocialProvider | null, category: FailureCategory, count: number): void => {
    cumulative += count;
    bars.push({
      provider,
      category,
      count,
      cumulativePct: Math.round((cumulative / total) * 1000) / 10,
    });
  };
  for (const bar of head) pushBar(bar.provider, bar.category, bar.count);
  if (tail.length > 0) {
    pushBar(null, PARETO_OTHER_CATEGORY, tail.reduce((sum, bar) => sum + bar.count, 0));
  }
  return { period: query.period, bars, total, truncated: input.truncated ?? false };
}

function toFailurePost(
  record: { id?: unknown; persona_id?: unknown; slot_at?: unknown; status?: unknown; publish_outcomes?: unknown },
): FailurePostInput | null {
  if (typeof record.id !== 'string' || typeof record.slot_at !== 'string' || typeof record.status !== 'string') {
    logger.warn('[metrics-publish-failures] skipped post with missing fields', { postId: record.id });
    return null;
  }
  return {
    id: record.id,
    personaId: typeof record.persona_id === 'string' ? record.persona_id : null,
    slotAt: record.slot_at,
    status: record.status,
    outcomes: Array.isArray(record.publish_outcomes) ? record.publish_outcomes : [],
  };
}

function scopeContradictsFilter(query: PublishFailuresQuery, scope: ReadonlyArray<string> | null): boolean {
  if (scope === null) return false;
  if (query.personaId === METRICS_NONE) return true;
  return query.personaId !== null && query.personaId !== METRICS_NONE && !scope.includes(query.personaId);
}

function postsScope(query: PublishFailuresQuery, scope: ReadonlyArray<string> | null): PersonaScope | null {
  if (query.personaId === METRICS_NONE) return { personaIds: [], withUnassigned: true };
  if (query.personaId !== null) return { personaIds: [query.personaId], withUnassigned: false };
  return scope === null ? null : { personaIds: scope, withUnassigned: false };
}

async function fetchPostsForStatus(
  supabase: SupabaseClient,
  userId: string,
  status: 'failed' | 'published',
  cutoff: Date,
  scope: PersonaScope | null,
): Promise<{ records: Array<Record<string, unknown>>; truncated: boolean }> {
  const columns = 'id, status, slot_at, publish_outcomes';
  const { data, error } = await selectPosts(supabase, scope, scope === null ? columns : `${columns}, persona_id`)
    .eq('user_id', userId)
    .eq('status', status)
    .gte('slot_at', cutoff.toISOString())
    .contains('publish_outcomes', FAILED_OUTCOME)
    .order('slot_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(FAILURE_POSTS_LIMIT + 1);
  if (error) throw new Error(`publish failures lookup failed: ${error.message}`);
  const records = Array.isArray(data) ? data : [];
  return { records: records.slice(0, FAILURE_POSTS_LIMIT), truncated: records.length > FAILURE_POSTS_LIMIT };
}

function mergePostRecords(batches: Array<Array<Record<string, unknown>>>): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  const unkeyed: Array<Record<string, unknown>> = [];
  for (const records of batches) {
    for (const record of records) {
      if (typeof record.id === 'string') {
        if (!byId.has(record.id)) byId.set(record.id, record);
      } else {
        unkeyed.push(record);
      }
    }
  }
  return [...byId.values(), ...unkeyed];
}

export async function fetchPublishFailures(
  supabase: SupabaseClient,
  userId: string,
  query: PublishFailuresQuery,
  now: Date,
  options?: { personaIds?: ReadonlyArray<string> | null },
): Promise<PublishFailurePareto> {
  const scope = options?.personaIds ?? null;
  if (scopeContradictsFilter(query, scope) || scope?.length === 0) return emptyPareto(query.period);
  const readScope = postsScope(query, scope);
  const cutoff = new Date(periodCutoff(query.period, now));
  const batches: Array<Array<Record<string, unknown>>> = [];
  let truncated = false;
  const settled = await Promise.allSettled(
    (['failed', 'published'] as const).map((status) => fetchPostsForStatus(supabase, userId, status, cutoff, readScope)),
  );
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason;
    batches.push(result.value.records);
    truncated = truncated || result.value.truncated;
  }
  const slice = mergePostRecords(batches);
  if (slice.length === 0) return { ...emptyPareto(query.period), truncated };
  const posts = slice.flatMap((record) => {
    const post = toFailurePost(record);
    return post === null ? [] : [post];
  });
  return computePublishFailurePareto({
    posts,
    query,
    now,
    personaIds: scope,
    truncated,
  });
}
