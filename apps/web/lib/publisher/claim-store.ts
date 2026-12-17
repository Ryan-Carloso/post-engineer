import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { PublisherStoreError } from '@/lib/publisher/store';
import type { SlotClaim, SlotClaimStore } from '@/lib/publisher/run-one';
import { isRecord, optionalString, parseClaimedSlot } from '@/lib/publisher/types';

const NON_CLAIMED = new Set(['locked', 'missing', 'not_claimable', 'stale', 'not_due', 'monthly_limit_reached']);

function parseSlotClaim(raw: unknown): SlotClaim {
  if (!isRecord(raw) || typeof raw.outcome !== 'string') {
    throw new PublisherStoreError('claim_publish_slot', 'returned no outcome');
  }
  if (raw.outcome === 'claimed') return { outcome: 'claimed', slot: parseClaimedSlot(raw.slot) };
  if (raw.outcome === 'access_lapsed') return { outcome: 'access_lapsed', slot: parseClaimedSlot(raw.slot) };
  if (NON_CLAIMED.has(raw.outcome)) return { outcome: raw.outcome as Exclude<SlotClaim['outcome'], 'claimed' | 'access_lapsed'> };
  throw new PublisherStoreError('claim_publish_slot', `returned an unknown outcome ${raw.outcome}`);
}

export function createSlotClaimStore(supabase: SupabaseClient): SlotClaimStore {
  return {
    async claimSlotById(slotId, version, now, leaseSeconds) {
      const { data, error } = await supabase.rpc('claim_publish_slot', {
        p_slot_id: slotId,
        p_version: version,
        p_now: now.toISOString(),
        p_lease: `${leaseSeconds} seconds`,
      });
      if (error) throw new PublisherStoreError('claim_publish_slot', error.message);
      return parseSlotClaim(data);
    },
    async expireInactiveSlot(slotId, now) {
      const { data, error } = await supabase.rpc('expire_inactive_slot', {
        p_slot_id: slotId,
        p_now: now.toISOString(),
      });
      if (error) throw new PublisherStoreError('expire_inactive_slot', error.message);
      if (!isRecord(data) || typeof data.id !== 'string') return null;
      return {
        id: data.id,
        userId: optionalString(data.user_id),
        mediaKind: optionalString(data.media_kind),
        mediaRef: optionalString(data.media_ref),
      };
    },
  };
}
