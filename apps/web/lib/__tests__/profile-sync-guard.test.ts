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
    const token = startProfileSync('u1', NOW);
    expect(token).not.toBeNull();
    expect(profileSyncIsRunning('u1', NOW + 1)).toBe(true);

    finishProfileSync('u1', token as number);

    expect(profileSyncIsRunning('u1', NOW + 1)).toBe(false);
    expect(__profileSyncInFlightSizeForTests()).toBe(0);
  });

  it('refuses a second sync while one is running', () => {
    expect(startProfileSync('u1', NOW)).not.toBeNull();
    expect(startProfileSync('u1', NOW + 1)).toBeNull();
    expect(profileSyncIsRunning('u1', NOW + 1)).toBe(true);
  });

  it('keeps the guard while an older run is still live', () => {
    const background = startProfileSync('u1', NOW);
    const explicit = claimProfileSync('u1', NOW + 10);
    expect(background).not.toBeNull();
    expect(explicit).not.toBe(background);

    finishProfileSync('u1', explicit);

    expect(profileSyncIsRunning('u1', NOW + 11)).toBe(true);
    finishProfileSync('u1', background as number);
    expect(profileSyncIsRunning('u1', NOW + 12)).toBe(false);
  });

  it('ignores a finish from a run that was already dropped', () => {
    const token = startProfileSync('u1', NOW);
    finishProfileSync('u1', token as number);

    finishProfileSync('u1', token as number);

    expect(__profileSyncInFlightSizeForTests()).toBe(0);
  });

  it('drops an entry that outlived the stale window instead of keeping it', () => {
    startProfileSync('u1', NOW);
    const staleAt = NOW + PROFILE_SYNC_STALE_MS;

    expect(profileSyncIsRunning('u1', staleAt)).toBe(false);
    expect(__profileSyncInFlightSizeForTests()).toBe(0);
    expect(startProfileSync('u1', staleAt)).not.toBeNull();
  });
});
