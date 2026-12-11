import { beforeEach, describe, expect, it, vi } from 'vitest';

const syncSlotMediaExpiry = vi.fn(async () => 'scheduled');
vi.mock('@/lib/dispatch/media-expiry', () => ({ syncSlotMediaExpiry: (...args: unknown[]) => syncSlotMediaExpiry(...(args as [])) }));

import { retainSlotMedia } from '@/lib/publisher/retain-slot-media';

const NOW = new Date('2026-11-30T12:00:00.000Z');

beforeEach(() => syncSlotMediaExpiry.mockClear());

describe('retainSlotMedia', () => {
  it('calls retain_slot_media with the slot and the 7-day expiry, then moves the slot media alarms', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    await retainSlotMedia({ rpc } as never, 'slot-1', NOW);
    expect(rpc).toHaveBeenCalledWith('retain_slot_media', { p_slot_id: 'slot-1', p_expires_at: '2026-12-07T12:00:00.000Z' });
    expect(syncSlotMediaExpiry).toHaveBeenCalledWith('slot-1');
  });

  it('throws on a database error instead of swallowing it, and sets no alarm', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'permission denied' } }));
    await expect(retainSlotMedia({ rpc } as never, 'slot-1', NOW)).rejects.toThrow('retain_slot_media failed: permission denied');
    expect(syncSlotMediaExpiry).not.toHaveBeenCalled();
  });
});
