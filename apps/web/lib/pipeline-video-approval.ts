import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { readyThumbnailUpload } from '@/lib/pipeline-thumbnail';
import type { PipelineFailure, PipelineResult } from '@/lib/pipeline-posts';

function fail<T>(failure: PipelineFailure): PipelineResult<T> {
  return { ok: false, failure };
}

export async function videoApprovalPatch(
  supabase: SupabaseClient,
  userId: string,
  uploadId: unknown,
  thumbnailUploadId: unknown,
): Promise<PipelineResult<Record<string, unknown>>> {
  if (typeof uploadId !== 'string' || uploadId.trim() === '') {
    return fail({ status: 400, error: 'uploadId is required.' });
  }
  const media = await readyUpload(supabase, userId, uploadId.trim());
  if (!media.ok) return media;
  const thumbnail = await readyThumbnailUpload(supabase, userId, thumbnailUploadId);
  if (!thumbnail.ok) return fail(thumbnail.failure);
  return {
    ok: true,
    value: {
      media_kind: 'upload',
      media_ref: media.value.id,
      media_content_type: media.value.contentType,
      thumbnail_upload_id: thumbnail.uploadId,
    },
  };
}

async function readyUpload(
  supabase: SupabaseClient,
  userId: string,
  uploadId: string,
): Promise<PipelineResult<{ id: string; contentType: string | null }>> {
  const { data, error } = await supabase
    .from('video_uploads')
    .select('id, status, detected_content_type, declared_content_type')
    .eq('id', uploadId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[pipeline] upload lookup failed', error);
    return fail({ status: 500, error: 'Failed to update the pipeline post.' });
  }
  if (!data || data.status !== 'ready') return fail({ status: 404, error: 'Upload not found.' });
  let contentType: string | null = null;
  if (typeof data.detected_content_type === 'string') contentType = data.detected_content_type;
  else if (typeof data.declared_content_type === 'string') contentType = data.declared_content_type;
  return { ok: true, value: { id: data.id as string, contentType } };
}
