import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { getSlotPost, personaScopeOf } from '@/lib/post-detail';
import { validateScheduleWindow } from '@/lib/schedule-window';
import { hasExplicitOffset } from '@/lib/timezone';
import { checkFirstComment } from '@/lib/contracts/first-comment';
import { isCommentProvider } from '@/lib/contracts/providers';
import { isSlotMutable } from '@/lib/contracts/slot-lifecycle';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { assertAccessActive } from '@/lib/access';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { syncSlotMediaExpiry } from '@/lib/dispatch/media-expiry';
import { keepSlotThumbnail, readSlotThumbnail } from '@/lib/slot-thumbnail-edit';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { cancelNativeOnSlot, syncNativeOnEdit, type NativeEditRequest } from '@/lib/native/sync-actions';
import { loadOwnedSlot, validateOwnedSlotPlan, type OwnedSlot, type SlotRouteContext } from './owned-slot';
import { openSlotRequest } from './slot-session';

function notDeletable(status: string): NextResponse {
  return apiErrorResponse(
    409,
    status === 'published' ? 'A published post cannot be deleted.' : `A slot with status "${status}" cannot be deleted.`,
    { route: 'DELETE /api/schedule/slots', metadata: { status } },
  );
}

async function getHandler(
  request: Request,
  context: SlotRouteContext,
): Promise<NextResponse> {
  const opened = await openSlotRequest(request, context, RATE_LIMITS.deletePreview, 'GET /api/schedule/slots');
  if ('error' in opened) return opened.error;
  const { auth, supabase, slotId: resolvedSlotId } = opened;

  let detail;
  try {
    detail = await getSlotPost(supabase, resolvedSlotId, auth.userId, personaScopeOf(auth));
  } catch (error) {
    logger.error('[api/schedule/slots] slot lookup failed', error);
    return apiErrorResponse(500, 'Failed to load post.', {
      route: 'GET /api/schedule/slots',
      cause: error,
    });
  }
  if (!detail) {
    return apiErrorResponse(404, 'Slot not found.', { route: 'GET /api/schedule/slots' });
  }
  return NextResponse.json({ success: true, ...detail });
}

async function deleteHandler(
  request: Request,
  context: SlotRouteContext,
): Promise<NextResponse> {
  const opened = await openSlotRequest(request, context, RATE_LIMITS.slotWrite, 'DELETE /api/schedule/slots');
  if ('error' in opened) return opened.error;
  const { auth, supabase, slotId: resolvedSlotId } = opened;

  const owned = await loadOwnedSlot(supabase, resolvedSlotId, auth.userId, personaScopeOf(auth));
  if ('error' in owned) return owned.error;
  const slot = owned.slot;

  if (!isSlotMutable(slot.status)) {
    return notDeletable(slot.status);
  }

  const nativeFailure = await cancelNativeOnSlot('DELETE /api/schedule/slots', slot.id, auth.userId);
  if (nativeFailure !== null) return nativeFailure;

  const { data: deleteResult, error: rpcError } = await createSupabaseServiceClient().rpc('delete_slot_if_not_last', {
    p_slot_id: slot.id,
    p_user_id: auth.userId,
  });
  if (rpcError) {
    return apiErrorResponse(500, 'Failed to delete slot.', {
      route: 'DELETE /api/schedule/slots',
      cause: rpcError,
    });
  }
  if (deleteResult === 'is_last_slot') {
    return apiErrorResponse(409, 'The schedule’s last slot cannot be deleted — delete the schedule instead.', {
      route: 'DELETE /api/schedule/slots',
    });
  }
  if (deleteResult === 'not_found') {
    return apiErrorResponse(404, 'Slot not found.', { route: 'DELETE /api/schedule/slots' });
  }
  if (deleteResult !== 'deleted') {
    return notDeletable(slot.status);
  }
  await syncSlotDispatch(slot.id);
  return NextResponse.json({ success: true });
}

type TextFieldResult = { ok: true; text: string } | { ok: false; error: string };

function parseTextField(raw: unknown, field: string, maxLength: number): TextFieldResult | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, error: `${field} must be a non-empty string.` };
  const text = raw.trim();
  if (text.length > maxLength) return { ok: false, error: `${field} must be at most ${maxLength} characters.` };
  return { ok: true, text };
}

type ThumbnailPatch = { uploadId: string; thumbnail: YoutubeThumbnail };

