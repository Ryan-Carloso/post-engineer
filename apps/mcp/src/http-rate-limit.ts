import type { IncomingMessage } from 'node:http';
import { clientBucket } from './contracts/rate-limit-ip.js';

interface HttpRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface HttpRateLimiterOptions {
  limit: number;
  windowMs: number;
  maxKeys?: number;
  now?: () => number;
}

export interface HttpRateLimiter {
  check(key: string): HttpRateLimitResult;
}

interface WindowCounter {
  count: number;
  windowStart: number;
}

export const HTTP_RATE_LIMIT_MAX_KEYS = 10_000;

function positiveIntegerOption(name: string, value: number): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid HTTP rate limiter option ${name}: "${value}" — pass a positive integer.`);
  }
  return value;
}

export function createHttpRateLimiter(options: HttpRateLimiterOptions): HttpRateLimiter {
  const limit = positiveIntegerOption('limit', options.limit);
  const windowMs = positiveIntegerOption('windowMs', options.windowMs);
  const maxKeys = positiveIntegerOption('maxKeys', options.maxKeys ?? HTTP_RATE_LIMIT_MAX_KEYS);
  const now = options.now ?? (() => Date.now());
  const counters = new Map<string, WindowCounter>();
  return {
    check(key: string): HttpRateLimitResult {
      const current = now();
      const existing = counters.get(key);
      if (existing !== undefined) {
        counters.delete(key);
        counters.set(key, existing);
        if (current - existing.windowStart >= windowMs) {
          existing.count = 1;
          existing.windowStart = current;
          return { allowed: true, retryAfterSeconds: 0 };
        }
        existing.count += 1;
        if (existing.count <= limit) {
          return { allowed: true, retryAfterSeconds: 0 };
        }
        const remainingMs = existing.windowStart + windowMs - current;
        return { allowed: false, retryAfterSeconds: Math.ceil(remainingMs / 1000) };
      }
      while (counters.size >= maxKeys) {
        const oldest = counters.keys().next().value;
        if (oldest === undefined) break;
        counters.delete(oldest);
      }
      counters.set(key, { count: 1, windowStart: current });
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

export const PRE_AUTH_IP_LIMIT_PER_MINUTE = 300;
const PRE_AUTH_IP_WINDOW_MS = 60_000;

export function createPreAuthIpRateLimiter(
  options: Partial<HttpRateLimiterOptions> = {},
): HttpRateLimiter {
  return createHttpRateLimiter({
    limit: options.limit ?? PRE_AUTH_IP_LIMIT_PER_MINUTE,
    windowMs: options.windowMs ?? PRE_AUTH_IP_WINDOW_MS,
    maxKeys: options.maxKeys,
    now: options.now,
  });
}

function forwardedLast(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  const raw = Array.isArray(value) ? value.join(',') : value;
  const entries = raw.split(',').map((entry) => entry.trim()).filter((entry) => entry.length > 0);
  return entries.length === 0 ? undefined : entries[entries.length - 1];
}

export interface ClientIpKeyOptions {
  trustProxyHeaders?: boolean;
}

export function clientIpKey(
  req: Pick<IncomingMessage, 'socket' | 'headers'>,
  options: ClientIpKeyOptions = {},
): string {
  if (options.trustProxyHeaders === true) {
    const forwarded = forwardedLast(req.headers?.['x-forwarded-for']);
    if (forwarded !== undefined) return clientBucket(forwarded);
    const realIp = forwardedLast(req.headers?.['x-real-ip']);
    if (realIp !== undefined) return clientBucket(realIp);
  }
  const remote = req.socket?.remoteAddress;
  if (remote === undefined || remote === '') return 'unknown';
  return clientBucket(remote);
}
