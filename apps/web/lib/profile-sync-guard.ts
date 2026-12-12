import { TIMEOUT_CONFIG } from '@/lib/timeout';

export const PROFILE_SYNC_STALE_MS = TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT * 2 + 5_000;

const claims = new Map<string, Map<number, number>>();
let nextToken = 1;

function liveClaims(userId: string, now: number): Map<number, number> | undefined {
  const owned = claims.get(userId);
  if (owned === undefined) return undefined;
  for (const [token, startedAt] of owned) {
    if (now - startedAt >= PROFILE_SYNC_STALE_MS) owned.delete(token);
  }
  if (owned.size === 0) {
    claims.delete(userId);
    return undefined;
  }
  return owned;
}

export function profileSyncIsRunning(userId: string, now: number): boolean {
  return liveClaims(userId, now) !== undefined;
}

export function claimProfileSync(userId: string, now: number): number {
  const token = nextToken;
  nextToken += 1;
  const owned = liveClaims(userId, now) ?? new Map<number, number>();
  owned.set(token, now);
  claims.set(userId, owned);
  return token;
}

export function startProfileSync(userId: string, now: number): number | null {
  if (profileSyncIsRunning(userId, now)) return null;
  return claimProfileSync(userId, now);
}

export function finishProfileSync(userId: string, token: number): void {
  const owned = claims.get(userId);
  if (owned === undefined) return;
  owned.delete(token);
  if (owned.size === 0) claims.delete(userId);
}

export function __profileSyncInFlightSizeForTests(): number {
  return claims.size;
}

export function __resetProfileSyncGuardForTests(): void {
  claims.clear();
  nextToken = 1;
}
