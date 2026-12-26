import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { logger } from '@/lib/logger';
import { scrubTextLeaves } from '@/lib/scrub-error-text';
import { resolveSlotMediaBatch } from '@/lib/post-detail-media';

import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  MACHINE_RANGE_MAX_SLOTS,
  MACHINE_RANGE_MAX_SPAN_DAYS,
  parseStatusLimit,
  parseStatusPersonaId,
  parseStatusRange,
  RANGE_MAX_SLOTS,
  RANGE_STATUSES,
} from '@/lib/contracts/schedule';
import { mergeBySlotAt, presentPublishRow, presentPublishRows, PUBLISHING_OUTCOME_OR_FILTER } from '@/lib/publish-user-notice';
import { resolvePublishLinks } from '@/lib/publish-links';
import { SCHEDULE_ACCOUNT_COLUMNS, isSocialProvider } from '@/lib/contracts/providers';
import type { AttentionDismissal, SlotTargetLeg } from '@/lib/schedule-status';
import { readNativeAccountsBatch } from '@/lib/post-detail-native';
import { postUrlFor } from '@/lib/post-url';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';

const MEDIA_SELECT = 'media_kind, media_ref, media_content_type, media_expires_at';
const firstQueryError = (results: { error: unknown }[]): unknown => results.find((result) => result.error)?.error ?? null;
const publishingField = (rows: unknown[] | null): { hasPublishing?: true } => (rows !== null && rows.length > 0 ? { hasPublishing: true } : {});
const scrubbedError = (error: unknown): unknown => scrubTextLeaves(error);
const RESULT_SELECT =
  `id, slot_at, status, title, error, published_at, schedule_id, publish_outcomes, publish_not_before, ${MEDIA_SELECT}`;

function withPostUrl<T extends { id?: unknown }>(slots: T[]): (T & { postUrl: string | null })[] {
  return slots.map((slot) => ({
    ...slot,
    postUrl: typeof slot.id === 'string' ? postUrlFor(slot.id) : null,
  }));
}

async function withMedia(
  rows: Record<string, unknown>[],
  serviceOf: () => SupabaseClient,
  userId: string,
): Promise<Record<string, unknown>[]> {
  const hasMedia = rows.some(
    (row) => typeof row.media_kind === 'string' && typeof row.media_ref === 'string' && row.media_ref !== '',
  );
  const media = hasMedia
    ? await resolveSlotMediaBatch(
      serviceOf(),
      userId,
      rows.map((row) => ({
        slotId: typeof row.id === 'string' ? row.id : '',
        row: {
          media_kind: typeof row.media_kind === 'string' ? row.media_kind : null,
          media_ref: typeof row.media_ref === 'string' ? row.media_ref : null,
          media_content_type: typeof row.media_content_type === 'string' ? row.media_content_type : null,
          media_expires_at: typeof row.media_expires_at === 'string' ? row.media_expires_at : null,
          status: typeof row.status === 'string' ? row.status : '',
        },
      })),
    )
    : rows.map(() => null);
  return rows.map((row, index) => {
    const { media_kind, media_ref, media_content_type, media_expires_at, ...rest } = row;
    return {
      ...rest,
      ...('description' in row
        ? { description: typeof row.description === 'string' ? row.description : null }
        : {}),
      media: media[index] ?? null,
    };
  });
}

type VisibleSchedules = { kind: 'all' } | { kind: 'only'; scheduleIds: string[] } | { kind: 'error' };

async function visibleSchedules(
  supabase: SupabaseClient,
  userId: string,
  personaId: string | null,
): Promise<VisibleSchedules> {
  if (personaId === null) return { kind: 'all' };
  const { data, error } = await supabase
    .from('schedules')
    .select('id, persona_id')
    .eq('user_id', userId)
    .eq('persona_id', personaId);
  if (error) {
    logger.error('[api/schedule/status] schedule lookup failed', error);
    return { kind: 'error' };
  }
  const scheduleIds = (data ?? []).map((row: { id: string }) => row.id);
  return { kind: 'only', scheduleIds };
}

