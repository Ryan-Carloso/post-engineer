import { cleanupExistingMedia, expiredSlotCleanup } from '@/lib/publisher/existing-media';
import { publishClaimed, type PublishClaimedDeps } from '@/lib/publisher/run-due';
import type { ExpiredSlot, PublisherStore } from '@/lib/publisher/store-types';
import type { PublishSlot } from '@/lib/publisher/types';

export type SlotClaim =
  | { outcome: 'claimed'; slot: PublishSlot }
  | { outcome: 'locked' | 'missing' | 'not_claimable' | 'stale' | 'not_due' | 'access_lapsed' };

export interface SlotClaimStore {
  claimSlotById(slotId: string, version: number, now: Date, leaseSeconds: number): Promise<SlotClaim>;
  expireInactiveSlot(slotId: string, now: Date): Promise<ExpiredSlot | null>;
}

export interface RunOneDeps extends PublishClaimedDeps {
  claims: SlotClaimStore;
  store: PublisherStore;
  clock: () => Date;
  leaseSeconds: number;
  syncDispatch: (slotId: string) => Promise<unknown>;
}

export type FiredSlotAnswer =
  | { status: 202; outcome: 'claimed'; work: () => Promise<void> }
  | { status: 200; outcome: Exclude<SlotClaim['outcome'], 'claimed' | 'locked'> }
  | { status: 503; outcome: 'locked' };

async function expireLapsedSlot(deps: RunOneDeps, slotId: string): Promise<void> {
  const expired = await deps.claims.expireInactiveSlot(slotId, deps.clock());
  if (expired === null) return;
  try {
    await cleanupExistingMedia(deps.store, expired.id, await expiredSlotCleanup(deps.store, expired));
  } catch (error) {
    deps.logger.error('[publisher] expired slot media cleanup failed', error, { slotId });
  }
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
    case 'not_due':
      await deps.syncDispatch(slotId);
      return { status: 200, outcome: claim.outcome };
    case 'access_lapsed':
      await expireLapsedSlot(deps, slotId);
      await deps.syncDispatch(slotId);
      return { status: 200, outcome: claim.outcome };
    case 'missing':
    case 'not_claimable':
      return { status: 200, outcome: claim.outcome };
  }
}