async function parseThumbnailPatch(
  owned: OwnedSlot,
  userId: string,
  raw: unknown,
): Promise<ThumbnailPatch | { error: NextResponse } | undefined> {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { error: apiErrorResponse(400, 'thumbnailUploadId must be an upload id.', { route: 'PATCH /api/schedule/slots', field: 'thumbnailUploadId' }) };
  }
  const providers = owned.schedule.providers;
  if (providers === null || !providers.includes('youtube')) {
    return {
      error: apiErrorResponse(400, 'thumbnailUploadId only applies to YouTube: add youtube to the providers.', {
        route: 'PATCH /api/schedule/slots',
        field: 'thumbnailUploadId',
      }),
    };
  }
  if (owned.slot.media_kind !== 'upload') {
    return {
      error: apiErrorResponse(400, 'thumbnailUploadId needs a video: use replace-media first.', {
        route: 'PATCH /api/schedule/slots',
        field: 'thumbnailUploadId',
      }),
    };
  }
  const read = await readSlotThumbnail(createSupabaseServiceClient(), userId, raw.trim());
  if (!read.ok) {
    return {
      error: apiErrorResponse(read.status, read.error, {
        route: 'PATCH /api/schedule/slots',
        code: read.code,
        field: 'thumbnailUploadId',
      }),
    };
  }
  return { uploadId: read.row.id, thumbnail: read.thumbnail };
}

type SlotAtResult = { ok: true; isoSlotAt: string } | { ok: false; status: number; error: string };

function parseSlotAt(raw: unknown, publishMode: string): SlotAtResult | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') return { ok: false, status: 400, error: 'slotAt must be an ISO date string.' };
  if (!hasExplicitOffset(raw)) {
    return { ok: false, status: 400, error: 'slotAt must carry an explicit timezone offset (Z or ±hh:mm).' };
  }
  if (publishMode === 'asap') {
    return { ok: false, status: 409, error: 'An ASAP post has no scheduled time to move.' };
  }
  const window = validateScheduleWindow(raw);
  if (!window.ok) return { ok: false, status: 400, error: window.error };
  return { ok: true, isoSlotAt: new Date(raw).toISOString() };
}

type SlotUpdatePatch = {
  title?: string;
  description?: string;
  slot_at?: string;
  thumbnail_upload_id?: string;
  first_comment?: string | null;
  status?: 'ready';
  error?: null;
  publish_attempts?: number;
  media_claimed_at?: null;
  media_expires_at?: null;
  publish_not_before?: null;
};

type PatchableStatus = 'awaiting_approval' | 'failed' | 'expired' | 'ready';

function patchAllowedStatuses(status: string): PatchableStatus[] {
  if (status === 'awaiting_approval') return ['awaiting_approval'];
  if (status === 'failed' || status === 'expired') return [status];
  return ['ready'];
}

function applySlotAtPatch(
  slot: OwnedSlot['slot'],
  patch: SlotUpdatePatch,
  slotAt: string,
): NextResponse | null {
  if (slot.status === 'expired') {
    return apiErrorResponse(409, 'An expired post needs new media before it can be scheduled again.', {
      route: 'PATCH /api/schedule/slots',
      metadata: { status: slot.status },
    });
  }
  if (slot.status === 'failed') {
    const expiresAt = slot.media_expires_at;
    const expires = expiresAt === null ? Number.NaN : Date.parse(expiresAt);
    if (!Number.isFinite(expires) || expires <= Date.now()) {
      return apiErrorResponse(409, 'This post has no media left: upload new media before scheduling it again.', {
        route: 'PATCH /api/schedule/slots',
        metadata: { status: slot.status },
      });
    }
  }
  patch.slot_at = slotAt;
  return null;
}

