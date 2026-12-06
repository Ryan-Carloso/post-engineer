import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { sweepExpiredSlotImages } from '@/lib/publisher/slot-media-sweep';

const SLOT_MEDIA_SWEEP_LIMIT = 50;

const USER = 'user-1';
const NOW = new Date(Date.now());

interface Row {
  id: string;
  user_id: string | null;
  media_kind: string | null;
  media_ref: string | null;
}

function row(id: string, ref = `scheduled-media/${USER}/${id}.jpg`): Row {
  return { id, user_id: USER, media_kind: 'image', media_ref: ref };
}

function fakeClient(rows: Row[], options: { removeErrors?: number; listError?: { message: string }; clearError?: { message: string } } = {}) {
  const calls: Array<[string, unknown[]]> = [];
  let removeErrors = options.removeErrors ?? 0;
  const remove = vi.fn(async (_paths: string[]) => {
    if (removeErrors > 0) {
      removeErrors -= 1;
      return { error: { message: 'bucket busy' } };
    }
    return { error: null };
  });
  const selectChain = {
    eq: (...args: unknown[]) => (calls.push(['eq', args]), selectChain),
    in: (...args: unknown[]) => (calls.push(['in', args]), selectChain),
    lte: (...args: unknown[]) => (calls.push(['lte', args]), selectChain),
    order: (...args: unknown[]) => (calls.push(['order', args]), selectChain),
    limit: async (count: number) => {
      calls.push(['limit', [count]]);
      return { data: options.listError === undefined ? rows.slice(0, count) : null, error: options.listError ?? null };
    },
  };
  const updates: Array<Record<string, unknown>> = [];
  const updateChain = (patch: Record<string, unknown>) => {
    const chain = {
      eq: (...args: unknown[]) => (calls.push(['update.eq', args]), chain),
      lte: async (...args: unknown[]) => {
        calls.push(['update.lte', args]);
        updates.push(patch);
        return { error: options.clearError ?? null };
      },
    };
    return chain;
  };
  const client = {
    from: vi.fn(() => ({ select: vi.fn(() => selectChain), update: vi.fn(updateChain) })),
    storage: { from: vi.fn(() => ({ remove })) },
  };
  return { client, calls, remove, updates };
}

describe('sweepExpiredSlotImages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('selects only expired images of failed or published slots, oldest expiry first, capped per tick', async () => {
    const rows = Array.from({ length: SLOT_MEDIA_SWEEP_LIMIT + 1 }, (_, index) => row(`s${index}`));
    const { client, calls, remove } = fakeClient(rows);

    const removed = await sweepExpiredSlotImages(client as never, NOW);

    expect(removed).toBe(SLOT_MEDIA_SWEEP_LIMIT);
    expect(remove).toHaveBeenCalledTimes(SLOT_MEDIA_SWEEP_LIMIT);
    expect(calls).toEqual(
      expect.arrayContaining([
        ['eq', ['media_kind', 'image']],
        ['in', ['status', ['failed', 'published']]],
        ['lte', ['media_expires_at', NOW.toISOString()]],
        ['order', ['media_expires_at', { ascending: true }]],
        ['order', ['id', { ascending: true }]],
        ['limit', [SLOT_MEDIA_SWEEP_LIMIT]],
      ]),
    );
  });

  it('removes the image, then clears media_expires_at only while it is still expired', async () => {
    const { client, calls, remove, updates } = fakeClient([row('s1')]);

    expect(await sweepExpiredSlotImages(client as never, NOW)).toBe(1);

    expect(client.storage.from).toHaveBeenCalledWith('uploads');
    expect(remove).toHaveBeenCalledWith([`scheduled-media/${USER}/s1.jpg`]);
    expect(updates).toEqual([{ media_expires_at: null }]);
    expect(calls).toEqual(expect.arrayContaining([['update.eq', ['id', 's1']], ['update.lte', ['media_expires_at', NOW.toISOString()]]]));
  });

  it('retries a failed storage delete once', async () => {
    const { client, remove } = fakeClient([row('s1')], { removeErrors: 1 });

    expect(await sweepExpiredSlotImages(client as never, NOW)).toBe(1);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('logs and keeps the slot for the next tick when the delete fails twice', async () => {
    const { client, remove, updates } = fakeClient([row('s1')], { removeErrors: 2 });

    expect(await sweepExpiredSlotImages(client as never, NOW)).toBe(0);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith('[scheduler/slot-media-sweep] expired slot image could not be removed', null, { slotId: 's1' });
  });

  it('never deletes a path outside the owner scheduled-media folder, but still closes the window', async () => {
    const { client, remove, updates } = fakeClient([row('s1', 'scheduled-media/someone-else/x.jpg')]);

    expect(await sweepExpiredSlotImages(client as never, NOW)).toBe(1);
    expect(remove).not.toHaveBeenCalled();
    expect(updates).toEqual([{ media_expires_at: null }]);
  });

  it('logs when the window cannot be closed', async () => {
    const { client } = fakeClient([row('s1')], { clearError: { message: 'db down' } });

    expect(await sweepExpiredSlotImages(client as never, NOW)).toBe(0);
    expect(logger.error).toHaveBeenCalledWith(
      '[scheduler/slot-media-sweep] expired slot image could not be marked removed',
      { message: 'db down' },
      { slotId: 's1' },
    );
  });

  it('throws when the expired slots cannot be listed', async () => {
    const { client } = fakeClient([], { listError: { message: 'db down' } });

    await expect(sweepExpiredSlotImages(client as never, NOW)).rejects.toThrow('expired slot images could not be listed: db down');
  });
});
