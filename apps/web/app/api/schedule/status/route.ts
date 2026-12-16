import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { isScopedApiKey } from '@/lib/api-keys';
import { logger } from '@/lib/logger';
import { scrubTextLeaves } from '@/lib/scrub-error-text';
import { resolveSlotMediaBatch } from '@/lib/post-detail-media';

import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  parseStatusLimit,
  parseStatusPersonaId,
  parseStatusRange,
  RANGE_MAX_SLOTS,
  RANGE_STATUSES,
} from '@/lib/contracts/schedule';
import { mergeBySlotAt, presentPublishRows, PUBLISHING_OUTCOME_OR_FILTER } from '@/lib/publish-user-notice';
import { postUrlFor } from '@/lib/post-url';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';

const MEDIA_SELECT = 'media_kind, media_ref, media_content_type, media_expires_at';
const firstQueryError = (results: { error: unknown }[]): unknown => results.find((result) => result.error)?.error ?? null;
const publishingField = (rows: unknown[] | null): { hasPublishing?: true } => (rows !== null && rows.length > 0 ? { hasPublishing: true } : {});
const scrubbedError = (error: unknown): unknown => scrubTextLeaves(error);
const RESULT_SELECT =
  `id, slot_at, status, title, error, published_at, schedule_id, publish_outcomes, ${MEDIA_SELECT}`;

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

type StatusAuth = NonNullable<Awaited<ReturnType<typeof requireSupabaseSession>>['auth']>;

type VisibleSchedules = { kind: 'all' } | { kind: 'only'; scheduleIds: string[] } | { kind: 'error' };

async function visibleSchedules(
  supabase: SupabaseClient,
  auth: StatusAuth,
  userId: string,
  personaId: string | null,
): Promise<VisibleSchedules> {
  if (!isScopedApiKey(auth) && personaId === null) return { kind: 'all' };
  const { data, error } = await supabase
    .from('schedules')
    .select('id, persona_id')
    .eq('user_id', userId);
  if (error) {
    logger.error('[api/schedule/status] scope lookup failed', error);
    return { kind: 'error' };
  }
  const allowed = isScopedApiKey(auth) ? (auth.personaIds ?? []) : null;
  const scheduleIds = (data ?? [])
    .filter(
      (row: { persona_id: string | null }) =>
        (allowed === null || row.persona_id === null || allowed.includes(row.persona_id)) &&
        (personaId === null || row.persona_id === personaId),
    )
    .map((row: { id: string }) => row.id);
  return { kind: 'only', scheduleIds };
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
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.scheduleStatus), auth.userId);
  if (limited) return limited;
  const supabase =
    auth.isApiKey === true || auth.isOAuth === true
      ? createSupabaseServiceClient()
      : await createSupabaseServerClient();
  const userId = auth.userId;

  const visible = await visibleSchedules(
    supabase,
    auth,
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
      ? NextResponse.json({ success: true, slots: [], truncated: false })
      : NextResponse.json({ success: true, upcoming: [], recent: [], hasAnyPost: false, awaitingCount: 0 });
  }

  if (range.kind === 'range') {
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
    const { data, error } = await rangeQuery.limit(RANGE_MAX_SLOTS + 1);
    if (error) {
      logger.error('[api/schedule/status] range query failed', error);
      return apiErrorResponse(500, 'Failed to load schedule status.', {
        route: 'GET /api/schedule/status',
        code: 'INTERNAL_ERROR',
      });
    }
    const rows = data ?? [];
    const truncated = rows.length > RANGE_MAX_SLOTS;
    const slots = withPostUrl(
      await withMedia(
        presentPublishRows(rows.slice(0, RANGE_MAX_SLOTS)),
        () => (auth.isApiKey === true || auth.isOAuth === true ? supabase : createSupabaseServiceClient()),
        userId,
      ),
    );
    return NextResponse.json({ success: true, slots, truncated });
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
  let awaitingQuery = supabase
    .from('scheduled_posts')
    .select(`id, slot_at, status, title, description, error, published_at, schedule_id, ${MEDIA_SELECT}`)
    .eq('user_id', userId)
    .in('status', ['awaiting_approval'])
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
  let awaitingCountQuery = supabase
    .from('scheduled_posts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .in('status', ['awaiting_approval']);
  let publishingAnyQuery = supabase
    .from('scheduled_posts')
    .select('id')
    .eq('user_id', userId)
    .in('status', ['publishing']);
  if (scheduleIds) {
    upcomingQuery = upcomingQuery.in('schedule_id', scheduleIds);
    awaitingQuery = awaitingQuery.in('schedule_id', scheduleIds);
    recentQuery = recentQuery.in('schedule_id', scheduleIds);
    publishingQuery = publishingQuery.in('schedule_id', scheduleIds);
    anyPostQuery = anyPostQuery.in('schedule_id', scheduleIds);
    awaitingCountQuery = awaitingCountQuery.in('schedule_id', scheduleIds);
    publishingAnyQuery = publishingAnyQuery.in('schedule_id', scheduleIds);
  }

  const [upcoming, awaiting, recent, publishing, anyPost, awaitingCountResult, publishingAny] = await Promise.all([
    upcomingQuery.limit(limit),
    awaitingQuery.limit(limit),
    recentQuery.limit(limit),
    publishingQuery.limit(limit),
    anyPostQuery.limit(1),
    awaitingCountQuery,
    publishingAnyQuery.limit(1),
  ]);

  const queryError = firstQueryError([upcoming, awaiting, recent, publishing, anyPost, awaitingCountResult, publishingAny]);
  if (queryError !== null) {
    logger.error('[api/schedule/status] query failed', scrubbedError(queryError), {
      upcoming: scrubbedError(upcoming.error),
      awaiting: scrubbedError(awaiting.error),
      recent: scrubbedError(recent.error),
      publishing: scrubbedError(publishing.error),
      anyPost: scrubbedError(anyPost.error),
      awaitingCount: scrubbedError(awaitingCountResult.error),
      publishingAny: scrubbedError(publishingAny.error),
    });
    return apiErrorResponse(500, 'Failed to load schedule status.', {
      route: 'GET /api/schedule/status',
      code: 'INTERNAL_ERROR',
    });
  }
  const awaitingRows = presentPublishRows(awaiting.data ?? []);
  const serviceOf = () =>
    auth.isApiKey === true || auth.isOAuth === true ? supabase : createSupabaseServiceClient();
  const upcomingEnriched = withPostUrl(
    await withMedia(
      mergeBySlotAt(
        mergeBySlotAt(
          presentPublishRows(publishing.data),
          presentPublishRows(upcoming.data ?? []),
          limit,
        ),
        awaitingRows,
        limit + awaitingRows.length,
      ),
      serviceOf,
      userId,
    ),
  );
  const awaitingCount = awaitingCountResult.count ?? (awaiting.data ?? []).length;
  const recentEnriched = withPostUrl(
    await withMedia(presentPublishRows(recent.data), serviceOf, userId),
  );

  return NextResponse.json({
    success: true,
    upcoming: upcomingEnriched,
    recent: recentEnriched,
    hasAnyPost: (anyPost.data?.length ?? 0) > 0,
    awaitingCount,
    ...publishingField(publishingAny.data),
  });
}

export const GET = withApiErrorReporting('GET /api/schedule/status', getHandler, {
  reportSuccess: false,
  getUserId: resolveReportingUserId,
});
