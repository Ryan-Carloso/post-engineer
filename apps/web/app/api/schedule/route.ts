import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { isPersonaAllowed } from '@/lib/api-keys';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId, attachApiErrorProperties } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { scrubSecrets } from '@/lib/scrub';
import { parseCancelScheduleQuery, parseListSchedulesQuery, scheduleCursor, type ListSchedulesQuery } from '@/lib/contracts/schedule';
import { isUuid } from '@/lib/schedule-slot-id';
import { removeCancelledMedia } from './cancel-media-cleanup';
import { cancelNativeOnSchedule } from '@/lib/native/sync-actions';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { CANCELLABLE_SLOT_STATUSES, isCancellableStatus, narrowCancelSlot, type ScheduleCancelSlot } from './cancel-slots';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller, RATE_LIMITS } from '@/lib/rate-limit';

function errorResponse(
  status: number,
  error: string,
  route: string,
  extra?: Record<string, unknown>,
  options?: { cause?: unknown; logMessage?: string; metadata?: Record<string, unknown> },
): NextResponse {
  return apiErrorResponse(status, error, { route, extra, ...options });
}

async function assertScheduleScope(
  supabase: SupabaseClient,
  personaScope: readonly string[] | null | undefined,
  scheduleId: string,
  userId: string,
  method: string,
): Promise<NextResponse | null> {
  const { data, error } = await supabase
    .from('schedules')
    .select('persona_id')
    .eq('id', scheduleId)
    .eq('user_id', userId)
    .single();
  if (error && error.code !== 'PGRST116') {
    return errorResponse(500, 'Failed to fetch schedule.', `${method} /api/schedule`, undefined, {
      cause: error,
    });
  }
  if (!data) return errorResponse(404, 'Schedule not found.', `${method} /api/schedule`);
  if (data.persona_id !== null && !isPersonaAllowed(personaScope, data.persona_id)) {
    return errorResponse(403, 'This API key does not have access to this schedule.', `${method} /api/schedule`);
  }
  return null;
}

function selectSchedules(supabase: SupabaseClient, userId: string) {
  return supabase
    .from('schedules')
    .select('id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, threads_account_ids, facebook_account_ids, pinterest_account_ids, pinterest_board_id, threespeak_account_ids, rumble_account_ids, fanvue_account_ids, telegram_account_ids, tumblr_account_ids, ghost_account_ids, wordpress_account_ids, blogger_account_ids, mastodon_account_ids, devto_account_ids, hashnode_account_ids, days_of_week, start_hour, end_hour, posts_per_day, timezone, active, created_at, publish_mode')
    .eq('user_id', userId);
}

function personaFilters(personaScope: readonly string[] | null, personaId: string | undefined): string[] {
  const filters: string[] = [];
  if (personaScope !== null) {
    filters.push(personaScope.length > 0 ? `persona_id.is.null,persona_id.in.(${personaScope.join(',')})` : 'persona_id.is.null');
  }
  if (personaId !== undefined) filters.push(`persona_id.eq.${personaId}`);
  return filters;
}

async function pageResponse(
  supabase: SupabaseClient,
  userId: string,
  personaScope: readonly string[] | null,
  { limit, before, personaId }: ListSchedulesQuery,
): Promise<NextResponse> {
  let rows = selectSchedules(supabase, userId);
  let count = supabase.from('schedules').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  for (const filter of personaFilters(personaScope, personaId)) {
    rows = rows.or(filter);
    count = count.or(filter);
  }
  if (before !== undefined) {
    rows = rows
      .lte('created_at', before.createdAt)
      .or(`created_at.lt."${before.createdAt}",id.lt.${before.id}`);
  }
  const [listed, counted] = await Promise.all([
    rows.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1),
    count,
  ]);
  if (listed.error !== null || counted.error !== null || counted.count === null) {
    return errorResponse(500, 'Failed to list schedules.', 'GET /api/schedule', undefined, {
      cause: listed.error ?? counted.error ?? new Error('the schedule count came back empty'),
    });
  }
  const schedules = listed.data.slice(0, limit);
  const last = schedules.at(-1);
  const nextBefore = listed.data.length > limit && last !== undefined ? scheduleCursor(last) : null;
  return NextResponse.json({ success: true, schedules, total: counted.count, nextBefore });
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.scheduleList), auth.userId);
  if (limited) return limited;
  const user = { id: auth.userId };
  const listQuery = parseListSchedulesQuery(request === undefined ? new URLSearchParams() : new URL(request.url).searchParams);
  if (!listQuery.ok) return errorResponse(400, listQuery.error, 'GET /api/schedule');
  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  if (listQuery.query !== null) return pageResponse(supabase, user.id, auth.personaIds ?? null, listQuery.query);

  const { data, error } = await selectSchedules(supabase, user.id)
    .order('created_at', { ascending: true });

  if (error) {
    return errorResponse(500, 'Failed to list schedules.', 'GET /api/schedule', undefined, {
      cause: error,
    });
  }

  const schedules = (data ?? []).filter(
    (schedule) =>
      schedule.persona_id === null ||
      isPersonaAllowed(auth.personaIds, schedule.persona_id),
  );

  return NextResponse.json({ success: true, schedules });
}

