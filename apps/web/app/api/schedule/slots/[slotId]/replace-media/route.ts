import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { personaScopeOf } from '@/lib/post-detail';
import { resolveSlotUuid } from '@/lib/schedule-slot-id';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { assertAccessActive } from '@/lib/access';
import { logger } from '@/lib/logger';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { clearNativeOnReupload } from '@/lib/native/sync-actions';
import { createSupabaseVideoUploadStore } from '@/lib/videos/signed-upload';
import { SCHEDULED_UPLOAD_EXPIRY_MS } from '@/lib/videos/upload-expiry';
import { ExistingMediaError, loadReadyVideoUpload } from '@/app/api/media/publish-existing/media-resolve';
import { VideoUploadError, assertUploadFitsProviders } from '@/lib/videos/signed-upload';
import {
  UPLOAD_SLOT_REFERENCE_INDEX,
  assertUploadNotScheduled,
  uploadAlreadyScheduledError,
} from '@/lib/videos/upload-slot-reference';
import { loadOwnedSlot, validateOwnedSlotPlan, type SlotRouteContext } from '../owned-slot';
import { canStartOperation, reachableByOperation, type SlotOperationSources } from '@/lib/contracts/slot-lifecycle';

const ROUTE = 'POST /api/schedule/slots/[slotId]/replace-media';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readUploadId(request: Request): Promise<string | NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(400, 'Request body must be valid JSON.', { route: ROUTE });
  }
  const uploadId = (body as { uploadId?: unknown } | null)?.uploadId;
  if (typeof uploadId !== 'string' || !UUID_PATTERN.test(uploadId)) {
    return apiErrorResponse(400, 'uploadId must be a UUID.', { route: ROUTE, field: 'uploadId' });
  }
  return uploadId;
}

function replacePatch(slot: { slot_at: string }, contentType: string, uploadId: string) {
  return {
    media_kind: 'upload' as const,
    media_ref: uploadId,
    media_content_type: contentType,
    status: 'ready' as const,
    error: null,
    publish_attempts: 0,
    media_claimed_at: null,
    media_expires_at: null,
    publish_not_before: null,
    slot_at: slot.slot_at,
  };
}

type ReadyUpload = Awaited<ReturnType<typeof loadReadyVideoUpload>>;

async function bindReadyUpload(
  userId: string,
  uploadId: string,
  slotAt: string,
  providers: readonly string[],
): Promise<{ uploadRow: ReadyUpload } | { error: NextResponse }> {
  const store = createSupabaseVideoUploadStore();
  let uploadRow: ReadyUpload;
  try {
    uploadRow = await loadReadyVideoUpload(store, userId, uploadId, new Date());
    assertUploadFitsProviders(uploadRow, providers);
  } catch (error) {
    if (error instanceof ExistingMediaError || error instanceof VideoUploadError) {
      return { error: apiErrorResponse(error.status, error.message, { route: ROUTE, code: error.code, field: 'uploadId' }) };
    }
    throw error;
  }
  const extended = await store.updateUpload(uploadRow.id, 'ready', {
    expires_at: new Date(Math.max(Date.parse(slotAt), Date.now()) + SCHEDULED_UPLOAD_EXPIRY_MS).toISOString(),
  });
  if (!extended) {
    return {
      error: apiErrorResponse(409, formatErrorMessage(ERROR_CODES.VIDEO_UPLOAD_CONSUMED), {
        route: ROUTE,
        code: ERROR_CODES.VIDEO_UPLOAD_CONSUMED,
        field: 'uploadId',
      }),
    };
  }
  return { uploadRow };
}

async function bindReplacementUpload(
  userId: string,
  uploadId: string,
  slotAt: string,
  providers: string[] | null,
): Promise<{ uploadRow: ReadyUpload } | { error: NextResponse }> {
  return bindReadyUpload(userId, uploadId, slotAt, providers === null ? [] : providers);
}

