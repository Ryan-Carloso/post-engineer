import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { nextYoutubeQuotaDay, youtubeQuotaDay } from '@/lib/youtube-quota-day';
import {
  YOUTUBE_USER_DAILY_LIMITS,
  YouTubeCallHeldError,
  callYouTubeForUser,
  takeYouTubeUserCall,
  type YouTubeLiveCall,
  type YouTubeWaitStore,
} from '@/lib/youtube-user-limits';

const NOW = new Date('2026-12-31T10:00:00Z');
const MINUTE = 60_000;
const CREATE: YouTubeLiveCall = { call: 'liveCreate', userId: 'user-1', target: 'UC-1' };

function later(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * MINUTE);
}

function memoryStore() {
  const rows = new Map<string, { count: number; endsAt: number }>();
  let clock = NOW;
  const store: YouTubeWaitStore = {
    async hit(key, windowMs) {
      const row = rows.get(key);
      const live = row !== undefined && row.endsAt > clock.getTime();
      const next = live ? { count: row.count + 1, endsAt: row.endsAt } : { count: 1, endsAt: clock.getTime() + windowMs };
      rows.set(key, next);
      return { count: next.count, windowEndsAt: next.endsAt };
    },
    async endsAt(key) {
      const row = rows.get(key);
      return row === undefined ? null : new Date(row.endsAt);
    },
    async clear(keys) {
      for (const key of keys) rows.delete(key);
    },
  };
  return { store, rows, at: (time: Date) => { clock = time; return time; } };
}

beforeEach(() => vi.clearAllMocks());

describe('the YouTube quota day', () => {
  it('changes at midnight Pacific time in winter and in summer', () => {
    expect(youtubeQuotaDay(new Date('2026-12-31T07:59:59Z'))).toBe('2026-12-30');
    expect(nextYoutubeQuotaDay(NOW)).toEqual(new Date('2027-01-01T08:00:00Z'));
    expect(nextYoutubeQuotaDay(new Date('2026-07-01T10:30:00Z'))).toEqual(new Date('2026-07-02T07:00:00Z'));
  });

  it('covers the day of 25 hours', () => {
    expect(nextYoutubeQuotaDay(new Date('2026-11-01T07:00:00Z'))).toEqual(new Date('2026-11-02T08:00:00Z'));
  });
});

describe('takeYouTubeUserCall', () => {
  it('stops one user at the daily limit and leaves another user alone', async () => {
    const { store } = memoryStore();
    for (let used = 0; used < YOUTUBE_USER_DAILY_LIMITS.read; used += 1) {
      expect((await takeYouTubeUserCall('read', 'user-1', NOW, store.hit)).allowed).toBe(true);
    }
    expect(await takeYouTubeUserCall('read', 'user-1', NOW, store.hit)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 22 * 3600,
    });
    expect((await takeYouTubeUserCall('read', 'user-2', NOW, store.hit)).allowed).toBe(true);
    expect((await takeYouTubeUserCall('caption', 'user-1', NOW, store.hit)).allowed).toBe(true);
    expect((await takeYouTubeUserCall('read', 'user-1', new Date('2027-01-01T08:00:00Z'), store.hit)).allowed).toBe(true);
  });
});

