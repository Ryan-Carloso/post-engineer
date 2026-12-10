import { TIMEOUT_CONFIG } from '@/lib/timeout';

export const PROFILE_SYNC_STALE_MS = TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT * 2 + 5_000;

const inFlight = new Map<string, number>();

export function profileSyncIsRunning(userId: string, now: number): boolean {
  const startedAt = inFlight.get(userId);
  if (startedAt === undefined) return false;
  if (now - startedAt >= PROFILE_SYNC_STALE_MS) {
    inFlight.delete(userId);
    return false;
  }
  return true;
}

export function startProfileSync(userId: string, now: number): number | null {
  if (profileSyncIsRunning(userId, now)) return null;
  return claimProfileSync(userId, now);
}

export function claimProfileSync(userId: string, now: number): number {
  inFlight.set(userId, now);
  return now;
}

export function finishProfileSync(userId: string, startedAt: number): void {
  if (inFlight.get(userId) === startedAt) inFlight.delete(userId);
}

export function __profileSyncInFlightSizeForTests(): number {
  return inFlight.size;
}

export function __resetProfileSyncGuardForTests(): void {
  inFlight.clear();
}
