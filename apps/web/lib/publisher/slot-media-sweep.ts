import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { removeMedia } from '@/lib/storage/media-store';
import { imageCleanup } from '@/lib/publisher/existing-media';

const SLOT_MEDIA_SWEEP_LIMIT = 50;

interface ExpiredImageRow {
  id: string;
  user_id: string | null;
  media_kind: string | null;
  media_ref: string | null;
}

async function removeWithRetry(supabase: SupabaseClient, path: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await removeMedia('uploads', [path], supabase);
    if (error === null) return true;
  }
  return false;
}

export async function sweepExpiredSlotImages(
  supabase: SupabaseClient,
  now: Date,
  limit: number = SLOT_MEDIA_SWEEP_LIMIT,
): Promise<number> {
  const nowIso = now.toISOString();
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select('id, user_id, media_kind, media_ref')
    .eq('media_kind', 'image')
    .in('status', ['failed', 'published'])
    .lte('media_expires_at', nowIso)
    .order('media_expires_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(limit);
  if (error) throw new Error(`expired slot images could not be listed: ${error.message}`);

  let removed = 0;
  for (const row of (data ?? []) as ExpiredImageRow[]) {
    const cleanup = imageCleanup({ mediaKind: row.media_kind, mediaRef: row.media_ref, userId: row.user_id });
    if (cleanup !== null && !(await removeWithRetry(supabase, cleanup.path))) {
      logger.error('[scheduler/slot-media-sweep] expired slot image could not be removed', null, { slotId: row.id });
      continue;
    }
    const { error: clearError } = await supabase
      .from('scheduled_posts')
      .update({ media_expires_at: null })
      .eq('id', row.id)
      .lte('media_expires_at', nowIso);
    if (clearError) {
      logger.error('[scheduler/slot-media-sweep] expired slot image could not be marked removed', clearError, { slotId: row.id });
      continue;
    }
    removed += 1;
  }
  return removed;
}
