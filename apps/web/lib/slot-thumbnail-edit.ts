import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { isUuid } from '@/lib/schedule-slot-id';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { uploadHoldUntil } from '@/lib/videos/upload-expiry';
import { VideoUploadError, createSupabaseVideoUploadStore, type VideoUploadRow } from '@/lib/videos/signed-upload';
import { THUMBNAIL_INVALID_CODE, readThumbnailUpload, thumbnailRowIssue } from '@/lib/videos/thumbnail-upload';
import { assertThumbnailNotScheduled } from '@/lib/videos/upload-slot-reference';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';

export type SlotThumbnail =
  | { ok: true; row: VideoUploadRow; thumbnail: YoutubeThumbnail }
  | { ok: false; status: number; error: string; code: string };

const VIDEO_UPLOAD_NOT_FOUND = 'VIDEO_UPLOAD_NOT_FOUND';
const VIDEO_UPLOAD_NOT_READY = 'VIDEO_UPLOAD_NOT_READY';
const VIDEO_UPLOAD_CONSUMED = 'VIDEO_UPLOAD_CONSUMED';

function refusal(status: number, error: string, code: string): SlotThumbnail {
  return { ok: false, status, error, code };
}

async function guardAttached(supabase: SupabaseClient, userId: string, uploadId: string): Promise<SlotThumbnail | null> {
  try {
    await assertThumbnailNotScheduled(supabase, userId, uploadId);
    return null;
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return refusal(error.status, error.message, error.code);
    }
    throw error;
  }
}

export async function readSlotThumbnail(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
): Promise<SlotThumbnail> {
  if (!isUuid(uploadId)) return refusal(400, 'thumbnailUploadId must be an upload id.', 'VALIDATION_FAILED');
  const row = await createSupabaseVideoUploadStore().getUpload(uploadId);
  if (row === null || row.user_id !== userId) {
    return refusal(404, 'Thumbnail upload not found.', VIDEO_UPLOAD_NOT_FOUND);
  }
  if (row.status === 'pending') {
    return refusal(409, 'That thumbnail upload is not ready yet.', VIDEO_UPLOAD_NOT_READY);
  }
  if (row.status === 'consumed') {
    return refusal(409, 'That thumbnail upload was already used.', VIDEO_UPLOAD_CONSUMED);
  }
  const issue = thumbnailRowIssue(row);
  if (issue !== null) return refusal(400, issue, THUMBNAIL_INVALID_CODE);
  const attached = await guardAttached(supabase, userId, uploadId);
  if (attached !== null) return attached;
  try {
    return { ok: true, row, thumbnail: await readThumbnailUpload(createVideoUploadStorage(), row) };
  } catch (error) {
    if (error instanceof VideoUploadError) return refusal(error.status, error.message, error.code);
    throw error;
  }
}

export function keepSlotThumbnail(uploadId: string, now: Date): Promise<boolean> {
  return createSupabaseVideoUploadStore().updateUpload(uploadId, 'ready', {
    expires_at: uploadHoldUntil(now),
  });
}