async function persistReplacePatch(
  serviceClient: ReturnType<typeof createSupabaseServiceClient>,
  slot: { id: string; slot_at: string },
  userId: string,
  currentStatus: SlotOperationSources<'replaceMedia'>,
  uploadRow: ReadyUpload,
): Promise<NextResponse | null> {
  const contentType = uploadRow.declared_content_type ?? uploadRow.detected_content_type ?? 'video/mp4';
  const { slot_at: _slotAt, ...patch } = replacePatch(slot, contentType, uploadRow.id);
  const { error: updateError } = await serviceClient
    .from('scheduled_posts')
    .update(patch)
    .eq('id', slot.id)
    .eq('user_id', userId)
    .in('status', [currentStatus])
    .select('id')
    .single();
  if (updateError === null) {
    await syncSlotDispatch(slot.id);
    return null;
  }
  if ((updateError as { code?: string }).code === 'PGRST116') {
    return apiErrorResponse(409, 'The slot changed before this update. Reload and try again.', { route: ROUTE });
  }
  const violation = updateError as { code?: string; message?: string };
  if (
    violation.code === '23505' &&
    typeof violation.message === 'string' &&
    violation.message.includes(UPLOAD_SLOT_REFERENCE_INDEX)
  ) {
    const taken = uploadAlreadyScheduledError();
    return apiErrorResponse(taken.status, taken.message, { route: ROUTE, code: taken.code, field: 'uploadId' });
  }
  logger.error('[api/schedule/slots] replace media failed', updateError, { slotId: slot.id, userId });
  return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
    route: ROUTE,
    code: ERROR_CODES.INTERNAL_ERROR,
  });
}

async function postHandler(request: Request, context: SlotRouteContext): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.slotWrite, auth.userId);
  if (limited) return limited;
  const slotId = resolveSlotUuid((await context.params).slotId);
  if (slotId === null) return apiErrorResponse(404, 'Slot not found.', { route: ROUTE });

  const parsedUploadId = await readUploadId(request);
  if (parsedUploadId instanceof NextResponse) return parsedUploadId;
  const uploadId = parsedUploadId;

  const supabase =
    auth.isApiKey === true || auth.isOAuth === true ? createSupabaseServiceClient() : await createSupabaseServerClient();
  const owned = await loadOwnedSlot(supabase, slotId, auth.userId, personaScopeOf(auth));
  if ('error' in owned) return owned.error;
  const { slot } = owned;
  const currentStatus = slot.status;
  const replaceable = canStartOperation('replaceMedia', currentStatus);
  if (!replaceable) {
    return apiErrorResponse(409, formatErrorMessage(ERROR_CODES.SLOT_NOT_REPLACEABLE), {
      route: ROUTE,
      code: ERROR_CODES.SLOT_NOT_REPLACEABLE,
      metadata: { status: slot.status },
      extra: { status: slot.status, reachableByOperation: reachableByOperation(slot.status) },
    });
  }
  const blocked = await assertAccessActive(auth.userId, { route: ROUTE });
  if (blocked) return blocked;
  const serviceClient = createSupabaseServiceClient();
  const planFailure = await validateOwnedSlotPlan(serviceClient, owned, ROUTE, undefined, {
    mediaKind: 'upload',
    mediaRef: uploadId,
  });
  if (planFailure !== null) return planFailure;
  try {
    await assertUploadNotScheduled(serviceClient, auth.userId, uploadId);
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return apiErrorResponse(error.status, error.message, { route: ROUTE, code: error.code, field: 'uploadId' });
    }
    throw error;
  }

  const bound = await bindReplacementUpload(auth.userId, uploadId, slot.slot_at, owned.schedule.providers);
  if ('error' in bound) return bound.error;
  const nativeFailure = await clearNativeOnReupload(ROUTE, slot.id, auth.userId);
  if (nativeFailure !== null) return nativeFailure;
  const updateFailure = await persistReplacePatch(serviceClient, slot, auth.userId, currentStatus, bound.uploadRow);
  if (updateFailure !== null) return updateFailure;
  return NextResponse.json({ success: true, status: 'ready' });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
