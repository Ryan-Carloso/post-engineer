import 'server-only';

import { getNativeAdapter } from '@/lib/native/adapter';
import { logger } from '@/lib/logger';
import { createSlotClaimStore } from '@/lib/publisher/claim-store';
import { cleanupExistingMedia, expiredSlotCleanup } from '@/lib/publisher/existing-media';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import type { PublisherStore } from '@/lib/publisher/store-types';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

async function readAccessUntil(userId: string): Promise<Date | null> {
  const { data, error } = await createSupabaseServiceClient()
    .from('user_profiles')
    .select('access_until')
    .eq('id', userId)
    .maybeSingle();
  if (error !== null) throw new Error(`access_until read failed: ${error.message}`);
  if (data === null || typeof data.access_until !== 'string') return null;
  const at = new Date(data.access_until);
  return Number.isNaN(at.getTime()) ? null : at;
}

export function createNativePublisherDeps(clock: () => Date, store: PublisherStore): NativePublisherDeps {
  return {
    adapter: (network) => getNativeAdapter(network),
    accessUntil: readAccessUntil,
    async expireSlot(slotId) {
      const claims = createSlotClaimStore(createSupabaseServiceClient());
      const expired = await claims.expireInactiveSlot(slotId, clock());
      if (expired === null) return;
      try {
        await cleanupExistingMedia(store, expired.id, await expiredSlotCleanup(store, expired));
      } catch (error) {
        logger.error('[publisher] expired slot media cleanup failed', error, { slotId: expired.id });
      }
    },
  };
}
