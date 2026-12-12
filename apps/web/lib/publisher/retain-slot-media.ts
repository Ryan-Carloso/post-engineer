import type { SupabaseClient } from '@supabase/supabase-js';
import { syncSlotMediaExpiry } from '@/lib/dispatch/media-expiry';
import { FAILED_MEDIA_RETENTION_MS } from '@/lib/publisher/media-retention';

function failedMediaExpiresAt(now: Date): string {
  return new Date(now.getTime() + FAILED_MEDIA_RETENTION_MS).toISOString();
}

export async function retainSlotMedia(client: SupabaseClient, slotId: string, now: Date): Promise<void> {
  const { error } = await client.rpc('retain_slot_media', {
    p_slot_id: slotId,
    p_expires_at: failedMediaExpiresAt(now),
  });
  if (error) throw new Error(`retain_slot_media failed: ${error.message}`);
  await syncSlotMediaExpiry(slotId);
}
