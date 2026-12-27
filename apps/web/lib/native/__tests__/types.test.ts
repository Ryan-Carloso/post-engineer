import { describe, expect, it } from 'vitest';
import {
  fanvueNativeWindow,
  facebookNativeWindow,
  isNativeNetwork,
  isResyncable,
  NATIVE_CONFIRM_BACKOFF_SECONDS,
  NATIVE_MAX_CONFIRM_CHECKS,
  NATIVE_NETWORKS,
  nativeConfirmAt,
  nativeEventTimes,
  nativeWindowFor,
  parseNativeState,
  canDeleteRemote,
  youtubeNativeWindow,
} from '@/lib/native/types';

const NOW = new Date('2026-12-11T12:00:00.000Z');

function state(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    network: 'youtube',
    remoteId: 'vid-1',
    publishAt: '2026-12-11T18:00:00.000Z',
    syncedVersion: 2,
    status: 'scheduled',
    ...overrides,
  };
}

describe('native networks', () => {
  it('lists the three networks that schedule on their own side', () => {
    expect([...NATIVE_NETWORKS]).toEqual(['youtube', 'facebook', 'fanvue']);
    expect(isNativeNetwork('youtube')).toBe(true);
    expect(isNativeNetwork('fanvue')).toBe(true);
    expect(isNativeNetwork('instagram')).toBe(false);
    expect(isNativeNetwork('')).toBe(false);
    expect(isNativeNetwork(null)).toBe(false);
  });

  it('can delete a scheduled item on every native network', () => {
    for (const network of NATIVE_NETWORKS) expect(canDeleteRemote(network)).toBe(true);
  });

  it('treats a network that never refused a delete as resyncable', () => {
    for (const network of NATIVE_NETWORKS) expect(isResyncable({ network })).toBe(true);
    expect(isResyncable({ network: 'facebook', resyncable: true })).toBe(true);
  });

  it('marks an item whose delete the network refused as not resyncable', () => {
    for (const network of NATIVE_NETWORKS) expect(isResyncable({ network, resyncable: false })).toBe(false);
  });

  it('caps the confirm checks at three with a growing gap', () => {
    expect(NATIVE_MAX_CONFIRM_CHECKS).toBe(3);
    expect([...NATIVE_CONFIRM_BACKOFF_SECONDS]).toEqual([300, 900]);
  });
});

