import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { createSupabaseVideoUploadStore, type VideoUploadRow } from '@/lib/videos/signed-upload';
import { uploadHoldUntil } from '@/lib/videos/upload-expiry';
import { UPLOAD_SLOT_REFERENCE_INDEX, uploadAlreadyScheduledError } from '@/lib/videos/upload-slot-reference';
import { violatedConstraint } from './constraint-violations';
import { EXPERIMENT_ASSIGNMENT_POST_KEY } from '@/lib/experiments/ab-claim';
import type { PublishExistingContext } from './context';
import { removeMedia } from '@/lib/storage/media-store';
import { ExistingMediaError, storeScheduledImage } from './media-resolve';
import { extendThumbnailExpiry } from './thumbnail-media';
import type { ScheduledMediaKind } from './schema';
import { buildSlotRows } from './slot-rows';
import type { DistributedSlot } from '@/lib/schedule/slot-distribution';

export interface StagedSlotMedia {
  kind: ScheduledMediaKind | null;
  ref: string | null;
  refs: string[];
  contentType: string | null;
  storedImagePath: string | null;
}

function slotMediaColumns(media: StagedSlotMedia): { media_kind: ScheduledMediaKind | null; media_ref: string | null; media_refs: string[]; media_content_type: string | null } {
  return { media_kind: media.kind, media_ref: media.ref, media_refs: media.refs, media_content_type: media.contentType };
}

export function readySlotRows(ctx: PublishExistingContext, scheduleId: string, slots: DistributedSlot[], media: StagedSlotMedia) {
  const { input, userId } = ctx;
  return buildSlotRows({
    slots,
    title: input.title,
    description: input.description,
    scheduleId,
    userId,
    promptVersionId: input.promptVersionId,
    promptRef: input.promptRef,
    firstComment: input.firstComment,
    youtubeTags: input.tags,
    youtubePrivacy: input.privacyStatus,
    thumbnailUploadId: input.thumbnailUploadId,
    scriptId: input.scriptId,
    experimentAssignmentId: input.experimentAssignmentId,
    scheduleMode: input.publishing.schedule?.scheduleMode ?? 'site',
  }).map((row) => ({ ...row, status: 'ready', ...slotMediaColumns(media) }));
}

function contextUploadRows(ctx: PublishExistingContext): VideoUploadRow[] {
  if (ctx.uploadRows.length > 0) return ctx.uploadRows;
  return ctx.uploadRow === null ? [] : [ctx.uploadRow];
}

async function extendUploadHolds(ctx: PublishExistingContext): Promise<NextResponse | null> {
  const store = createSupabaseVideoUploadStore();
  for (const [index, row] of contextUploadRows(ctx).entries()) {
    const extended = await store.updateUpload(row.id, 'ready', {
      expires_at: uploadHoldUntil(new Date()),
    });
    if (!extended) {
      return apiErrorResponse(409, formatErrorMessage(ERROR_CODES.VIDEO_UPLOAD_CONSUMED), {
        route: ctx.route,
        code: ERROR_CODES.VIDEO_UPLOAD_CONSUMED,
        field: index === 0 ? 'media.uploadId' : 'media.uploadIds',
      });
    }
  }
  return null;
}

export async function stageSlotMedia(ctx: PublishExistingContext): Promise<{ media: StagedSlotMedia } | { error: NextResponse }> {
  const route = ctx.route;
  try {
    if (ctx.uploadRow !== null) {
      const holdFailure = await extendUploadHolds(ctx);
      if (holdFailure !== null) return { error: holdFailure };
      if (ctx.thumbnailRow !== null && !(await extendThumbnailExpiry(ctx.thumbnailRow.id))) {
        return {
          error: apiErrorResponse(409, formatErrorMessage(ERROR_CODES.VIDEO_UPLOAD_CONSUMED), {
            route,
            code: ERROR_CODES.VIDEO_UPLOAD_CONSUMED,
            field: 'thumbnailUploadId',
          }),
        };
      }
      const contentType = ctx.uploadRow.detected_content_type ?? ctx.uploadRow.declared_content_type ?? 'video/mp4';
      const refs = contextUploadRows(ctx).map((row) => row.id);
      return { media: { kind: 'upload', ref: ctx.uploadRow.id, refs, contentType, storedImagePath: null } };
    }
    if (ctx.image !== null) {
      const storedImagePath = await storeScheduledImage(ctx.userId, ctx.image.buffer, ctx.image.contentType);
      return { media: { kind: 'image', ref: storedImagePath, refs: [storedImagePath], contentType: ctx.image.contentType, storedImagePath } };
    }
    if (ctx.input.media.kind === 'text') {
      return { media: { kind: 'text', ref: null, refs: [], contentType: null, storedImagePath: null } };
    }
    return { media: { kind: null, ref: null, refs: [], contentType: null, storedImagePath: null } };
  } catch (error) {
    if (error instanceof ExistingMediaError) {
      return { error: apiErrorResponse(error.status, error.message, { route, code: error.code }) };
    }
    throw error;
  }
}

export async function discardStagedImage(supabase: SupabaseClient, media: StagedSlotMedia, scheduleId: string, userId: string): Promise<void> {
  if (media.storedImagePath === null) return;
  const { error } = await removeMedia('uploads', [media.storedImagePath], supabase);
  if (error !== null) logger.error('[publish-existing] stored image cleanup failed', new Error(error.message), { schedule_id: scheduleId, user_id: userId });
}

export async function rollbackSlotInsert(
  ctx: PublishExistingContext,
  slotsError: Parameters<typeof violatedConstraint>[0],
  media: StagedSlotMedia,
  scheduleId: string,
): Promise<NextResponse> {
  const { supabase, userId, route } = ctx;
  const violated = violatedConstraint(slotsError);
  const uploadTaken = violated === UPLOAD_SLOT_REFERENCE_INDEX;
  const assignmentTaken = violated === EXPERIMENT_ASSIGNMENT_POST_KEY;
  if (!uploadTaken && !assignmentTaken) logger.error('[publish-existing] slot insert failed', slotsError, { schedule_id: scheduleId, user_id: userId });
  await supabase.from('schedules').delete().eq('id', scheduleId).eq('user_id', userId);
  await discardStagedImage(supabase, media, scheduleId, userId);
  if (uploadTaken) {
    const taken = uploadAlreadyScheduledError();
    return apiErrorResponse(taken.status, taken.message, {
      route,
      code: taken.code,
      field: contextUploadRows(ctx).length > 1 ? 'media.uploadIds' : 'media.uploadId',
    });
  }
  if (assignmentTaken) {
    return apiErrorResponse(409, formatErrorMessage(ERROR_CODES.EXPERIMENT_ASSIGNMENT_USED), {
      route,
      code: ERROR_CODES.EXPERIMENT_ASSIGNMENT_USED,
      field: 'experimentAssignmentId',
    });
  }
  return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
    route,
    code: ERROR_CODES.INTERNAL_ERROR,
  });
}