function machineRangeError(params: URLSearchParams, isMachine: boolean, rangeKind: string): string | null {
  if (!isMachine || rangeKind !== 'range') return null;
  const machineRange = parseStatusRange(params, MACHINE_RANGE_MAX_SPAN_DAYS);
  return machineRange.kind === 'error' ? machineRange.message : null;
}

function presentRangeRows(
  capped: { status?: unknown; publish_outcomes?: unknown }[],
  nativeAccounts: Awaited<ReturnType<typeof readNativeAccountsBatch>>,
): Record<string, unknown>[] {
  return capped.map((row, index) => {
    const accounts = nativeAccounts[index];
    if (accounts === undefined) throw new Error('Native accounts missing for range row.');
    return {
      ...presentPublishRow({ ...row }),
      publishLinks: row.status === 'published' ? resolvePublishLinks(row.publish_outcomes) : [],
      nativeAccounts: accounts,
    };
  });
}

const TARGET_LEG_COLUMNS = ['id', 'providers', ...Object.values(SCHEDULE_ACCOUNT_COLUMNS)].join(', ');

function legsForSchedule(schedule: Record<string, unknown>): SlotTargetLeg[] {
  const legs: SlotTargetLeg[] = [];
  const providers = Array.isArray(schedule.providers) ? schedule.providers : [];
  for (const provider of providers) {
    if (!isSocialProvider(provider)) continue;
    const accountIds = schedule[SCHEDULE_ACCOUNT_COLUMNS[provider]];
    if (!Array.isArray(accountIds)) continue;
    for (const accountId of accountIds) {
      if (typeof accountId === 'string' && accountId !== '') legs.push({ provider, accountId });
    }
  }
  return legs;
}

async function targetLegsBySchedule(
  supabase: SupabaseClient,
  userId: string,
  scheduleIds: string[],
): Promise<Map<string, SlotTargetLeg[]>> {
  const legs = new Map<string, SlotTargetLeg[]>();
  if (scheduleIds.length === 0) return legs;
  const { data, error } = await supabase
    .from('schedules')
    .select(TARGET_LEG_COLUMNS)
    .eq('user_id', userId)
    .in('id', scheduleIds);
  if (error) {
    logger.error('[api/schedule/status] target legs lookup failed', error);
    return legs;
  }
  if (data !== null) {
    for (const row of data) {
      const schedule = row as unknown as Record<string, unknown>;
      if (typeof schedule.id === 'string') legs.set(schedule.id, legsForSchedule(schedule));
    }
  }
  return legs;
}

function legsOrEmpty(legs: Map<string, SlotTargetLeg[]>, scheduleId: unknown): SlotTargetLeg[] {
  if (typeof scheduleId !== 'string') return [];
  const found = legs.get(scheduleId);
  return found === undefined ? [] : found;
}

async function rangeDismissals(
  supabase: SupabaseClient,
  userId: string,
  slotIds: string[],
): Promise<AttentionDismissal[]> {
  if (slotIds.length === 0) return [];
  const { data, error } = await supabase
    .from('slot_attention_dismissals')
    .select('slot_id, provider, account_id, code')
    .eq('user_id', userId)
    .in('slot_id', slotIds);
  if (error) {
    logger.error('[api/schedule/status] dismissals lookup failed', error);
    return [];
  }
  if (data === null) return [];
  return data.map((row) => ({
    slotId: row.slot_id,
    provider: row.provider,
    accountId: row.account_id,
    code: row.code,
  }));
}

