import type { SupabaseClient } from '@supabase/supabase-js';

import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { syncSlotMediaExpiry } from '@/lib/dispatch/media-expiry';
import { logger } from '@/lib/logger';
import { purgeSlotMedia, type SlotMediaRefs } from '@/lib/publisher/slot-media-sweep';
import type { ScheduleCancelSlot } from './cancel-slots';

function refsOf(slot: ScheduleCancelSlot, userId: string): SlotMediaRefs {
  return {
    slotId: slot.id,
    userId,
    mediaKind: slot.mediaKind,
    mediaRef: slot.mediaRef,
    mediaRefs: slot.mediaRefs,
    thumbnailUploadId: slot.thumbnailUploadId,
  };
}

async function requeueUnpurgedMedia(
  serviceClient: SupabaseClient,
  slot: ScheduleCancelSlot,
  userId: string,
): Promise<void> {
  const { error } = await serviceClient
    .from('scheduled_posts')
    .upsert(
      {
        id: slot.id,
        schedule_id: slot.scheduleId,
        user_id: userId,
        slot_at: slot.slotAt,
        status: 'cancelled',
        media_kind: slot.mediaKind,
        media_ref: slot.mediaRef,
        media_refs: slot.mediaRefs,
        thumbnail_upload_id: slot.thumbnailUploadId,
        media_expires_at: new Date().toISOString(),
      },
      { onConflict: 'id' },
    );
  if (error) {
    logger.error('[api/schedule] cancel could not requeue stored media', error, { slotId: slot.id });
    return;
  }
  await syncSlotDispatch(slot.id);
  await syncSlotMediaExpiry(slot.id);
}

export async function removeCancelledMedia(
  serviceClient: SupabaseClient,
  removedSlots: ScheduleCancelSlot[],
  userId: string,
): Promise<void> {
  for (const slot of removedSlots) {
    if (await purgeSlotMedia(serviceClient, refsOf(slot, userId), new Date())) continue;
    logger.error('[api/schedule] cancel could not remove stored media', null, { slotId: slot.id });
    await requeueUnpurgedMedia(serviceClient, slot, userId);
  }
}
