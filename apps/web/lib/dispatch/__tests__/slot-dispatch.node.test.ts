import { describe, expect, it, vi } from 'vitest';
import {
  DELETED_SLOT_CANCEL_VERSION,
  syncSlotDispatchWith,
  syncSlotsDispatchWith,
  type SlotDispatchDeps,
  type SlotDispatchRow,
} from '@/lib/dispatch/slot-dispatch';
import { createWakeupClient } from '@/lib/dispatch/wakeup-client';

const SLOT = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2030-01-01T00:00:00Z');

function harness(row: SlotDispatchRow | null, failWakeup = false) {
  const confirmed: Array<[string, number]> = [];
  const wakeup = {
    set: vi.fn(async () => {
      if (failWakeup) throw new Error('worker down');
    }),
    cancel: vi.fn(async () => undefined),
  };
  const warn = vi.fn();
  const deps: SlotDispatchDeps = {
    store: {
      readSlotDispatch: async () => row,
      confirmSlotDispatch: async (id, version) => {
        confirmed.push([id, version]);
      },
    },
    wakeup,
    clock: () => NOW,
    logger: { warn },
  };
  return { deps, wakeup, confirmed, warn };
}

describe('syncSlotDispatch', () => {
  it('sets the alarm at dispatch_at with the row version, then confirms that version', async () => {
    const h = harness({ status: 'ready', dispatchAt: '2030-01-02T10:00:00.000Z', dispatchVersion: 7 });
    expect(await syncSlotDispatchWith(h.deps, SLOT)).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`slot:${SLOT}`, new Date('2030-01-02T10:00:00.000Z'), 7);
    expect(h.confirmed).toEqual([[SLOT, 7]]);
  });

  it('cancels with the row version when the slot is no longer publishable', async () => {
    const h = harness({ status: 'published', dispatchAt: null, dispatchVersion: 9 });
    expect(await syncSlotDispatchWith(h.deps, SLOT)).toBe('cancelled');
    expect(h.wakeup.cancel).toHaveBeenCalledWith(`slot:${SLOT}`, 9);
    expect(h.wakeup.set).not.toHaveBeenCalled();
  });

  it('calls nothing for a slot created unpublishable that never had an alarm', async () => {
    const h = harness({ status: 'awaiting_approval', dispatchAt: null, dispatchVersion: 1 });
    expect(await syncSlotDispatchWith(h.deps, SLOT)).toBe('cancelled');
    expect(h.wakeup.cancel).not.toHaveBeenCalled();
    expect(h.wakeup.set).not.toHaveBeenCalled();
    expect(h.confirmed).toEqual([]);
  });

  it('cancels for good when the slot was deleted', async () => {
    const h = harness(null);
    expect(await syncSlotDispatchWith(h.deps, SLOT)).toBe('cancelled');
    expect(h.wakeup.cancel).toHaveBeenCalledWith(`slot:${SLOT}`, DELETED_SLOT_CANCEL_VERSION);
    expect(h.confirmed).toEqual([]);
  });

  it('leaves the slot unconfirmed and logs once when the Worker fails, without throwing', async () => {
    const h = harness({ status: 'ready', dispatchAt: '2030-01-02T10:00:00.000Z', dispatchVersion: 2 }, true);
    expect(await syncSlotDispatchWith(h.deps, SLOT)).toBe('failed');
    expect(h.confirmed).toEqual([]);
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('syncs each slot once', async () => {
    const h = harness({ status: 'ready', dispatchAt: '2030-01-02T10:00:00.000Z', dispatchVersion: 1 });
    await syncSlotsDispatchWith(h.deps, [SLOT, SLOT]);
    expect(h.wakeup.set).toHaveBeenCalledTimes(1);
  });
});

describe('wakeup client', () => {
  const config = { url: 'https://wakeup.example', apiToken: 'tok', signingSecret: 's' };

  it('PUTs the time and version with the bearer token', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await createWakeupClient(config, fetchImpl as unknown as typeof fetch).set(`slot:${SLOT}`, new Date(1000), 4);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const key = encodeURIComponent(`slot:${SLOT}`);
    expect(url).toBe(`https://wakeup.example/v1/wakeups/${key}`);
    expect(init.method).toBe('PUT');
    expect(init.body).toBe('{"at":1000,"version":4}');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('DELETEs with the version and throws on a non-2xx answer', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 }));
    await expect(createWakeupClient(config, fetchImpl as unknown as typeof fetch).cancel(`slot:${SLOT}`, 3)).rejects.toThrow(/status 500/);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\?version=3$/);
    expect(init.method).toBe('DELETE');
  });
});
