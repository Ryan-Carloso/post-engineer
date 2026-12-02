import type { SupabaseClient } from '@supabase/supabase-js';

export const LIVE_UPLOAD_SLOT_STATUSES = ['pending', 'generating', 'ready', 'publishing', 'awaiting_approval'] as const;

function noteLatest(latest: Map<string, string>, ref: unknown, slotAt: unknown): void {
  if (typeof ref !== 'string' || typeof slotAt !== 'string' || Number.isNaN(Date.parse(slotAt))) return;
  const current = latest.get(ref);
  if (current === undefined || Date.parse(slotAt) > Date.parse(current)) latest.set(ref, slotAt);
}

async function collectLiveSlotTimes(
  latest: Map<string, string>,
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
  refColumn: 'media_ref' | 'thumbnail_upload_id',
): Promise<void> {
  const { data, error } = await query;
  if (error !== null) throw new Error(`Failed to list scheduled upload slots: ${error.message}`);
  for (const row of Array.isArray(data) ? data : []) {
    const record: Record<string, unknown> = typeof row === 'object' && row !== null ? { ...row } : {};
    noteLatest(latest, record[refColumn], record.slot_at);
  }
}

export async function listLiveUploadSlotTimes(
  supabase: SupabaseClient,
  uploadIds: readonly string[],
): Promise<Map<string, string>> {
  const latest = new Map<string, string>();
  if (uploadIds.length === 0) return latest;
  await collectLiveSlotTimes(
    latest,
    supabase
      .from('scheduled_posts')
      .select('media_ref, slot_at')
      .eq('media_kind', 'upload')
      .in('media_ref', [...uploadIds])
      .in('status', [...LIVE_UPLOAD_SLOT_STATUSES]),
    'media_ref',
  );
  await collectLiveSlotTimes(
    latest,
    supabase
      .from('scheduled_posts')
      .select('thumbnail_upload_id, slot_at')
      .in('thumbnail_upload_id', [...uploadIds])
      .in('status', [...LIVE_UPLOAD_SLOT_STATUSES]),
    'thumbnail_upload_id',
  );
  return latest;
}
