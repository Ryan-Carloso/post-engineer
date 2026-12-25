import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import type { SlotStatus } from '@/lib/contracts/slot-lifecycle';
import { mapIdBatches, readAllIds } from '@/lib/supabase/id-batches';
import { scopedPersonaIdQuery } from '../persona-id-query';

const ROUTE = 'GET /api/persona/delete-preview';
const UPCOMING_SLOT_STATUSES = ['ready', 'publishing'] as const;

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.deletePreview, auth.userId);
  if (limited) return limited;
  const supabase =
    auth.isApiKey === true || auth.isOAuth === true
      ? createSupabaseServiceClient()
      : await createSupabaseServerClient();

  const requested = scopedPersonaIdQuery(request, auth.personaIds, ROUTE);
  if ('error' in requested) return requested.error;
  const personaId = requested.personaId;

  const { data: persona, error: personaError } = await supabase
    .from('personas')
    .select('id, name')
    .eq('id', personaId)
    .eq('user_id', auth.userId)
    .single();
  if (personaError || !persona) {
    if (personaError?.code === 'PGRST116') {
      return apiErrorResponse(404, 'Persona not found.', {
        route: ROUTE,
        code: ERROR_CODES.PERSONA_NOT_FOUND,
      });
    }
    logger.error('[api/persona/delete-preview] persona lookup failed', personaError);
    return apiErrorResponse(500, 'Failed to load persona.', {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }

  const countSlots = async (scheduleIds: readonly string[], statuses: readonly SlotStatus[]): Promise<number> => {
    const counts = await mapIdBatches(scheduleIds, async (batch) => {
      const { count, error } = await supabase
        .from('scheduled_posts')
        .select('id', { head: true, count: 'exact' })
        .in('schedule_id', batch)
        .in('status', statuses)
        .eq('user_id', auth.userId);
      if (error) throw new Error(`slot count failed: ${error.message}`, { cause: error });
      if (count === null) throw new Error('slot count came back without a total');
      return count;
    });
    return counts.reduce((total, count) => total + count, 0);
  };

  let counts: { schedules: number; upcomingSlots: number; publishedSlots: number; failedSlots: number };
  try {
    const scheduleIds = await readAllIds(() =>
      supabase.from('schedules').select('id', { count: 'exact' }).eq('persona_id', personaId).eq('user_id', auth.userId),
    );
    const [upcomingSlots, publishedSlots, failedSlots] = await Promise.all([
      countSlots(scheduleIds, UPCOMING_SLOT_STATUSES),
      countSlots(scheduleIds, ['published']),
      countSlots(scheduleIds, ['failed']),
    ]);
    counts = { schedules: scheduleIds.length, upcomingSlots, publishedSlots, failedSlots };
  } catch (error) {
    logger.error('[api/persona/delete-preview] count lookup failed', error);
    return apiErrorResponse(500, 'Failed to load delete preview.', {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }

  return NextResponse.json({
    success: true,
    persona: {
      id: typeof persona.id === 'string' ? persona.id : '',
      name: typeof persona.name === 'string' ? persona.name : '',
    },
    counts,
  });
}

export const GET = withApiErrorReporting('GET /api/persona/delete-preview', getHandler, { getUserId: resolveReportingUserId });