async function rangeResponse(
  supabase: SupabaseClient,
  userId: string,
  isMachine: boolean,
  scheduleIds: string[] | null,
  range: { from: string; to: string },
): Promise<NextResponse> {
  let rangeQuery = supabase
    .from('scheduled_posts')
    .select(RESULT_SELECT)
    .eq('user_id', userId)
    .in('status', [...RANGE_STATUSES])
    .gte('slot_at', range.from)
    .lt('slot_at', range.to)
    .order('slot_at', { ascending: true })
    .order('id', { ascending: true });
  if (scheduleIds) rangeQuery = rangeQuery.in('schedule_id', scheduleIds);
  const maxSlots = isMachine ? MACHINE_RANGE_MAX_SLOTS : RANGE_MAX_SLOTS;
  const { data, error } = await rangeQuery.limit(maxSlots + 1);
  if (error) {
    logger.error('[api/schedule/status] range query failed', error);
    return apiErrorResponse(500, 'Failed to load schedule status.', {
      route: 'GET /api/schedule/status',
      code: 'INTERNAL_ERROR',
    });
  }
  const rows = data ?? [];
  const truncated = rows.length > maxSlots;
  const capped = rows.slice(0, maxSlots);
  const nativeAccounts = await readNativeAccountsBatch(
    supabase,
    userId,
    capped.map((row: { publish_outcomes?: unknown }) => row.publish_outcomes),
  );
  const presented = presentRangeRows(capped, nativeAccounts);
  const rangeScheduleIds = [...new Set(capped.map((row: { schedule_id?: unknown }) => row.schedule_id).filter((id): id is string => typeof id === 'string'))];
  const slotIds = capped.map((row: { id?: unknown }) => row.id).filter((id): id is string => typeof id === 'string');
  const [targetLegs, dismissals] = await Promise.all([
    targetLegsBySchedule(supabase, userId, rangeScheduleIds),
    rangeDismissals(supabase, userId, slotIds),
  ]);
  const withTargets = presented.map((row) => ({
    ...row,
    targetLegs: legsOrEmpty(targetLegs, row.schedule_id),
  }));
  const mediaRefById = new Map(
    capped.map((row: { id?: unknown; media_ref?: unknown }) => [
      typeof row.id === 'string' ? row.id : '',
      typeof row.media_ref === 'string' && row.media_ref !== '' ? row.media_ref : null,
    ]),
  );
  const ranged: Record<string, unknown>[] = await withMedia(
    withTargets,
    () => (isMachine ? supabase : createSupabaseServiceClient()),
    userId,
  );
  const withRefs: Record<string, unknown>[] = ranged.map((row) => ({
    ...row,
    mediaRef: typeof row.id === 'string' ? mediaRefById.get(row.id) ?? null : null,
  }));
  const slots = withPostUrl(withRefs);
  return NextResponse.json({ success: true, slots, truncated, dismissals });
}

