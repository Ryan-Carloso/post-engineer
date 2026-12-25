import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { META_PROVIDERS, isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';
import { classifyProviderError } from '@/lib/upload/provider-error-class';
import { METRICS_NONE, isFailureCategory, type FailureCategory, type PublishFailureBar, type PublishFailuresQuery } from './metrics-query';
import { postInPersonaScope } from './post-scope';

export const PARETO_TOP_LIMIT = 8;
const PARETO_OTHER_CATEGORY: FailureCategory = 'other';

const FAILURE_POSTS_LIMIT = 5000;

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

async function loadPersonaBySchedule(
  supabase: SupabaseClient,
  userId: string,
  records: Array<{ schedule_id?: unknown }>,
): Promise<Map<string, string | null>> {
  const scheduleIds = [...new Set(
    records
      .map((record) => (typeof record.schedule_id === 'string' ? record.schedule_id : null))
      .filter((id): id is string => id !== null),
  )];
  const personaBySchedule = new Map<string, string | null>();
  if (scheduleIds.length === 0) return personaBySchedule;
  const { data, error } = await supabase
    .from('schedules')
    .select('id, persona_id')
    .eq('user_id', userId)
    .in('id', scheduleIds)
    .limit(scheduleIds.length);
  if (error) throw new Error(`publish failures schedules lookup failed: ${error.message}`);
  for (const record of Array.isArray(data) ? data : []) {
    if (typeof record.id === 'string') {
      personaBySchedule.set(record.id, typeof record.persona_id === 'string' ? record.persona_id : null);
    }
  }
  return personaBySchedule;
}

function toFailurePost(
  record: { id?: unknown; schedule_id?: unknown; slot_at?: unknown; status?: unknown; publish_outcomes?: unknown },
  personaBySchedule: ReadonlyMap<string, string | null>,
): FailurePostInput | null {
  if (typeof record.id !== 'string' || typeof record.slot_at !== 'string' || typeof record.status !== 'string') {
    logger.warn('[metrics-publish-failures] skipped post with missing fields', { postId: record.id });
    return null;
  }
  return {
    id: record.id,
    personaId: typeof record.schedule_id === 'string' ? (personaBySchedule.get(record.schedule_id) ?? null) : null,
    slotAt: record.slot_at,
    status: record.status,
    outcomes: Array.isArray(record.publish_outcomes) ? record.publish_outcomes : [],
  };
}

type ScheduleScope =
  | { kind: 'all' }
  | { kind: 'empty' }
  | { kind: 'ids'; ids: string[]; truncated: boolean }
  | { kind: 'none-persona'; ids: string[]; truncated: boolean };

const SCHEDULES_LOOKUP_LIMIT = 5000;

function scheduleIdsOf(data: unknown): string[] {
  return (Array.isArray(data) ? data : []).flatMap((record) => (typeof record.id === 'string' ? [record.id] : []));
}

function cappedScheduleIds(data: unknown): { ids: string[]; truncated: boolean } {
  const ids = scheduleIdsOf(data);
  return { ids: ids.slice(0, SCHEDULES_LOOKUP_LIMIT), truncated: ids.length > SCHEDULES_LOOKUP_LIMIT };
}

function scopeContradictsFilter(query: PublishFailuresQuery, scope: ReadonlyArray<string> | null): boolean {
  if (scope === null) return false;
  if (query.personaId === METRICS_NONE) return true;
  return query.personaId !== null && query.personaId !== METRICS_NONE && !scope.includes(query.personaId);
}

async function loadPersonaScheduleScope(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
): Promise<ScheduleScope> {
  const { data, error } = await supabase
    .from('schedules')
    .select('id')
    .eq('user_id', userId)
    .eq('persona_id', personaId)
    .limit(SCHEDULES_LOOKUP_LIMIT + 1);
  if (error) throw new Error(`publish failures schedules lookup failed: ${error.message}`);
  const { ids, truncated } = cappedScheduleIds(data);
  return ids.length === 0 ? { kind: 'empty' } : { kind: 'ids', ids, truncated };
}

async function loadNonePersonaScheduleScope(
  supabase: SupabaseClient,
  userId: string,
): Promise<ScheduleScope> {
  const { data, error } = await supabase
    .from('schedules')
    .select('id')
    .eq('user_id', userId)
    .is('persona_id', null)
    .limit(SCHEDULES_LOOKUP_LIMIT + 1);
  if (error) throw new Error(`publish failures schedules lookup failed: ${error.message}`);
  const { ids, truncated } = cappedScheduleIds(data);
  return { kind: 'none-persona', ids, truncated };
}

async function loadScopedScheduleScope(
  supabase: SupabaseClient,
  userId: string,
  scope: ReadonlyArray<string>,
): Promise<ScheduleScope> {
  if (scope.length === 0) return { kind: 'empty' };
  const { data, error } = await supabase
    .from('schedules')
    .select('id')
    .eq('user_id', userId)
    .in('persona_id', [...scope])
    .limit(SCHEDULES_LOOKUP_LIMIT + 1);
  if (error) throw new Error(`publish failures schedules lookup failed: ${error.message}`);
  const { ids, truncated } = cappedScheduleIds(data);
  return ids.length === 0 ? { kind: 'empty' } : { kind: 'ids', ids, truncated };
}

async function loadScheduleScope(
  supabase: SupabaseClient,
  userId: string,
  query: PublishFailuresQuery,
  scope: ReadonlyArray<string> | null,
): Promise<ScheduleScope> {
  if (scopeContradictsFilter(query, scope)) return { kind: 'empty' };
  if (query.personaId !== null && query.personaId !== METRICS_NONE) {
    return loadPersonaScheduleScope(supabase, userId, query.personaId);
  }
  if (query.personaId === METRICS_NONE) return loadNonePersonaScheduleScope(supabase, userId);
  if (scope !== null) return loadScopedScheduleScope(supabase, userId, scope);
  return { kind: 'all' };
}

async function fetchPostsForStatus(
  supabase: SupabaseClient,
  userId: string,
  status: 'failed' | 'published',
  cutoff: Date,
  scheduleScope: ScheduleScope,
): Promise<{ records: Array<Record<string, unknown>>; truncated: boolean }> {
  let builder = supabase
    .from('scheduled_posts')
    .select('id, schedule_id, status, slot_at, publish_outcomes')
    .eq('user_id', userId)
    .eq('status', status)
    .gte('slot_at', cutoff.toISOString());
  if (scheduleScope.kind === 'ids') {
    builder = builder.in('schedule_id', scheduleScope.ids);
  } else if (scheduleScope.kind === 'none-persona') {
    builder = scheduleScope.ids.length > 0
      ? builder.or(`schedule_id.is.null,schedule_id.in.(${scheduleScope.ids.join(',')})`)
      : builder.is('schedule_id', null);
  }
  const { data, error } = await builder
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
  const scheduleScope = await loadScheduleScope(supabase, userId, query, scope);
  if (scheduleScope.kind === 'empty') return emptyPareto(query.period);
  const cutoff = new Date(periodCutoff(query.period, now));
  const batches: Array<Array<Record<string, unknown>>> = [];
  let truncated = scheduleScope.kind === 'ids' || scheduleScope.kind === 'none-persona' ? scheduleScope.truncated : false;
  const settled = await Promise.allSettled(
    (['failed', 'published'] as const).map((status) => fetchPostsForStatus(supabase, userId, status, cutoff, scheduleScope)),
  );
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason;
    batches.push(result.value.records);
    truncated = truncated || result.value.truncated;
  }
  const slice = mergePostRecords(batches);
  if (slice.length === 0) return { ...emptyPareto(query.period), truncated };
  const personaBySchedule = await loadPersonaBySchedule(supabase, userId, slice);
  const posts = slice.flatMap((record) => {
    const post = toFailurePost(record, personaBySchedule);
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
