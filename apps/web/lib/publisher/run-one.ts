import { removeScheduledForLapsedAccess } from '@/lib/publisher/native-events';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { publishClaimed, type PublishClaimedDeps } from '@/lib/publisher/run-due';
import type { ExpiredSlot, PublisherStore } from '@/lib/publisher/store-types';
import type { PublishSlot } from '@/lib/publisher/types';

export type SlotClaim =
  | { outcome: 'claimed'; slot: PublishSlot }
  | { outcome: 'access_lapsed'; slot: PublishSlot }
  | { outcome: 'locked' | 'missing' | 'not_claimable' | 'stale' | 'not_due' | 'monthly_limit_reached' };

export interface SlotClaimStore {
  claimSlotById(slotId: string, version: number, now: Date, leaseSeconds: number): Promise<SlotClaim>;
  expireInactiveSlot(slotId: string, now: Date): Promise<ExpiredSlot | null>;
}

export interface RunOneDeps extends PublishClaimedDeps {
  claims: SlotClaimStore;
  store: PublisherStore;
  clock: () => Date;
  leaseSeconds: number;
  native: NativePublisherDeps;
  syncDispatch: (slotId: string) => Promise<unknown>;
}

export type FiredSlotAnswer =
  | { status: 202; outcome: 'claimed'; work: () => Promise<void> }
  | { status: 200; outcome: Exclude<SlotClaim['outcome'], 'claimed' | 'locked'> }
  | { status: 503; outcome: 'locked' };

async function clearLapsedSchedules(deps: RunOneDeps, slot: PublishSlot): Promise<void> {
  await removeScheduledForLapsedAccess({
    slot,
    deps: deps.native,
    now: deps.clock(),
    persist: (fields) => deps.store.updateSlot(slot.id, fields),
  });
}

export async function answerFiredSlot(deps: RunOneDeps, slotId: string, version: number): Promise<FiredSlotAnswer> {
  const claim = await deps.claims.claimSlotById(slotId, version, deps.clock(), deps.leaseSeconds);
  switch (claim.outcome) {
    case 'claimed': {
      await deps.syncDispatch(slotId);
      const slot = claim.slot;
      return {
        status: 202,
        outcome: 'claimed',
        work: async () => {
          try {
            await publishClaimed(deps, slot);
          } finally {
            await deps.syncDispatch(slotId);
          }
        },
      };
    }
    case 'locked':
      return { status: 503, outcome: 'locked' };
    case 'stale':
    case 'monthly_limit_reached':
    case 'not_due':
      await deps.syncDispatch(slotId);
      return { status: 200, outcome: claim.outcome };
    case 'access_lapsed':
      await clearLapsedSchedules(deps, claim.slot);
      await deps.syncDispatch(slotId);
      return { status: 200, outcome: claim.outcome };
    case 'missing':
    case 'not_claimable':
      return { status: 200, outcome: claim.outcome };
  }
}
