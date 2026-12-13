import { NextResponse } from 'next/server';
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
  slotAt: string;
  status: string;
  title: string | null;
}

function narrowPost(value: unknown): PreviewPost | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || typeof row.slot_at !== 'string' || typeof row.status !== 'string') return null;
  return {
    id: row.id,
    slotAt: row.slot_at,
    status: row.status,
    title: typeof row.title === 'string' ? row.title : null,
  };
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.deletePreview, auth.userId);
  if (limited) return limited;

  const parsed = parseCancelScheduleQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return apiErrorResponse(400, parsed.error, { route: ROUTE });
  const scheduleId = parsed.query.id;
  if (!isUuid(scheduleId)) return apiErrorResponse(404, 'Schedule not found.', { route: ROUTE });

  const supabase = auth.isApiKey === true || auth.isOAuth === true
    ? createSupabaseServiceClient()
    : await createSupabaseServerClient();

  const { data: schedule, error: scheduleError } = await supabase
    .from('schedules')
    .select('id, persona_id, providers, publish_mode')
    .eq('id', scheduleId)
    .eq('user_id', auth.userId)
    .single();
  if (scheduleError && scheduleError.code !== 'PGRST116') {
    logger.error('[api/schedule/cancel-preview] schedule lookup failed', scheduleError);
    return apiErrorResponse(500, 'Failed to load the schedule.', { route: ROUTE });
  }
  if (!schedule) return apiErrorResponse(404, 'Schedule not found.', { route: ROUTE });
  if (schedule.persona_id !== null && !isPersonaAllowed(auth.personaIds, schedule.persona_id)) {
    return apiErrorResponse(403, 'This API key does not have access to this schedule.', { route: ROUTE });
  }

  let persona: { id: string; name: string } | null = null;
  if (typeof schedule.persona_id === 'string') {
    const { data: owner } = await supabase
      .from('personas')
      .select('id, name')
      .eq('id', schedule.persona_id)
      .eq('user_id', auth.userId)
      .single();
    const id = typeof owner?.id === 'string' ? owner.id : null;
    const name = typeof owner?.name === 'string' ? owner.name : null;
    if (id !== null && name !== null) persona = { id, name };
  }

  const { data: slotRows, error: slotsError } = await supabase
    .from('scheduled_posts')
    .select('id, slot_at, status, title')
    .eq('schedule_id', scheduleId)
    .eq('user_id', auth.userId)
    .order('slot_at', { ascending: true });
  if (slotsError) {
    logger.error('[api/schedule/cancel-preview] slot lookup failed', slotsError);
    return apiErrorResponse(500, 'Failed to load the posts of the schedule.', { route: ROUTE });
  }

  const posts: PreviewPost[] = [];
  for (const raw of slotRows ?? []) {
    const post = narrowPost(raw);
    if (post !== null) posts.push(post);
  }

  const cancellablePosts = posts.filter((post) => isCancellableStatus(post.status));
  const counts = {
    cancellable: cancellablePosts.length,
    publishing: posts.filter((post) => post.status === 'publishing').length,
    published: posts.filter((post) => post.status === 'published').length,
    failed: posts.filter((post) => post.status === 'failed').length,
    expired: posts.filter((post) => post.status === 'expired').length,
    total: posts.length,
  };

  return NextResponse.json({
    success: true,
    schedule: {
      id: scheduleId,
      persona,
      providers: Array.isArray(schedule.providers) ? schedule.providers : [],
      publishMode: schedule.publish_mode === 'asap' ? 'asap' : 'scheduled',
    },
    counts,
    posts: cancellablePosts.slice(0, CANCEL_PREVIEW_POSTS_LIMIT),
    postsTotal: cancellablePosts.length,
  });
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
