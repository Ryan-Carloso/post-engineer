const CACHE_SAFETY_MARGIN_MS = 5 * 60_000;
const MAX_ENTRIES_PER_CLIENT = 10_000;

interface CacheEntry {
  promise: Promise<string>;
  expiresAt: number;
  validUntil: number;
}

const caches = new WeakMap<object, Map<string, CacheEntry>>();

function cacheFor(owner: object): Map<string, CacheEntry> {
  const existing = caches.get(owner);
  if (existing !== undefined) return existing;
  const created = new Map<string, CacheEntry>();
  caches.set(owner, created);
  return created;
}

export function effectiveMinRemainingMs(ttlSeconds: number, minRemainingMs?: number): number {
  return minRemainingMs ?? Math.max(0, ttlSeconds * 1000 - CACHE_SAFETY_MARGIN_MS);
}

export async function cachedSignedUrl(
  owner: object,
  key: string,
  ttlSeconds: number,
  sign: () => Promise<string>,
  minRemainingMs?: number,
): Promise<string> {
  const ttlMs = ttlSeconds * 1000;
  if (ttlMs <= CACHE_SAFETY_MARGIN_MS) return sign();
  const requiredRemaining = effectiveMinRemainingMs(ttlSeconds, minRemainingMs);

  const cache = cacheFor(owner);
  const now = Date.now();
  const existing = cache.get(key);
  if (existing !== undefined) {
    if (existing.expiresAt > now && existing.validUntil - now >= requiredRemaining) return existing.promise;
    cache.delete(key);
  }

  const promise = sign();
  const validUntil = now + ttlMs;
  cache.set(key, { promise, expiresAt: validUntil - CACHE_SAFETY_MARGIN_MS, validUntil });
  if (cache.size > MAX_ENTRIES_PER_CLIENT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  try {
    return await promise;
  } catch (error) {
    if (cache.get(key)?.promise === promise) cache.delete(key);
    throw error;
  }
}
