import 'server-only';

import { logger } from '@/lib/logger';
import { decideWindow, postgresWindowCounter, type RateLimitDecision, type WindowCounter } from '@/lib/rate-limit-shared';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { YOUTUBE_QUOTA_WINDOW_MS, nextYoutubeQuotaDay, youtubeQuotaDay } from '@/lib/youtube-quota-day';

export const YOUTUBE_USER_DAILY_LIMITS = {
  read: 200,
  caption: 5,
  liveCreate: 10,
  liveEnd: 20,
} as const;

export type YouTubeUserCall = keyof typeof YOUTUBE_USER_DAILY_LIMITS;

const MINUTE_MS = 60_000;
const FAILURE_MEMORY_MS = 24 * 60 * MINUTE_MS;
const LONGEST_WAIT_MS = 30 * MINUTE_MS;

export async function takeYouTubeUserCall(
  call: YouTubeUserCall,
  userId: string,
  now: Date,
  counter: WindowCounter = postgresWindowCounter,
): Promise<RateLimitDecision> {
  const window = await counter(`youtube-user:${call}:${youtubeQuotaDay(now)}:${userId}`, YOUTUBE_QUOTA_WINDOW_MS);
  const windowEndsAt = nextYoutubeQuotaDay(now).getTime();
  return decideWindow({ count: window.count, windowEndsAt }, YOUTUBE_USER_DAILY_LIMITS[call], now.getTime());
}

export class YouTubeCallHeldError extends Error {
  constructor(message: string, readonly retryAt: Date) {
    super(message);
    this.name = 'YouTubeCallHeldError';
  }
}

export interface YouTubeLiveCall {
  call: 'liveCreate' | 'liveEnd';
  userId: string;
  target: string;
}

export interface YouTubeWaitStore {
  hit: WindowCounter;
  endsAt(key: string): Promise<Date | null>;
  clear(keys: string[]): Promise<void>;
}

const postgresWaitStore: YouTubeWaitStore = {
  hit: postgresWindowCounter,
  async endsAt(key) {
    const { data, error } = await createSupabaseServiceClient()
      .from('rate_limit_counters')
      .select('window_ends_at')
      .eq('key', key)
      .maybeSingle();
    if (error) throw new Error(`Failed to read the YouTube wait: ${error.message}`);
    return data === null ? null : new Date(data.window_ends_at);
  },
  async clear(keys) {
    const { error } = await createSupabaseServiceClient().from('rate_limit_counters').delete().in('key', keys);
    if (error) throw new Error(`Failed to clear the YouTube wait: ${error.message}`);
  },
};

const LIVE_CALL_COPY = {
  liveCreate: { failed: 'YouTube did not create the last live for this channel.', limit: 'lives created on YouTube' },
  liveEnd: { failed: 'YouTube did not end this live on the last try.', limit: 'tries to end a live on YouTube' },
} as const;

function clockTime(at: Date): string {
  return `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function held(reason: string, retryAt: Date): YouTubeCallHeldError {
  return new YouTubeCallHeldError(`${reason} Try again after ${clockTime(retryAt)}.`, retryAt);
}

async function rememberFailure(store: YouTubeWaitStore, failuresKey: string, waitKey: string): Promise<void> {
  const { count } = await store.hit(failuresKey, FAILURE_MEMORY_MS);
  await store.hit(waitKey, Math.min(LONGEST_WAIT_MS, MINUTE_MS * 2 ** (count - 1)));
}

async function keepResult(action: string, work: Promise<void>): Promise<void> {
  try {
    await work;
  } catch (error) {
    logger.warn(`[youtube-limits] could not ${action}`, { reason: error instanceof Error ? error.message : 'Error' });
  }
}

export async function callYouTubeForUser<T>(
  request: YouTubeLiveCall,
  run: () => Promise<T>,
  now: Date,
  store: YouTubeWaitStore = postgresWaitStore,
): Promise<T> {
  const copy = LIVE_CALL_COPY[request.call];
  const scope = `${request.call}:${request.userId}:${request.target}`;
  const waitKey = `youtube-wait:${scope}`;
  const failuresKey = `youtube-failures:${scope}`;
  const waitEndsAt = await store.endsAt(waitKey);
  if (waitEndsAt !== null && waitEndsAt.getTime() > now.getTime()) throw held(copy.failed, waitEndsAt);
  const daily = await takeYouTubeUserCall(request.call, request.userId, now, store.hit);
  if (!daily.allowed) {
    const limit = YOUTUBE_USER_DAILY_LIMITS[request.call];
    throw held(`You reached the daily limit of ${limit} ${copy.limit}.`, nextYoutubeQuotaDay(now));
  }
  let result: T;
  try {
    result = await run();
  } catch (error) {
    await keepResult('store a failed call', rememberFailure(store, failuresKey, waitKey));
    throw error;
  }
  await keepResult('clear the failed calls', store.clear([waitKey, failuresKey]));
  return result;
}
