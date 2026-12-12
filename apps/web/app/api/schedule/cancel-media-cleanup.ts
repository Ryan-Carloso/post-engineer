import type { SupabaseClient } from '@supabase/supabase-js';

import { logger } from '@/lib/logger';
import { purgeSlotMedia } from '@/lib/publisher/slot-media-sweep';
import type { ScheduleCancelSlot } from './cancel-slots';

export async function removeCancelledMedia(
  serviceClient: SupabaseClient,
  removedSlots: ScheduleCancelSlot[],
  userId: string,
): Promise<void> {
  for (const slot of removedSlots) {
    const purged = await purgeSlotMedia(serviceClient, {
      slotId: slot.id,
      userId,
      mediaKind: slot.mediaKind,
      mediaRef: slot.mediaRef,
      thumbnailUploadId: slot.thumbnailUploadId,
    });
    if (!purged) {
      logger.error('[api/schedule] cancel could not remove stored media', null, { slotId: slot.id });
    }
  }
}
