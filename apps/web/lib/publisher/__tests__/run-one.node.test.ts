import { describe, expect, it, vi } from 'vitest';
import { answerFiredSlot, type RunOneDeps, type SlotClaim } from '@/lib/publisher/run-one';
import type { PublisherStore } from '@/lib/publisher/store-types';
import type { PublishSlot } from '@/lib/publisher/types';

const SLOT_ID = '00000000-0000-4000-8000-000000000001';
const slot = { id: SLOT_ID, outcomes: [] } as unknown as PublishSlot;

function harness(claim: SlotClaim, publishResult: boolean | Error = true) {
  const order: string[] = [];
  const syncDispatch = vi.fn(async () => {
    order.push('sync');
  });
  const publishSlot = vi.fn(async () => {
    order.push('publish');
    if (publishResult instanceof Error) throw publishResult;
    return publishResult;
  });
  const expireInactiveSlot = vi.fn(async () => null);
  const deps: RunOneDeps = {
    claims: { claimSlotById: vi.fn(async () => claim), expireInactiveSlot },
    store: {} as PublisherStore,
    publishSlot,
    failSlot: vi.fn(async () => undefined),
    clock: () => new Date('2030-01-01T00:00:00Z'),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    leaseSeconds: 360,
    syncDispatch,
  };
  return { deps, order, syncDispatch, publishSlot, expireInactiveSlot };
}

describe('answerFiredSlot', () => {
  it('answers 202 after setting the watchdog, and publishes then re-syncs in the deferred work', async () => {
    const h = harness({ outcome: 'claimed', slot });
    const answer = await answerFiredSlot(h.deps, SLOT_ID, 3);
    expect(answer.status).toBe(202);
    expect(h.order).toEqual(['sync']);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(h.order).toEqual(['sync', 'publish', 'sync']);
  });

  it('re-syncs even when publishing throws unexpectedly', async () => {
    const h = harness({ outcome: 'claimed', slot }, new Error('boom'));
    const answer = await answerFiredSlot(h.deps, SLOT_ID, 3);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(h.order).toEqual(['sync', 'publish', 'sync']);
  });

  it('answers 503 for a locked row so the Worker tries again', async () => {
    const h = harness({ outcome: 'locked' });
    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 503, outcome: 'locked' });
    expect(h.syncDispatch).not.toHaveBeenCalled();
  });

  it.each(['stale', 'not_due'] as const)('re-syncs a %s fire and answers 200', async (outcome) => {
    const h = harness({ outcome });
    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 200, outcome });
    expect(h.syncDispatch).toHaveBeenCalledTimes(1);
    expect(h.publishSlot).not.toHaveBeenCalled();
  });

  it.each(['missing', 'not_claimable'] as const)('ignores a %s slot with 200', async (outcome) => {
    const h = harness({ outcome });
    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 200, outcome });
    expect(h.syncDispatch).not.toHaveBeenCalled();
  });

  it('expires the slot of an owner whose access lapsed', async () => {
    const h = harness({ outcome: 'access_lapsed' });
    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 200, outcome: 'access_lapsed' });
    expect(h.expireInactiveSlot).toHaveBeenCalledWith(SLOT_ID, new Date('2030-01-01T00:00:00Z'));
    expect(h.syncDispatch).toHaveBeenCalledTimes(1);
  });
});
