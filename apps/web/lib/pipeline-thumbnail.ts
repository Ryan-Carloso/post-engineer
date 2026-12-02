import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/pipeline-permissions';
import { signUploadPreviewUrl } from '@/lib/post-detail-media';
import { assertThumbnailNotScheduled } from '@/lib/videos/upload-slot-reference';
import { VideoUploadError } from '@/lib/videos/signed-upload';
import { thumbnailRowIssue } from '@/lib/videos/thumbnail-upload';

type ThumbnailFailure = { status: 400 | 404 | 409 | 500; error: string };

export type ThumbnailMove = { ok: true; uploadId: string | null } | { ok: false; failure: ThumbnailFailure };

export async function readyThumbnailUpload(supabase: SupabaseClient, userId: string, raw: unknown): Promise<ThumbnailMove> {
  if (raw === undefined || raw === null) return { ok: true, uploadId: null };
  const uploadId = typeof raw === 'string' ? raw.trim() : '';
  if (!isUuid(uploadId)) return { ok: false, failure: { status: 400, error: 'thumbnailUploadId must be an upload id.' } };
  const { data, error } = await supabase
    .from('video_uploads')
    .select('id, status, detected_content_type, declared_content_type, size_bytes')
    .eq('id', uploadId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[pipeline] thumbnail upload lookup failed', error);
    return { ok: false, failure: { status: 500, error: 'Failed to update the pipeline post.' } };
  }
  if (!data || data.status !== 'ready') return { ok: false, failure: { status: 404, error: 'Thumbnail upload not found.' } };
  const issue = thumbnailRowIssue({
    declared_content_type: typeof data.declared_content_type === 'string' ? data.declared_content_type : null,
    detected_content_type: typeof data.detected_content_type === 'string' ? data.detected_content_type : null,
    size_bytes: typeof data.size_bytes === 'number' ? data.size_bytes : null,
  });
  if (issue !== null) return { ok: false, failure: { status: 400, error: issue } };
  try {
    await assertThumbnailNotScheduled(supabase, userId, uploadId);
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return { ok: false, failure: { status: 409, error: 'That thumbnail upload is already attached to another post.' } };
    }
    logger.error('[pipeline] thumbnail slot lookup failed', error);
    return { ok: false, failure: { status: 500, error: 'Failed to update the pipeline post.' } };
  }
  return { ok: true, uploadId };
}

export async function thumbnailPreviewUrl(
  supabase: SupabaseClient,
  userId: string,
  row: { id: string; status: string; thumbnail_upload_id: string | null },
  previewStatuses: ReadonlySet<string>,
): Promise<string | null> {
  if (row.thumbnail_upload_id === null || !previewStatuses.has(row.status)) return null;
  return signUploadPreviewUrl(supabase, row.id, userId, row.thumbnail_upload_id);
}