describe('callYouTubeForUser', () => {
  it('makes no call right after a failure, and waits longer after each one', async () => {
    const { store, at } = memoryStore();
    const run = vi.fn(async (): Promise<string> => {
      throw new Error('refused');
    });
    await expect(callYouTubeForUser(CREATE, run, at(NOW), store)).rejects.toThrow('refused');
    const second = await callYouTubeForUser(CREATE, run, at(NOW), store).catch((error: unknown) => error);
    expect(second).toBeInstanceOf(YouTubeCallHeldError);
    expect(second).toMatchObject({
      message: 'YouTube did not create the last live for this channel. Try again after 2026-12-31 10:01 UTC.',
      retryAt: later(1),
    });
    expect(run).toHaveBeenCalledTimes(1);

    let minutes = 1;
    for (const wait of [2, 4, 8, 16, 30, 30]) {
      await expect(callYouTubeForUser(CREATE, run, at(later(minutes)), store)).rejects.toThrow('refused');
      await expect(callYouTubeForUser(CREATE, run, at(later(minutes + wait - 0.5)), store)).rejects.toBeInstanceOf(YouTubeCallHeldError);
      minutes += wait;
    }
    expect(run).toHaveBeenCalledTimes(7);
  });

  it('keeps the wait to the same user and the same channel', async () => {
    const { store } = memoryStore();
    await expect(callYouTubeForUser(CREATE, async () => { throw new Error('refused'); }, NOW, store)).rejects.toThrow('refused');
    await expect(callYouTubeForUser({ ...CREATE, userId: 'user-2' }, async () => 'ok', NOW, store)).resolves.toBe('ok');
    await expect(callYouTubeForUser({ ...CREATE, target: 'UC-2' }, async () => 'ok', NOW, store)).resolves.toBe('ok');
  });

  it('forgets earlier failures after a success', async () => {
    const { store, rows, at } = memoryStore();
    await expect(callYouTubeForUser(CREATE, async () => { throw new Error('refused'); }, at(NOW), store)).rejects.toThrow('refused');
    await expect(callYouTubeForUser(CREATE, async () => 'ok', at(later(1)), store)).resolves.toBe('ok');
    expect([...rows.keys()].filter((key) => !key.startsWith('youtube-user:'))).toEqual([]);
  });

  it('gives the daily limit and the time it starts again', async () => {
    const { store } = memoryStore();
    const run = vi.fn(async () => 'ok');
    for (let used = 0; used < YOUTUBE_USER_DAILY_LIMITS.liveCreate; used += 1) await callYouTubeForUser(CREATE, run, NOW, store);
    await expect(callYouTubeForUser(CREATE, run, NOW, store)).rejects.toThrow(
      'You reached the daily limit of 10 lives created on YouTube. Try again after 2027-01-01 08:00 UTC.',
    );
    expect(run).toHaveBeenCalledTimes(YOUTUBE_USER_DAILY_LIMITS.liveCreate);
  });

  it('returns the live even when the wait cannot be cleared', async () => {
    const { store } = memoryStore();
    const failing = { ...store, clear: async () => { throw new Error('database is down'); } };
    await expect(callYouTubeForUser(CREATE, async () => 'ok', NOW, failing)).resolves.toBe('ok');
    expect(logger.warn).toHaveBeenCalledWith('[youtube-limits] could not clear the failed calls', { reason: 'database is down' });
  });
});

describe('the stored wait', () => {
  function database(row: { window_ends_at: string } | null, error: { message: string } | null = null) {
    const rpc = vi.fn(async (_name: string, args: { p_window_ms: number }) => ({
      data: { count: 1, windowEndsAt: new Date(NOW.getTime() + args.p_window_ms).toISOString() },
      error: null,
    }));
    const maybeSingle = vi.fn(async () => ({ data: row, error }));
    const eq = vi.fn(() => ({ maybeSingle }));
    const remove = vi.fn(async (_column: string, _keys: string[]) => ({ error }));
    const from = vi.fn(() => ({ select: vi.fn(() => ({ eq })), delete: vi.fn(() => ({ in: remove })) }));
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ rpc, from } as never);
    return { rpc, eq, remove };
  }

  it('is read before the call and cleared after it', async () => {
    const { eq, remove } = database(null);
    await expect(callYouTubeForUser(CREATE, async () => 'ok', NOW)).resolves.toBe('ok');
    expect(eq).toHaveBeenCalledWith('key', 'youtube-wait:liveCreate:user-1:UC-1');
    expect(remove).toHaveBeenCalledWith('key', ['youtube-wait:liveCreate:user-1:UC-1', 'youtube-failures:liveCreate:user-1:UC-1']);
  });

  it('holds the call while the stored time is ahead', async () => {
    database({ window_ends_at: later(4).toISOString() });
    const run = vi.fn(async () => 'ok');
    await expect(callYouTubeForUser({ ...CREATE, call: 'liveEnd' }, run, NOW)).rejects.toThrow(
      'YouTube did not end this live on the last try. Try again after 2026-12-31 10:04 UTC.',
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('makes no call when the wait cannot be read', async () => {
    database(null, { message: 'timeout' });
    const run = vi.fn(async () => 'ok');
    await expect(callYouTubeForUser(CREATE, run, NOW)).rejects.toThrow('Failed to read the YouTube wait: timeout');
    expect(run).not.toHaveBeenCalled();
  });
});