async function updateSlotPatch(
  owned: OwnedSlot,
  userId: string,
  patch: SlotUpdatePatch,
  nativeEdit: NativeEditRequest,
  reviveFailed: boolean,
): Promise<NextResponse | null> {
  const serviceClient = createSupabaseServiceClient();
  const planFailure = await validateOwnedSlotPlan(
    serviceClient,
    owned,
    'PATCH /api/schedule/slots',
    patch.title,
    undefined,
    patch.description,
  );
  if (planFailure !== null) return planFailure;

  if (reviveFailed) {
    patch.status = 'ready';
    patch.error = null;
    patch.publish_attempts = 0;
    patch.media_claimed_at = null;
    patch.media_expires_at = null;
    patch.publish_not_before = null;
  }

  const nativeFailure = await syncNativeOnEdit('PATCH /api/schedule/slots', owned.slot.id, userId, nativeEdit);
  if (nativeFailure !== null) return nativeFailure;

  const { error: updateError } = await serviceClient
    .from('scheduled_posts')
    .update(patch)
    .eq('id', owned.slot.id)
    .eq('user_id', userId)
    .in('status', patchAllowedStatuses(owned.slot.status))
    .select('id')
    .single();
  if (updateError) {
    if ((updateError as { code?: string }).code === 'PGRST116') {
      return apiErrorResponse(409, 'The slot changed before this update. Reload and try again.', {
        route: 'PATCH /api/schedule/slots',
        metadata: { status: owned.slot.status },
      });
    }
    return apiErrorResponse(500, 'Failed to update slot.', {
      route: 'PATCH /api/schedule/slots',
      cause: updateError,
    });
  }
  if (patch.status === 'ready') await seedNativeSlot(owned.slot.id);
  if (patch.thumbnail_upload_id !== undefined) {
    await keepSlotThumbnail(patch.thumbnail_upload_id, new Date());
    await syncSlotMediaExpiry(owned.slot.id);
  }
  if (patch.slot_at !== undefined || patch.status !== undefined || patch.publish_not_before !== undefined) {
    await syncSlotDispatch(owned.slot.id);
  }
  return null;
}

function applyTextPatches(
  patch: SlotUpdatePatch,
  rawTitle: unknown,
  rawDescription: unknown,
): NextResponse | null {
  const description = parseTextField(rawDescription, 'description', 5000);
  if (description !== undefined && !description.ok) {
    return apiErrorResponse(400, description.error, { route: 'PATCH /api/schedule/slots', field: 'description' });
  }
  if (description !== undefined) patch.description = description.text;
  const title = parseTextField(rawTitle, 'title', Number.POSITIVE_INFINITY);
  if (title !== undefined && !title.ok) {
    return apiErrorResponse(400, title.error, { route: 'PATCH /api/schedule/slots', field: 'title' });
  }
  if (title !== undefined) patch.title = title.text;
  return null;
}

function parseFirstCommentPatch(
  owned: OwnedSlot,
  rawFirstComment: unknown,
): { firstComment: string | null } | { error: NextResponse } {
  const checked = checkFirstComment(rawFirstComment);
  if (!checked.ok) {
    return { error: apiErrorResponse(400, checked.error, { route: 'PATCH /api/schedule/slots', field: 'firstComment' }) };
  }
  if (checked.value === null && owned.schedule.providers?.some((provider) => isCommentProvider(provider)) === true) {
    return {
      error: apiErrorResponse(400, 'firstComment is required: the selected networks post a first comment.', {
        route: 'PATCH /api/schedule/slots',
        field: 'firstComment',
      }),
    };
  }
  return { firstComment: checked.value };
}

interface RawEditFields {
  title?: unknown;
  description?: unknown;
  slotAt?: unknown;
  firstComment?: unknown;
  thumbnailUploadId?: unknown;
}

function readEditFields(body: unknown): RawEditFields {
  const record = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  return {
    title: record.title,
    description: record.description,
    slotAt: record.slotAt,
    firstComment: record.firstComment,
    thumbnailUploadId: record.thumbnailUploadId,
  };
}

function isEmptyEdit(fields: RawEditFields): boolean {
  return Object.values(fields).every((value) => value === undefined);
}

function editNeedsApprovalFirst(fields: RawEditFields): boolean {
  return (
    fields.title !== undefined ||
    fields.description !== undefined ||
    fields.firstComment !== undefined ||
    fields.thumbnailUploadId !== undefined
  );
}

interface EditPlan {
  patch: SlotUpdatePatch;
  slotAt: string | undefined;
  firstComment: string | null | undefined;
  reviveFailed: boolean;
}

