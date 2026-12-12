import 'server-only';

import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface WindowCount {
  count: number;
  windowEndsAt: number;
}

export type WindowCounter = (key: string, windowMs: number) => Promise<WindowCount>;

const FAILURE_LOG_INTERVAL_MS = 60_000;
let lastFailureLoggedAt = Number.NEGATIVE_INFINITY;

export function decideWindow(window: WindowCount, limit: number, now: number): RateLimitDecision {
  if (window.count <= limit) {
    return { allowed: true, remaining: limit - window.count, retryAfterSeconds: 0 };
  }
  return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((window.windowEndsAt - now) / 1000)) };
}

function parseWindowCount(data: unknown): WindowCount {
  if (typeof data !== 'object' || data === null) throw new Error('hit_rate_limit returned no counter');
  const { count, windowEndsAt } = data as { count?: unknown; windowEndsAt?: unknown };
  const endsAt = typeof windowEndsAt === 'string' ? Date.parse(windowEndsAt) : Number.NaN;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || Number.isNaN(endsAt)) {
    throw new Error('hit_rate_limit returned a malformed counter');
  }
  return { count, windowEndsAt: endsAt };
}

export const postgresWindowCounter: WindowCounter = async (key, windowMs) => {
  const { data, error } = await createSupabaseServiceClient().rpc('hit_rate_limit' as never, {
    p_key: key,
    p_window_ms: windowMs,
  } as never);
  if (error) throw new Error(`hit_rate_limit failed: ${(error as { message: string }).message}`);
  return parseWindowCount(data);
};

export async function sharedRateLimitHit(
  key: string,
  profile: { limit: number; windowMs: number },
  now: number,
  fallback: () => RateLimitDecision,
  counter: WindowCounter = postgresWindowCounter,
): Promise<RateLimitDecision> {
  try {
    return decideWindow(await counter(key, profile.windowMs), profile.limit, now);
  } catch (error) {
    if (now - lastFailureLoggedAt >= FAILURE_LOG_INTERVAL_MS) {
      lastFailureLoggedAt = now;
      logger.warn('[rate-limit] shared counter unavailable, using this instance\'s counter', {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    return fallback();
  }
}
