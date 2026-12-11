import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { personaScopeOf } from '@/lib/post-detail';
import { statusSources } from '@/lib/contracts/slot-lifecycle';
import { loadAwaitingApprovalSlot, notAwaitingApproval, validateOwnedSlotPlan, type SlotRouteContext } from '../owned-slot';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { assertAccessActive } from '@/lib/access';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { createSupabaseVideoUploadStore } from '@/lib/videos/signed-upload';
import { SCHEDULED_UPLOAD_EXPIRY_MS } from '@/lib/videos/upload-expiry';
import { publishHeldSlot } from './publish-held';

const ROUTE = 'POST /api/schedule/slots/[slotId]/approve';
const APPROVAL_SLOT_GRACE_MS = 5 * 60 * 1000;

async function approveScheduledSlot(
  serviceClient: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  slot: { id: string; status: string; media_kind: string | null; media_ref: string | null },
  slotAtMs: number,
): Promise<NextResponse | null> {
  if (slot.media_kind === 'upload' && slot.media_ref !== null) {
    const uploadStore = createSupabaseVideoUploadStore();
    const extended = await uploadStore.updateUpload(slot.media_ref, 'ready', {
      expires_at: new Date(slotAtMs + SCHEDULED_UPLOAD_EXPIRY_MS).toISOString(),
    });
    if (!extended) {
      return apiErrorResponse(409, errorMessage(ERROR_CODES.VIDEO_UPLOAD_CONSUMED), {
        route: ROUTE,
        code: ERROR_CODES.VIDEO_UPLOAD_CONSUMED,
      });
    }
  }

  const { error: updateError } = await serviceClient
    .from('scheduled_posts')
    .update({ status: 'ready' })
    .eq('id', slot.id)
    .eq('user_id', userId)
    .in('status', [...statusSources('approve')])
    .select('id')
    .single();
  if (updateError) {
    if ((updateError as { code?: string }).code === 'PGRST116') {
      return notAwaitingApproval(ROUTE, 'approve', slot.status);
    }
    return apiErrorResponse(500, 'Failed to approve slot.', {
      route: ROUTE,
      cause: updateError,
    });
  }
  await seedNativeSlot(slot.id);
  await syncSlotDispatch(slot.id);
  return null;
}

async function postHandler(request: Request, context: SlotRouteContext): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.slotApprove, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'API keys cannot approve posts. Sign in to approve.', { route: ROUTE });
  }
  const owned = await loadAwaitingApprovalSlot(context, auth.userId, personaScopeOf(auth), ROUTE, 'approve');
  if ('error' in owned) return owned.error;
  const { slot, publishMode } = owned;

  const serviceClient = createSupabaseServiceClient();
  const blocked = await assertAccessActive(auth.userId, { route: ROUTE });
  if (blocked) return blocked;
  const planFailure = await validateOwnedSlotPlan(serviceClient, owned, ROUTE);
  if (planFailure !== null) return planFailure;

  const slotAtMs = Date.parse(slot.slot_at);
  if (publishMode === 'scheduled' && slotAtMs < Date.now() - APPROVAL_SLOT_GRACE_MS) {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.SLOT_EXPIRED), {
      route: ROUTE,
      code: ERROR_CODES.SLOT_EXPIRED,
    });
  }

  if (publishMode === 'asap') {
    return publishHeldSlot({ request, serviceClient, userId: auth.userId, slot, route: ROUTE });
  }

  const approveFailure = await approveScheduledSlot(serviceClient, auth.userId, slot, slotAtMs);
  if (approveFailure !== null) return approveFailure;
  return NextResponse.json({ success: true, status: 'ready' });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