describe('parseNativeState', () => {
  it('reads a scheduled state and its optional fields', () => {
    expect(parseNativeState(state())).toEqual({
      network: 'youtube',
      remoteId: 'vid-1',
      publishAt: '2026-12-11T18:00:00.000Z',
      syncedVersion: 2,
      status: 'scheduled',
    });
    expect(
      parseNativeState(
        state({ remoteUrl: 'https://youtu.be/vid-1', checks: 1, outOfSyncReason: 'the network refused the edit' }),
      ),
    ).toMatchObject({ remoteUrl: 'https://youtu.be/vid-1', checks: 1, outOfSyncReason: 'the network refused the edit' });
  });

  it('remembers the last native confirm failure code and drops an unknown one', () => {
    expect(parseNativeState(state({ status: 'unknown', checks: 3, confirmFailureCode: 'unauthorized' }))).toMatchObject({
      status: 'unknown',
      checks: 3,
      confirmFailureCode: 'unauthorized',
    });
    expect(parseNativeState(state({ confirmFailureCode: 'exploded' }))).not.toHaveProperty('confirmFailureCode');
    expect(parseNativeState(state({ confirmFailureCode: 190 }))).not.toHaveProperty('confirmFailureCode');
  });

  it('remembers that the network refused the delete', () => {
    expect(parseNativeState(state({ status: 'out_of_sync', resyncable: false }))).toMatchObject({
      status: 'out_of_sync',
      resyncable: false,
    });
    expect(parseNativeState(state({ status: 'out_of_sync' }))).not.toHaveProperty('resyncable');
  });

  it('rejects a state that is not a scheduling record', () => {
    for (const raw of [
      null,
      'native',
      [],
      state({ network: 'instagram' }),
      state({ remoteId: '' }),
      state({ remoteId: 42 }),
      state({ publishAt: 'tomorrow' }),
      state({ publishAt: '2026-12-11' }),
      state({ syncedVersion: -1 }),
      state({ syncedVersion: 1.5 }),
      state({ status: 'published' }),
    ]) {
      expect(parseNativeState(raw)).toBeNull();
    }
  });

  it('drops optional fields that do not typecheck instead of rejecting the state', () => {
    const parsed = parseNativeState(
      state({ remoteUrl: 'http://insecure', checks: -2, outOfSyncReason: '', resyncable: 'no' }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('remoteUrl');
    expect(parsed).not.toHaveProperty('checks');
    expect(parsed).not.toHaveProperty('outOfSyncReason');
    expect(parsed).not.toHaveProperty('resyncable');
  });
});

describe('nativeEventTimes', () => {
  it('uploads now, checks access 15 minutes before and confirms 5 minutes after', () => {
    const times = nativeEventTimes('2026-12-11T18:00:00.000Z', NOW);
    expect(times).toEqual({
      uploadAt: NOW,
      accessCheckAt: new Date('2026-12-11T17:45:00.000Z'),
      freezeAt: new Date('2026-12-11T17:58:00.000Z'),
      confirmAt: new Date('2026-12-11T18:05:00.000Z'),
    });
  });

  it('refuses a publish time it cannot read', () => {
    expect(nativeEventTimes('not-a-time', NOW)).toBeNull();
  });
});

describe('nativeConfirmAt', () => {
  it('backs off after the first check and gives up after three', () => {
    expect(nativeConfirmAt('2026-12-11T18:00:00.000Z', 0)).toEqual(new Date('2026-12-11T18:05:00.000Z'));
    expect(nativeConfirmAt('2026-12-11T18:00:00.000Z', 1)).toEqual(new Date('2026-12-11T18:10:00.000Z'));
    expect(nativeConfirmAt('2026-12-11T18:00:00.000Z', 2)).toEqual(new Date('2026-12-11T18:25:00.000Z'));
    expect(nativeConfirmAt('2026-12-11T18:00:00.000Z', NATIVE_MAX_CONFIRM_CHECKS)).toBeNull();
    expect(nativeConfirmAt('not-a-time', 0)).toBeNull();
  });
});

describe('facebookNativeWindow', () => {
  it('schedules videos and feed posts from ten minutes ahead', () => {
    expect(facebookNativeWindow('video', '2026-12-11T12:10:00.000Z', NOW)).toBe('native');
    expect(facebookNativeWindow('feed', '2026-12-11T12:10:00.000Z', NOW)).toBe('native');
  });

  it('falls back to the alarm inside the ten-minute lead', () => {
    expect(facebookNativeWindow('video', '2026-12-11T12:09:59.000Z', NOW)).toBe('alarm');
    expect(facebookNativeWindow('feed', '2026-12-11T12:09:59.000Z', NOW)).toBe('alarm');
    expect(facebookNativeWindow('video', '2026-12-11T11:00:00.000Z', NOW)).toBe('alarm');
  });

  it('keeps a video up to six months ahead and a feed post up to 30 days', () => {
    expect(facebookNativeWindow('video', '2027-06-11T12:00:00.000Z', NOW)).toBe('native');
    expect(facebookNativeWindow('video', '2027-06-11T12:00:01.000Z', NOW)).toBe('alarm');
    expect(facebookNativeWindow('feed', '2027-01-10T12:00:00.000Z', NOW)).toBe('native');
    expect(facebookNativeWindow('feed', '2027-01-10T12:00:01.000Z', NOW)).toBe('alarm');
  });

  it('always uses the alarm for a photo, which the API cannot schedule', () => {
    expect(facebookNativeWindow('photo', '2026-12-11T12:10:00.000Z', NOW)).toBe('alarm');
  });

  it('uses the alarm for a publish time it cannot read', () => {
    expect(facebookNativeWindow('video', 'not-a-time', NOW)).toBe('alarm');
  });
});

describe('fanvueNativeWindow', () => {
  it('schedules up to one year (365 days) ahead', () => {
    expect(fanvueNativeWindow('2026-12-11T12:01:00.000Z', NOW)).toBe('native');
    expect(fanvueNativeWindow('2027-12-11T12:00:00.000Z', NOW)).toBe('native');
    expect(fanvueNativeWindow('2027-12-11T12:00:01.000Z', NOW)).toBe('alarm');
  });

  it('uses the same 365-day window across a leap year', () => {
    const leapNow = new Date('2027-03-01T12:00:00.000Z');
    expect(fanvueNativeWindow('2028-02-29T12:00:00.000Z', leapNow)).toBe('native');
    expect(fanvueNativeWindow('2028-03-01T12:00:00.000Z', leapNow)).toBe('alarm');
  });

  it('never schedules a time that has already passed', () => {
    expect(fanvueNativeWindow('2026-12-11T11:59:59.000Z', NOW)).toBe('alarm');
    expect(fanvueNativeWindow('not-a-time', NOW)).toBe('alarm');
  });
});

describe('nativeWindowFor', () => {
  it('always schedules YouTube itself', () => {
    expect(youtubeNativeWindow()).toBe('native');
    expect(nativeWindowFor('youtube', 'video', '2030-01-01T00:00:00.000Z', NOW)).toBe('native');
  });

  it('asks the other two networks for their own window', () => {
    expect(nativeWindowFor('facebook', 'photo', '2026-12-11T18:00:00.000Z', NOW)).toBe('alarm');
    expect(nativeWindowFor('facebook', 'video', '2026-12-11T18:00:00.000Z', NOW)).toBe('native');
    expect(nativeWindowFor('fanvue', 'video', '2028-01-11T18:00:00.000Z', NOW)).toBe('alarm');
  });
});
