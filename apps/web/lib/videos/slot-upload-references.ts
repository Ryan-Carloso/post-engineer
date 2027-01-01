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
