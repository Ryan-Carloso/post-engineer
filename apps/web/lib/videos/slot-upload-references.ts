import type { SupabaseClient } from '@supabase/supabase-js';
import { isUuid } from '@/lib/schedule-slot-id';

export async function isUploadReferencedByPost(supabase: SupabaseClient, uploadId: string): Promise<boolean> {
  if (!isUuid(uploadId)) return true;
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select('id')
    .or(`media_ref.eq.${uploadId},thumbnail_upload_id.eq.${uploadId},media_refs.cs.{${uploadId}}`)
    .limit(1);
  if (error !== null) throw new Error(`Failed to read the posts of the upload: ${error.message}`);
  return data.length > 0;
}

export interface SlotUploadMedia {
  media_kind: string | null;
  media_ref: string | null;
  media_refs?: string[] | null;
}

export async function hasMissingUploadMedia(
  supabase: SupabaseClient,
  userId: string,
  slot: SlotUploadMedia,
): Promise<boolean> {
  if (slot.media_kind !== 'upload') return false;
  const listed = Array.isArray(slot.media_refs) ? slot.media_refs.filter((ref) => isUuid(ref)) : [];
  let refs = [...new Set(listed)];
  if (refs.length === 0 && slot.media_ref !== null && isUuid(slot.media_ref)) refs = [slot.media_ref];
  if (refs.length === 0) return false;
  const { data, error } = await supabase.from('video_uploads').select('id').in('id', refs).eq('user_id', userId);
  if (error !== null) throw new Error(`Failed to read the uploads of the post: ${error.message}`);
  const found = new Set((data ?? []).map((row) => (row as { id: string }).id));
  return refs.some((ref) => !found.has(ref));
}
