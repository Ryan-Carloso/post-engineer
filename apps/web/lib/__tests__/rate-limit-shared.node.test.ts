import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ rpc }) }));

import { logger } from '@/lib/logger';
import {
  decideWindow,
  postgresWindowCounter,
  sharedRateLimitHit,
  type WindowCount,
  type WindowCounter,
} from '@/lib/rate-limit-shared';

const T0 = Date.parse('2026-12-11T10:00:00Z');

function sharedTable(clock: () => number): WindowCounter {
  const rows = new Map<string, WindowCount>();
  return async (key, windowMs) => {
    const now = clock();
    const row = rows.get(key);
    const next = row === undefined || row.windowEndsAt <= now
      ? { count: 1, windowEndsAt: now + windowMs }
      : { count: row.count + 1, windowEndsAt: row.windowEndsAt };
    rows.set(key, next);
    return next;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('decideWindow', () => {
  it('allows up to the limit and counts down what is left', () => {
    expect(decideWindow({ count: 1, windowEndsAt: T0 + 60_000 }, 3, T0)).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 0 });
    expect(decideWindow({ count: 3, windowEndsAt: T0 + 60_000 }, 3, T0)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });
  });

  it('refuses past the limit until the window ends', () => {
    expect(decideWindow({ count: 4, windowEndsAt: T0 + 42_500 }, 3, T0)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 43 });
  });

  it('never asks to retry in less than a second', () => {
    expect(decideWindow({ count: 9, windowEndsAt: T0 }, 3, T0).retryAfterSeconds).toBe(1);
  });
});

describe('sharedRateLimitHit', () => {
  it('holds the limit across two instances that share the counter', async () => {
    let now = T0;
    const table = sharedTable(() => now);
    const profile = { limit: 2, windowMs: 60_000 };
    const instanceA = () => sharedRateLimitHit('upload:user-1', profile, now, () => ({ allowed: true, remaining: 9, retryAfterSeconds: 0 }), table);
    const instanceB = () => sharedRateLimitHit('upload:user-1', profile, now, () => ({ allowed: true, remaining: 9, retryAfterSeconds: 0 }), table);
    expect((await instanceA()).allowed).toBe(true);
    expect((await instanceB()).allowed).toBe(true);
    const third = await instanceA();
    expect(third).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
    now += 30_000;
    expect((await instanceB()).retryAfterSeconds).toBe(30);
    now += 30_000;
    expect((await instanceB()).allowed).toBe(true);
  });

  it('falls back to the instance counter and warns once a minute when Postgres fails', async () => {
    const failing: WindowCounter = async () => {
      throw new Error('connection refused');
    };
    const fallback = vi.fn(() => ({ allowed: false, remaining: 0, retryAfterSeconds: 5 }));
    const late = T0 + 10 * 60_000;
    await expect(sharedRateLimitHit('k', { limit: 1, windowMs: 1000 }, late, fallback, failing)).resolves.toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 5,
    });
    await sharedRateLimitHit('k', { limit: 1, windowMs: 1000 }, late + 1000, fallback, failing);
    expect(fallback).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    await sharedRateLimitHit('k', { limit: 1, windowMs: 1000 }, late + 61_000, fallback, failing);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});

describe('postgresWindowCounter', () => {
  it('increments the key through hit_rate_limit and reads the window end', async () => {
    rpc.mockResolvedValue({ data: { count: 3, windowEndsAt: '2026-12-11T10:01:00+00:00' }, error: null });
    await expect(postgresWindowCounter('upload:user-1', 60_000)).resolves.toEqual({ count: 3, windowEndsAt: T0 + 60_000 });
    expect(rpc).toHaveBeenCalledWith('hit_rate_limit', { p_key: 'upload:user-1', p_window_ms: 60_000 });
  });

  it('throws on an error or a malformed answer', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(postgresWindowCounter('k', 1000)).rejects.toThrow('hit_rate_limit failed: boom');
    rpc.mockResolvedValueOnce({ data: { count: 0, windowEndsAt: 'x' }, error: null });
    await expect(postgresWindowCounter('k', 1000)).rejects.toThrow('malformed');
  });
});
