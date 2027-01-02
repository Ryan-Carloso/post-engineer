import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { resolveSlotUuid } from '@/lib/schedule-slot-id';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, errorMessage, formatErrorMessage } from '@/lib/error-codes';
import { assertAccessActive } from '@/lib/access';
import { logger } from '@/lib/logger';
import { syncSlotMediaExpiry } from '@/lib/dispatch/media-expiry';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { loadOwnedSlot, validateOwnedSlotPlan, type SlotRouteContext } from '../owned-slot';
import { reachableByOperation } from '@/lib/contracts/slot-lifecycle';
import { hasMissingUploadMedia } from '@/lib/videos/slot-upload-references';

const ROUTE = 'POST /api/schedule/slots/[slotId]/retry';

async function postHandler(request: Request, context: SlotRouteContext): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.slotRetry, auth.userId);
  if (limited) return limited;
  const slotId = resolveSlotUuid((await context.params).slotId);
  if (slotId === null) return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });

  const supabase =
    auth.isApiKey === true || auth.isOAuth === true ? createSupabaseServiceClient() : await createSupabaseServerClient();
  const owned = await loadOwnedSlot(supabase, slotId, auth.userId);
  if ('error' in owned) return owned.error;
  const blocked = await assertAccessActive(auth.userId, { route: ROUTE });
  if (blocked) return blocked;
  const serviceClient = createSupabaseServiceClient();
  const mediaMissing = await hasMissingUploadMedia(serviceClient, auth.userId, owned.slot).catch((error: unknown) => {
    logger.warn('[api/schedule/slots] upload media lookup failed', {
      slotId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  });
  if (mediaMissing) {
    return apiErrorResponse(410, errorMessage(ERROR_CODES.MEDIA_EXPIRED), { route: ROUTE, code: ERROR_CODES.MEDIA_EXPIRED });
  }
  const planFailure = await validateOwnedSlotPlan(serviceClient, owned, ROUTE);
  if (planFailure !== null) return planFailure;

  const { data, error } = await serviceClient.rpc('retry_failed_slot', {
    p_slot_id: slotId,
    p_user_id: auth.userId,
    p_now: new Date().toISOString(),
  });
  if (error) {
    logger.error('[api/schedule/slots] retry failed', error, { slotId, user_id: auth.userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (data === 'ok') {
    await syncSlotMediaExpiry(slotId);
    await seedNativeSlot(slotId);
    await syncSlotDispatch(slotId);
    return NextResponse.json({ success: true, status: 'ready' });
  }
  if (data === 'not_found') return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });
  if (data === 'not_retryable') {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.SLOT_NOT_RETRYABLE), {
      route: ROUTE,
      code: ERROR_CODES.SLOT_NOT_RETRYABLE,
      metadata: { status: owned.slot.status },
      extra: { status: owned.slot.status, reachableByOperation: reachableByOperation(owned.slot.status) },
    });
  }
  if (data === 'media_expired') {
    return apiErrorResponse(410, errorMessage(ERROR_CODES.MEDIA_EXPIRED), { route: ROUTE, code: ERROR_CODES.MEDIA_EXPIRED });
  }
  logger.error('[api/schedule/slots] retry returned an unknown result', new Error(`retry_failed_slot returned ${String(data)}`), { slotId });
  return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
