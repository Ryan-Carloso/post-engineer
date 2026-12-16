import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { isPersonaAllowed } from '@/lib/api-keys';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { parseCancelScheduleQuery, CANCEL_PREVIEW_POSTS_LIMIT } from '@/lib/contracts/schedule';
import { isUuid } from '@/lib/schedule-slot-id';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { isCancellableStatus } from '../cancel-slots';

const ROUTE = 'GET /api/schedule/cancel-preview';

interface PreviewPost {
  id: string;
  publishAt: string;
  status: string;
  title: string | null;
}

interface ScheduleRow {
  id: string;
  persona_id: string | null;
  providers: string[];
  publishMode: 'scheduled' | 'asap';
}

function narrowPost(value: unknown): PreviewPost | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || typeof row.slot_at !== 'string' || typeof row.status !== 'string') return null;
  return {
    id: row.id,
    publishAt: row.slot_at,
    status: row.status,
    title: typeof row.title === 'string' ? row.title : null,
  };
}

function narrowSchedule(value: unknown): ScheduleRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string') return null;
  return {
    id: row.id,
    persona_id: typeof row.persona_id === 'string' ? row.persona_id : null,
    providers: Array.isArray(row.providers) ? row.providers.filter((entry): entry is string => typeof entry === 'string') : [],
    publishMode: row.publish_mode === 'asap' ? 'asap' : 'scheduled',
  };
}

function countStatuses(posts: PreviewPost[]) {
  return {
    cancellable: posts.filter((post) => isCancellableStatus(post.status)).length,
    publishing: posts.filter((post) => post.status === 'publishing').length,
    published: posts.filter((post) => post.status === 'published').length,
    failed: posts.filter((post) => post.status === 'failed').length,
    expired: posts.filter((post) => post.status === 'expired').length,
    total: posts.length,
  };
}

type LoadedSchedule = { kind: 'loaded'; schedule: ScheduleRow } | { kind: 'response'; response: NextResponse };
type LoadedPosts = { kind: 'loaded'; posts: PreviewPost[] } | { kind: 'response'; response: NextResponse };

async function loadSchedule(supabase: SupabaseClient, scheduleId: string, userId: string): Promise<LoadedSchedule> {
  const { data, error } = await supabase
    .from('schedules')
    .select('id, persona_id, providers, publish_mode')
    .eq('id', scheduleId)
    .eq('user_id', userId)
    .single();
  if (error !== null && error.code !== 'PGRST116') {
    logger.error('[api/schedule/cancel-preview] schedule lookup failed', error);
    return { kind: 'response', response: apiErrorResponse(500, 'Failed to load the schedule.', { route: ROUTE }) };
  }
  const schedule = narrowSchedule(data);
  if (schedule === null) return { kind: 'response', response: apiErrorResponse(404, 'Schedule not found.', { route: ROUTE }) };
  return { kind: 'loaded', schedule };
}

async function loadPersona(
  supabase: SupabaseClient,
  personaId: string | null,
  userId: string,
): Promise<{ id: string; name: string } | null> {
  if (personaId === null) return null;
  const { data } = await supabase.from('personas').select('id, name').eq('id', personaId).eq('user_id', userId).single();
  const id = typeof data?.id === 'string' ? data.id : null;
  const name = typeof data?.name === 'string' ? data.name : null;
  return id === null || name === null ? null : { id, name };
}

async function loadPosts(supabase: SupabaseClient, scheduleId: string, userId: string): Promise<LoadedPosts> {
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select('id, slot_at, status, title')
    .eq('schedule_id', scheduleId)
    .eq('user_id', userId)
    .order('slot_at', { ascending: true });
  if (error !== null) {
    logger.error('[api/schedule/cancel-preview] slot lookup failed', error);
    return { kind: 'response', response: apiErrorResponse(500, 'Failed to load the posts of the schedule.', { route: ROUTE }) };
  }
  const posts: PreviewPost[] = [];
  for (const raw of Array.isArray(data) ? data : []) {
    const post = narrowPost(raw);
    if (post !== null) posts.push(post);
  }
  return { kind: 'loaded', posts };
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.deletePreview, auth.userId);
  if (limited) return limited;

  const parsed = parseCancelScheduleQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return apiErrorResponse(400, parsed.error, { route: ROUTE, field: 'id' });
  const scheduleId = parsed.query.id;
  if (!isUuid(scheduleId)) return apiErrorResponse(404, 'Schedule not found.', { route: ROUTE });

  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  const schedule = await loadSchedule(supabase, scheduleId, auth.userId);
  if (schedule.kind === 'response') return schedule.response;
  if (schedule.schedule.persona_id !== null && !isPersonaAllowed(auth.personaIds, schedule.schedule.persona_id)) {
    return apiErrorResponse(403, 'This API key does not have access to this schedule.', { route: ROUTE });
  }

  const posts = await loadPosts(supabase, scheduleId, auth.userId);
  if (posts.kind === 'response') return posts.response;

  const counts = countStatuses(posts.posts);
  const cancellable = posts.posts.filter((post) => isCancellableStatus(post.status));
  return NextResponse.json({
    success: true,
    schedule: {
      id: scheduleId,
      persona: await loadPersona(supabase, schedule.schedule.persona_id, auth.userId),
      providers: schedule.schedule.providers,
      publishMode: schedule.schedule.publishMode,
    },
    counts,
    posts: cancellable.slice(0, CANCEL_PREVIEW_POSTS_LIMIT),
    postsTotal: cancellable.length,
  });
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
