import type { SupabaseClient } from '@supabase/supabase-js';

export const LIVE_UPLOAD_SLOT_STATUSES = ['pending', 'generating', 'ready', 'publishing', 'awaiting_approval'] as const;

async function collectLiveUploads(
  live: Set<string>,
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
  refColumn: 'media_ref' | 'thumbnail_upload_id',
): Promise<void> {
  const { data, error } = await query;
  if (error !== null) throw new Error(`Failed to list scheduled upload slots: ${error.message}`);
  for (const row of Array.isArray(data) ? data : []) {
    const record: Record<string, unknown> = typeof row === 'object' && row !== null ? { ...row } : {};
    const ref = record[refColumn];
    if (typeof ref === 'string') live.add(ref);
  }
}

export async function listLiveUploadIds(
  supabase: SupabaseClient,
  uploadIds: readonly string[],
): Promise<Set<string>> {
  const live = new Set<string>();
  if (uploadIds.length === 0) return live;
  await collectLiveUploads(
    live,
    supabase
      .from('scheduled_posts')
      .select('media_ref')
      .eq('media_kind', 'upload')
      .in('media_ref', [...uploadIds])
      .in('status', [...LIVE_UPLOAD_SLOT_STATUSES]),
    'media_ref',
  );
  await collectLiveUploads(
    live,
    supabase
      .from('scheduled_posts')
      .select('thumbnail_upload_id')
      .in('thumbnail_upload_id', [...uploadIds])
      .in('status', [...LIVE_UPLOAD_SLOT_STATUSES]),
    'thumbnail_upload_id',
  );
  return live;
}