async function planEdit(
  owned: OwnedSlot,
  userId: string,
  fields: RawEditFields,
): Promise<EditPlan | { error: NextResponse }> {
  const patch: SlotUpdatePatch = {};
  let firstComment: string | null | undefined;
  if (fields.firstComment !== undefined) {
    const parsed = parseFirstCommentPatch(owned, fields.firstComment);
    if ('error' in parsed) return parsed;
    firstComment = parsed.firstComment;
    patch.first_comment = firstComment;
  }
  if (fields.slotAt !== undefined) {
    const blocked = await assertAccessActive(userId, { route: 'PATCH /api/schedule/slots' });
    if (blocked) return { error: blocked };
  }
  const textFailure = applyTextPatches(patch, fields.title, fields.description);
  if (textFailure !== null) return { error: textFailure };
  const parsedSlotAt = parseSlotAt(fields.slotAt, owned.publishMode);
  if (parsedSlotAt !== undefined && !parsedSlotAt.ok) {
    return { error: apiErrorResponse(parsedSlotAt.status, parsedSlotAt.error, { route: 'PATCH /api/schedule/slots' }) };
  }
  const slotAt = parsedSlotAt?.isoSlotAt;
  if (slotAt !== undefined) {
    const slotAtFailure = applySlotAtPatch(owned.slot, patch, slotAt);
    if (slotAtFailure !== null) return { error: slotAtFailure };
  }
  return { patch, slotAt, firstComment, reviveFailed: slotAt !== undefined && owned.slot.status === 'failed' };
}

async function patchHandler(
  request: Request,
  context: SlotRouteContext,
): Promise<NextResponse> {
  const opened = await openSlotRequest(request, context, RATE_LIMITS.slotWrite, 'PATCH /api/schedule/slots');
  if ('error' in opened) return opened.error;
  const { auth, supabase, slotId: resolvedSlotId } = opened;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(400, 'Request body must be valid JSON.', {
      route: 'PATCH /api/schedule/slots',
      field: 'body',
    });
  }

  const owned = await loadOwnedSlot(supabase, resolvedSlotId, auth.userId, personaScopeOf(auth));
  if ('error' in owned) return owned.error;
  const { slot } = owned;

  if (!isSlotMutable(slot.status)) {
    return apiErrorResponse(409, 'This slot cannot be edited in its current state.', {
      route: 'PATCH /api/schedule/slots',
      metadata: { status: slot.status },
    });
  }
  const fields = readEditFields(body);
  if (isEmptyEdit(fields)) {
    return apiErrorResponse(400, 'Provide title, description, slotAt, firstComment or thumbnailUploadId to update.', {
      route: 'PATCH /api/schedule/slots',
      field: 'body',
    });
  }
  if (slot.status === 'awaiting_approval' && editNeedsApprovalFirst(fields)) {
    return apiErrorResponse(409, 'An awaiting-approval slot can only move its scheduled time.', {
      route: 'PATCH /api/schedule/slots',
      metadata: { status: slot.status },
    });
  }
  const planned = await planEdit(owned, auth.userId, fields);
  if ('error' in planned) return planned.error;
  const { patch, slotAt, firstComment, reviveFailed } = planned;

  const thumbnailPatch = await parseThumbnailPatch(owned, auth.userId, fields.thumbnailUploadId);
  if (thumbnailPatch !== undefined && 'error' in thumbnailPatch) return thumbnailPatch.error;
  if (thumbnailPatch !== undefined) patch.thumbnail_upload_id = thumbnailPatch.uploadId;

  const updateFailure = await updateSlotPatch(
    owned,
    auth.userId,
    patch,
    {
      slotAt,
      title: patch.title,
      description: patch.description,
      ...(thumbnailPatch === undefined ? {} : { thumbnail: thumbnailPatch.thumbnail }),
    },
    reviveFailed,
  );
  if (updateFailure !== null) return updateFailure;
  return NextResponse.json({
    success: true,
    ...(patch.title === undefined ? {} : { title: patch.title }),
    ...(patch.description === undefined ? {} : { description: patch.description }),
    ...(slotAt === undefined ? {} : { slotAt }),
    ...(firstComment !== undefined ? { firstComment } : {}),
    ...(thumbnailPatch === undefined ? {} : { thumbnailUploadId: thumbnailPatch.uploadId }),
  });
}

export const GET = withApiErrorReporting('GET /api/schedule/slots/[slotId]', getHandler, {
  reportSuccess: false,
  getUserId: resolveReportingUserId,
});
export const DELETE = withApiErrorReporting('DELETE /api/schedule/slots/[slotId]', deleteHandler, { getUserId: resolveReportingUserId });
export const PATCH = withApiErrorReporting('PATCH /api/schedule/slots/[slotId]', patchHandler, { getUserId: resolveReportingUserId });