function readCancelSlots(slotData: unknown, scheduleId: string, userId: string): ScheduleCancelSlot[] {
  const seen: ScheduleCancelSlot[] = [];
  for (const raw of Array.isArray(slotData) ? slotData : []) {
    const slot = narrowCancelSlot(raw);
    if (!slot) {
      logger.error('[api/schedule] cancel skipped a slot row that could not be read', { scheduleId, userId });
      continue;
    }
    seen.push(slot);
  }
  return seen.filter((slot) => isCancellableStatus(slot.status));
}

function remainingSlotIds(rows: unknown): Set<string> {
  const ids = new Set<string>();
  for (const raw of Array.isArray(rows) ? rows : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const id = (raw as Record<string, unknown>).id;
    if (typeof id === 'string') ids.add(id);
  }
  return ids;
}

async function deleteHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.scheduleDelete, auth.userId);
  if (limited) return limited;
  const user = { id: auth.userId };
  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  const cancelQuery = parseCancelScheduleQuery(new URL(request.url).searchParams);
  if (!cancelQuery.ok) return errorResponse(400, cancelQuery.error, 'DELETE /api/schedule');
  const scheduleId = cancelQuery.query.id;

  if (!isUuid(scheduleId)) {
    return errorResponse(404, 'Schedule not found.', 'DELETE /api/schedule');
  }

  if (auth.isApiKey === true && Array.isArray(auth.personaIds)) {
    const scopeError = await assertScheduleScope(supabase, auth.personaIds, scheduleId, user.id, 'DELETE');
    if (scopeError) return scopeError;
  }

  const { data: slotData, error: slotsError } = await supabase
    .from('scheduled_posts')
    .select('id, status, schedule_id, slot_at, media_kind, media_ref, thumbnail_upload_id')
    .eq('schedule_id', scheduleId)
    .eq('user_id', user.id);
  if (slotsError) {
    return errorResponse(500, 'Failed to list schedule slots.', 'DELETE /api/schedule', undefined, {
      cause: slotsError,
    });
  }

  const cancellable = readCancelSlots(slotData, scheduleId, user.id);

  const nativeFailure = await cancelNativeOnSchedule('DELETE /api/schedule', scheduleId, user.id);
  if (nativeFailure) return nativeFailure;

  const service = createSupabaseServiceClient();
  const { error: slotDeleteError } = await service
    .from('scheduled_posts')
    .delete()
    .eq('schedule_id', scheduleId)
    .eq('user_id', user.id)
    .in('status', [...CANCELLABLE_SLOT_STATUSES]);
  if (slotDeleteError) {
    return errorResponse(500, 'Failed to cancel unpublished slots.', 'DELETE /api/schedule', undefined, {
      cause: slotDeleteError,
    });
  }
  await syncSlotsDispatch(cancellable.map((slot) => slot.id));

  const { data: remainingData, error: remainingError } = await supabase
    .from('scheduled_posts')
    .select('id, status, media_kind, media_ref, thumbnail_upload_id')
    .eq('schedule_id', scheduleId)
    .eq('user_id', user.id);
  if (remainingError) {
    logger.error('[api/schedule] cancel could not re-read slots after delete', remainingError, {
      scheduleId,
      userId: user.id,
    });
    return errorResponse(
      500,
      'Unpublished slots were removed but could not be confirmed.',
      'DELETE /api/schedule',
      undefined,
      { cause: remainingError },
    );
  }
  const remainingIds = remainingSlotIds(remainingData);
  const removed = cancellable.filter((slot) => !remainingIds.has(slot.id));

  await removeCancelledMedia(createSupabaseServiceClient(), removed, user.id);

  const { error: deleteError } = await service
    .from('schedules')
    .delete()
    .eq('id', scheduleId)
    .eq('user_id', user.id);

  if (deleteError) {
    return errorResponse(
      500,
      'Unpublished slots were removed but the schedule could not be deleted.',
      'DELETE /api/schedule',
      undefined,
      { cause: deleteError },
    );
  }
  const response = NextResponse.json({
    success: true,
    cancelledSlotIds: removed.map((slot) => slot.id),
  });
  attachApiErrorProperties(response, scrubSecrets({ scheduleId }));
  return response;
}

export const GET = withApiErrorReporting('GET /api/schedule', getHandler, {
  reportSuccess: false,
  getUserId: resolveReportingUserId,
});
export const DELETE = withApiErrorReporting('DELETE /api/schedule', deleteHandler, { getUserId: resolveReportingUserId });
