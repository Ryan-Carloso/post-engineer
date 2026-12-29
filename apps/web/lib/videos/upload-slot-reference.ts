import type { SupabaseClient } from '@supabase/supabase-js';

import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { VideoUploadError } from '@/lib/videos/signed-upload';

export const UPLOAD_SLOT_REFERENCE_INDEX = 'scheduled_posts_upload_media_ref_key';

export function uploadAlreadyScheduledError(): VideoUploadError {
  return new VideoUploadError(
    formatErrorMessage(ERROR_CODES.VIDEO_UPLOAD_SCHEDULED),
    409,
    ERROR_CODES.VIDEO_UPLOAD_SCHEDULED,
  );
}

export async function assertThumbnailNotScheduled(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select('id')
    .eq('user_id', userId)
    .eq('thumbnail_upload_id', uploadId)
    .neq('status', 'failed')
    .limit(1);
  if (error) {
    throw new Error(`scheduled thumbnail lookup failed: ${error.message}`);
  }
  if (Array.isArray(data) && data.length > 0) {
    const taken = uploadAlreadyScheduledError();
    throw new VideoUploadError(`thumbnailUploadId: ${taken.message}`, taken.status, taken.code);
  }
}

export async function assertUploadNotScheduled(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
): Promise<void> {
  const base = () =>
    supabase
      .from('scheduled_posts')
      .select('id')
      .eq('user_id', userId)
      .eq('media_kind', 'upload')
      .neq('status', 'failed')
      .limit(1);
  const primary = await base().eq('media_ref', uploadId);
  if (primary.error) {
    throw new Error(`scheduled upload lookup failed: ${primary.error.message}`);
  }
  if (Array.isArray(primary.data) && primary.data.length > 0) {
    throw uploadAlreadyScheduledError();
  }
  const inCarousel = await base().contains('media_refs', [uploadId]);
  if (inCarousel.error) {
    throw new Error(`scheduled upload lookup failed: ${inCarousel.error.message}`);
  }
  if (Array.isArray(inCarousel.data) && inCarousel.data.length > 0) {
    throw uploadAlreadyScheduledError();
  }
}
