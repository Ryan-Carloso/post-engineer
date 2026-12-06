import type { SupabaseClient } from '@supabase/supabase-js';
import { assertThumbnailNotScheduled } from '@/lib/videos/upload-slot-reference';
import {
  createSupabaseVideoUploadStore,
  type VideoUploadRow,
} from '@/lib/videos/signed-upload';
import { logger } from '@/lib/logger';
import { SCHEDULED_UPLOAD_EXPIRY_MS } from '@/lib/videos/upload-expiry';
import { THUMBNAIL_INVALID_CODE, readThumbnailUpload, thumbnailRowIssue } from '@/lib/videos/thumbnail-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { ExistingMediaError, loadReadyVideoUpload } from './media-resolve';

export interface VerifiedThumbnail {
  row: VideoUploadRow;
  media: YoutubeThumbnail | null;
}

export async function verifyThumbnailUpload(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
  readBytes: boolean,
  now: Date,
): Promise<VerifiedThumbnail> {
  let row: VideoUploadRow;
  try {
    row = await loadReadyVideoUpload(createSupabaseVideoUploadStore(), userId, uploadId, now);
  } catch (error) {
    if (error instanceof ExistingMediaError) {
      throw new ExistingMediaError(`thumbnailUploadId: ${error.message}`, error.status, error.code);
    }
    throw error;
  }
  await assertThumbnailNotScheduled(supabase, userId, uploadId);
  const issue = thumbnailRowIssue(row);
  if (issue !== null) throw new ExistingMediaError(`thumbnailUploadId: ${issue}`, 400, THUMBNAIL_INVALID_CODE);
  if (!readBytes) return { row, media: null };
  return { row, media: await readThumbnailUpload(createVideoUploadStorage(), row) };
}

export async function discardThumbnailUpload(row: Pick<VideoUploadRow, 'id' | 'storage_path'>, userId: string): Promise<void> {
  try {
    const { error } = await createVideoUploadStorage().remove([row.storage_path]);
    if (error !== null) {
      logger.error('[publish-existing] thumbnail cleanup failed', new Error(error.message), { uploadId: row.id, userId });
      return;
    }
    await createSupabaseVideoUploadStore().updateUpload(row.id, 'ready', { status: 'consumed', consumed_at: new Date().toISOString() });
  } catch (error) {
    logger.error('[publish-existing] thumbnail cleanup failed', error, { uploadId: row.id, userId });
  }
}

export async function extendThumbnailExpiry(uploadId: string, slotAtISO: string): Promise<boolean> {
  return createSupabaseVideoUploadStore().updateUpload(uploadId, 'ready', {
    expires_at: new Date(Date.parse(slotAtISO) + SCHEDULED_UPLOAD_EXPIRY_MS).toISOString(),
  });
}
