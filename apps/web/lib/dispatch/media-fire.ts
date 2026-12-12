import 'server-only';

import { fireTime } from '@/lib/dispatch/alarm-sync';
import { syncSlotMediaExpiry, syncUploadExpiry } from '@/lib/dispatch/media-expiry';
import type { ParsedWakeupKey } from '@/lib/dispatch/keys';
import { expireSlotImage } from '@/lib/publisher/slot-media-sweep';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { createSupabaseVideoUploadStore, expireVideoUpload } from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';

export type MediaFireOutcome = 'removed' | 'kept' | 'not_expired' | 'failed';

export async function answerMediaFire(
  target: Pick<ParsedWakeupKey, 'mediaKind' | 'id'>,
  firedAt: Date,
  now: Date = new Date(),
): Promise<MediaFireOutcome> {
  const at = fireTime(firedAt, now);
  if (target.mediaKind === 'slot_image') {
    const result = await expireSlotImage(createSupabaseServiceClient(), target.id, at);
    if (result === 'not_expired') await syncSlotMediaExpiry(target.id, firedAt);
    return result;
  }
  const result = await expireVideoUpload(createSupabaseVideoUploadStore(), createVideoUploadStorage(), target.id, at);
  if (result === 'not_expired') await syncUploadExpiry(target.id, firedAt);
  return result;
}
