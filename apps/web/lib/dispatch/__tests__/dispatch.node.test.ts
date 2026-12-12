import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { warn, error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({}),
}));

import { syncSlotDispatch, syncSlotsDispatch } from '@/lib/dispatch/dispatch';

const SLOT = '00000000-0000-4000-8000-000000000001';
const ENV_NAMES = ['PUBLISH_DISPATCH', 'WAKEUP_URL', 'WAKEUP_API_TOKEN', 'WAKEUP_SIGNING_SECRET'] as const;
const saved: Partial<Record<(typeof ENV_NAMES)[number], string | undefined>> = {};

beforeEach(() => {
  warn.mockClear();
  for (const name of ENV_NAMES) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
});

afterEach(() => {
  for (const name of ENV_NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

describe('syncSlotDispatch entry points', () => {
  it('do nothing in interval mode', async () => {
    expect(await syncSlotDispatch(SLOT)).toBe('interval');
    expect(await syncSlotsDispatch([SLOT, SLOT])).toEqual(['interval', 'interval']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('report failed and log once instead of throwing when wakeup mode lacks its config', async () => {
    process.env.PUBLISH_DISPATCH = 'wakeup';
    expect(await syncSlotDispatch(SLOT)).toBe('failed');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockClear();
    expect(await syncSlotsDispatch([SLOT])).toEqual(['failed']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('skip an empty batch without opening anything', async () => {
    process.env.PUBLISH_DISPATCH = 'wakeup';
    expect(await syncSlotsDispatch([])).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
});
