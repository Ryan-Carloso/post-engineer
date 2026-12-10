import { describe, it, expect, beforeEach } from 'vitest';
import {
  PROFILE_SYNC_STALE_MS,
  __profileSyncInFlightSizeForTests,
  __resetProfileSyncGuardForTests,
  claimProfileSync,
  finishProfileSync,
  profileSyncIsRunning,
  startProfileSync,
} from '@/lib/profile-sync-guard';

const NOW = 1_700_000_000_000;

describe('profile sync guard', () => {
  beforeEach(() => {
    __resetProfileSyncGuardForTests();
  });

  it('tracks a sync from start to finish', () => {
    expect(startProfileSync('u1', NOW)).toBe(NOW);
    expect(profileSyncIsRunning('u1', NOW + 1)).toBe(true);
    finishProfileSync('u1', NOW);
    expect(profileSyncIsRunning('u1', NOW + 1)).toBe(false);
  });

  it('refuses a second sync while one is running', () => {
    expect(startProfileSync('u1', NOW)).toBe(NOW);
    expect(startProfileSync('u1', NOW + 1)).toBeNull();
    expect(profileSyncIsRunning('u1', NOW + 1)).toBe(true);
  });

  it('claims over a run that is still in flight and keeps it owned', () => {
    startProfileSync('u1', NOW);
    expect(claimProfileSync('u1', NOW + 10)).toBe(NOW + 10);

    finishProfileSync('u1', NOW);
    expect(profileSyncIsRunning('u1', NOW + 11)).toBe(true);

    finishProfileSync('u1', NOW + 10);
    expect(profileSyncIsRunning('u1', NOW + 11)).toBe(false);
  });

  it('drops an entry that outlived the stale window instead of keeping it', () => {
    startProfileSync('u1', NOW);
    const staleAt = NOW + PROFILE_SYNC_STALE_MS;

    expect(profileSyncIsRunning('u1', staleAt)).toBe(false);
    expect(__profileSyncInFlightSizeForTests()).toBe(0);
    expect(startProfileSync('u1', staleAt)).toBe(staleAt);
  });

  it('keeps a newer entry when the dropped task finishes late', () => {
    startProfileSync('u1', NOW);
    profileSyncIsRunning('u1', NOW + PROFILE_SYNC_STALE_MS);
    const restarted = startProfileSync('u1', NOW + PROFILE_SYNC_STALE_MS);

    finishProfileSync('u1', NOW);

    expect(profileSyncIsRunning('u1', NOW + PROFILE_SYNC_STALE_MS + 1)).toBe(true);
    expect(restarted).toBe(NOW + PROFILE_SYNC_STALE_MS);
  });
});