async function getHandler(request: Request): Promise<NextResponse> {
  const params = new URL(request.url).searchParams;
  const range = parseStatusRange(params);
  if (range.kind === 'error') {
    return apiErrorResponse(400, range.message, { route: 'GET /api/schedule/status', field: 'range' });
  }
  const persona = parseStatusPersonaId(params);
  if (persona.kind === 'error') {
    return apiErrorResponse(400, persona.message, { route: 'GET /api/schedule/status', field: 'personaId' });
  }
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const isMachine = auth.isApiKey === true || auth.isOAuth === true;
  const machineError = machineRangeError(params, isMachine, range.kind);
  if (machineError !== null) {
    return apiErrorResponse(400, machineError, { route: 'GET /api/schedule/status', field: 'range' });
  }
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.scheduleStatus), auth.userId);
  if (limited) return limited;
  const supabase = isMachine ? createSupabaseServiceClient() : await createSupabaseServerClient();
  const userId = auth.userId;

  const visible = await visibleSchedules(
    supabase,
    userId,
    persona.kind === 'persona' ? persona.personaId : null,
  );
  if (visible.kind === 'error') {
    return apiErrorResponse(500, 'Failed to load schedule status.', {
      route: 'GET /api/schedule/status',
      code: 'INTERNAL_ERROR',
    });
  }
  const scheduleIds = visible.kind === 'only' ? visible.scheduleIds : null;
  if (scheduleIds !== null && scheduleIds.length === 0) {
    return range.kind === 'range'
      ? NextResponse.json({ success: true, slots: [], truncated: false, dismissals: [] })
      : NextResponse.json({ success: true, upcoming: [], recent: [], hasAnyPost: false });
  }

  if (range.kind === 'range') {
    return rangeResponse(supabase, userId, isMachine, scheduleIds, range);
  }

  const limit = parseStatusLimit(
    request ? new URL(request.url).searchParams.get('limit') : null,
  );
  let upcomingQuery = supabase
    .from('scheduled_posts')
    .select(`id, slot_at, status, title, error, published_at, schedule_id, ${MEDIA_SELECT}`)
    .eq('user_id', userId)
    .in('status', ['ready'])
    .order('slot_at', { ascending: true });
  let recentQuery = supabase
    .from('scheduled_posts')
    .select(RESULT_SELECT)
    .eq('user_id', userId)
    .in('status', ['published', 'failed', 'expired'])
    .order('slot_at', { ascending: false });
  let publishingQuery = supabase
    .from('scheduled_posts')
    .select(RESULT_SELECT)
    .eq('user_id', userId)
    .in('status', ['publishing'])
    .or(PUBLISHING_OUTCOME_OR_FILTER)
    .order('slot_at', { ascending: true });
  let anyPostQuery = supabase.from('scheduled_posts').select('id').eq('user_id', userId);
  let publishingAnyQuery = supabase
    .from('scheduled_posts')
    .select('id')
    .eq('user_id', userId)
    .in('status', ['publishing']);
  if (scheduleIds) {
    upcomingQuery = upcomingQuery.in('schedule_id', scheduleIds);
    recentQuery = recentQuery.in('schedule_id', scheduleIds);
    publishingQuery = publishingQuery.in('schedule_id', scheduleIds);
    anyPostQuery = anyPostQuery.in('schedule_id', scheduleIds);
    publishingAnyQuery = publishingAnyQuery.in('schedule_id', scheduleIds);
  }

  const [upcoming, recent, publishing, anyPost, publishingAny] = await Promise.all([
    upcomingQuery.limit(limit),
    recentQuery.limit(limit),
    publishingQuery.limit(limit),
    anyPostQuery.limit(1),
    publishingAnyQuery.limit(1),
  ]);

  const queryError = firstQueryError([upcoming, recent, publishing, anyPost, publishingAny]);
  if (queryError !== null) {
    logger.error('[api/schedule/status] query failed', scrubbedError(queryError), {
      upcoming: scrubbedError(upcoming.error),
      recent: scrubbedError(recent.error),
      publishing: scrubbedError(publishing.error),
      anyPost: scrubbedError(anyPost.error),
      publishingAny: scrubbedError(publishingAny.error),
    });
    return apiErrorResponse(500, 'Failed to load schedule status.', {
      route: 'GET /api/schedule/status',
      code: 'INTERNAL_ERROR',
    });
  }
  const serviceOf = () =>
    isMachine ? supabase : createSupabaseServiceClient();
  const [upcomingMedia, recentMedia] = await Promise.all([
    withMedia(
      mergeBySlotAt(
        presentPublishRows(publishing.data),
        presentPublishRows(upcoming.data ?? []),
        limit,
      ),
      serviceOf,
      userId,
    ),
    withMedia(presentPublishRows(recent.data), serviceOf, userId),
  ]);

  return NextResponse.json({
    success: true,
    upcoming: withPostUrl(upcomingMedia),
    recent: withPostUrl(recentMedia),
    hasAnyPost: (anyPost.data?.length ?? 0) > 0,
    ...publishingField(publishingAny.data),
  });
}

export const GET = withApiErrorReporting('GET /api/schedule/status', getHandler, {
  reportSuccess: false,
  getUserId: resolveReportingUserId,
});
