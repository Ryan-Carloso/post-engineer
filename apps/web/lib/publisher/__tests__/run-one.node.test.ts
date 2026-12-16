import { describe, expect, it, vi } from 'vitest';
import type { NativeAdapter, NativeTarget } from '@/lib/native/adapter';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { blankOutcome } from '@/lib/publisher/outcomes';
import { answerFiredSlot, type RunOneDeps, type SlotClaim, type SlotClaimStore } from '@/lib/publisher/run-one';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import { dispatchAtOf } from './migration-131-dispatch-at';
import { makeSlot, makeStore } from './helpers';

const SLOT_ID = '00000000-0000-4000-8000-000000000001';
const SLOT_AT = '2031-05-06T12:15:00.000Z';
const NOW = new Date('2031-05-06T12:00:00.000Z');

function scheduled(overrides: Partial<AccountOutcome> = {}): AccountOutcome {
  return {
    ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
    status: 'scheduled',
    native: { network: 'youtube', remoteId: 'vid-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'scheduled' },
    nextEventAt: '2031-05-06T12:00:00.000Z',
    ...overrides,
  };
}

function nativeSlot(outcomes: AccountOutcome[], overrides: Partial<PublishSlot> = {}): PublishSlot {
  return makeSlot({ id: SLOT_ID, slotAt: SLOT_AT, outcomes, ...overrides });
}

function slot(): PublishSlot {
  return nativeSlot([scheduled()]);
}

function adapter(remove: NativeAdapter['remove'] = async () => ({ ok: true, value: { removed: true } })): {
  adapter: NativeAdapter;
  removed: NativeTarget[];
} {
  const removed: NativeTarget[] = [];
  return {
    removed,
    adapter: {
      network: 'youtube',
      canDeleteRemote: true,
      remoteUrl: (target) => 'https://www.youtube.com/watch?v=' + target.remoteId,
      update: async () => ({ ok: true, value: { publishAt: new Date(SLOT_AT) } }),
      remove: async (target, signal) => {
        removed.push(target);
        return remove(target, signal);
      },
      read: async () => ({ ok: true, value: { status: 'published', url: null } }),
    },
  };
}

interface HarnessOptions {
  remove?: NativeAdapter['remove'];
  publishResult?: boolean | Error;
  claims?: SlotClaimStore;
}

function harness(claim: SlotClaim, options: HarnessOptions = {}) {
  const order: string[] = [];
  const store = makeStore();
  const syncDispatch = vi.fn(async () => {
    order.push('sync');
  });
  const publishSlot = vi.fn(async () => {
    order.push('publish');
    if (options.publishResult instanceof Error) throw options.publishResult;
    return options.publishResult ?? true;
  });
  const expireSlot = vi.fn(async () => {
    order.push('expire');
  });
  const network = adapter(options.remove);
  const native: NativePublisherDeps = {
    adapter: () => network.adapter,
    accessUntil: async () => null,
    expireSlot,
  };
  const deps: RunOneDeps = {
    claims: options.claims ?? {
      claimSlotById: vi.fn(async () => claim),
      expireInactiveSlot: vi.fn(async () => null),
    },
    store,
    publishSlot,
    failSlot: vi.fn(async () => undefined),
    clock: () => NOW,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    leaseSeconds: 360,
    native,
    syncDispatch,
  };
  return { deps, order, store, network, syncDispatch, publishSlot, expireSlot };
}

function storedOutcomes(store: ReturnType<typeof makeStore>): AccountOutcome[] {
  const update = [...store.updates].reverse().find((fields) => fields.publish_outcomes !== undefined);
  return (update?.publish_outcomes ?? []) as AccountOutcome[];
}

describe('answerFiredSlot', () => {
  it('answers 202 after setting the watchdog, and publishes then re-syncs in the deferred work', async () => {
    const h = harness({ outcome: 'claimed', slot: slot() });
    const answer = await answerFiredSlot(h.deps, SLOT_ID, 3);
    expect(answer.status).toBe(202);
    expect(h.order).toEqual(['sync']);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(h.order).toEqual(['sync', 'publish', 'sync']);
  });

  it('re-syncs even when publishing throws unexpectedly', async () => {
    const h = harness({ outcome: 'claimed', slot: slot() }, { publishResult: new Error('boom') });
    const answer = await answerFiredSlot(h.deps, SLOT_ID, 3);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(h.order).toEqual(['sync', 'publish', 'sync']);
  });

  it('answers 202 once when a duplicate fire arrives while the claim is still working', async () => {
    const claimedSlot = slot();
    const ledger = { status: 'ready' as string, version: 1, publishNotBefore: null as string | null, dispatchAt: NOW.toISOString() };
    const claims: SlotClaimStore = {
      claimSlotById: async (_slotId, version, now, leaseSeconds) => {
        if (version < ledger.version) return { outcome: 'stale' };
        if (Date.parse(ledger.dispatchAt) > now.getTime()) return { outcome: 'not_due' };
        const resumed = ledger.status === 'publishing';
        ledger.status = 'publishing';
        ledger.publishNotBefore = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
        ledger.dispatchAt = String(
          dispatchAtOf({
            status: ledger.status,
            slotAt: SLOT_AT,
            publishNotBefore: ledger.publishNotBefore,
            outcomes: claimedSlot.outcomes,
          })?.toISOString(),
        );
        ledger.version += 1;
        return { outcome: 'claimed', slot: claimedSlot, ...(resumed ? { resumed: true } : {}) } as SlotClaim;
      },
      expireInactiveSlot: async () => null,
    };
    const h = harness({ outcome: 'not_due' }, { claims });

    const first = await answerFiredSlot(h.deps, SLOT_ID, 1);
    if (first.status !== 202) throw new Error('expected the first fire to claim the slot');
    await first.work();

    expect(ledger.dispatchAt).toBe('2031-05-06T12:06:00.000Z');
    expect(await answerFiredSlot(h.deps, SLOT_ID, 1)).toEqual({ status: 200, outcome: 'stale' });
    expect(await answerFiredSlot(h.deps, SLOT_ID, 2)).toEqual({ status: 200, outcome: 'not_due' });
    expect(h.publishSlot).toHaveBeenCalledTimes(1);
    expect(h.syncDispatch).toHaveBeenCalledTimes(4);
  });

  it('answers 503 for a locked row so the Worker tries again', async () => {
    const h = harness({ outcome: 'locked' });
    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 503, outcome: 'locked' });
    expect(h.syncDispatch).not.toHaveBeenCalled();
  });

  it.each(['stale', 'not_due', 'monthly_limit_reached'] as const)('re-syncs a %s fire and answers 200', async (outcome) => {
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

  it('deletes the scheduled items and expires the slot of an owner whose access lapsed', async () => {
    const h = harness({ outcome: 'access_lapsed', slot: slot() });

    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 200, outcome: 'access_lapsed' });

    expect(h.network.removed).toEqual([
      { network: 'youtube', userId: 'user-1', accountId: 'yt-1', remoteId: 'vid-1', kind: 'video' },
    ]);
    expect(h.order).toEqual(['expire', 'sync']);
    expect(h.expireSlot).toHaveBeenCalledWith(SLOT_ID);
    expect(storedOutcomes(h.store)[0]).toMatchObject({ status: 'failed', code: 'access_lapsed', requiresUser: true });
    expect(storedOutcomes(h.store)[0]?.native?.status).toBe('cancelled');
    expect(h.publishSlot).not.toHaveBeenCalled();
  });

  it('keeps the slot alive and retries the removal when the network fails transiently', async () => {
    const h = harness(
      { outcome: 'access_lapsed', slot: slot() },
      { remove: async () => ({ ok: false, code: 'transient', message: 'network down' }) },
    );

    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 200, outcome: 'access_lapsed' });

    expect(h.expireSlot).not.toHaveBeenCalled();
    expect(storedOutcomes(h.store)[0]?.nextEventAt).toBe('2031-05-06T12:00:30.000Z');
    expect(storedOutcomes(h.store)[0]?.status).toBe('scheduled');
    expect(h.syncDispatch).toHaveBeenCalledTimes(1);
  });

  it('expires a slot whose accounts never scheduled anything natively', async () => {
    const plain = makeSlot({
      id: SLOT_ID,
      slotAt: SLOT_AT,
      outcomes: [{ ...blankOutcome('instagram', 'ig-1', 'clip.mp4', 1), status: 'retrying' }],
    });
    const h = harness({ outcome: 'access_lapsed', slot: plain });

    expect(await answerFiredSlot(h.deps, SLOT_ID, 3)).toEqual({ status: 200, outcome: 'access_lapsed' });
    expect(h.expireSlot).toHaveBeenCalledWith(SLOT_ID);
    expect(h.network.removed).toEqual([]);
    expect(h.syncDispatch).toHaveBeenCalledTimes(1);
  });
});

