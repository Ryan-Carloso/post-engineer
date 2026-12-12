import { describe, expect, it } from 'vitest';
import { blankOutcome, nextEventAtOf } from '@/lib/publisher/outcomes';
import type { AccountOutcome } from '@/lib/publisher/types';
import type { PendingRemote } from '@/lib/upload/remote-work';
import type { YouTubeUploadState } from '@/lib/upload/resumable/youtube';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const SLOT_AT = '2026-12-11T18:00:00.000Z';
const PUBLISH_AT = '2026-12-11T18:00:00.000Z';

function alarmAccount(overrides: Partial<AccountOutcome> = {}): AccountOutcome {
  return { ...blankOutcome('instagram', 'ig-1', 'clip.mp4', 1), ...overrides };
}

function nativeAccount(native: Partial<NonNullable<AccountOutcome['native']>> = {}, overrides: Partial<AccountOutcome> = {}): AccountOutcome {
  return {
    ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1),
    native: {
      network: 'youtube',
      remoteId: 'vid-1',
      publishAt: PUBLISH_AT,
      syncedVersion: 1,
      status: 'scheduled',
      ...native,
    },
    ...overrides,
  };
}

describe('nextEventAtOf for an alarm account', () => {
  it('wakes at the publish time when there is nothing else pending', () => {
    expect(nextEventAtOf(alarmAccount(), SLOT_AT, NOW)).toEqual(new Date(SLOT_AT));
  });

  it('takes the later of slot_at and the retry floor', () => {
    expect(nextEventAtOf(alarmAccount(), SLOT_AT, NOW, { publishNotBefore: '2026-12-11T18:20:00.000Z' })).toEqual(
      new Date('2026-12-11T18:20:00.000Z'),
    );
    expect(nextEventAtOf(alarmAccount(), SLOT_AT, NOW, { publishNotBefore: '2026-12-11T17:00:00.000Z' })).toEqual(
      new Date(SLOT_AT),
    );
  });

  it('uses the retry floor alone when the slot has no time', () => {
    expect(nextEventAtOf(alarmAccount(), null, NOW, { publishNotBefore: '2026-12-11T18:20:00.000Z' })).toEqual(
      new Date('2026-12-11T18:20:00.000Z'),
    );
    expect(nextEventAtOf(alarmAccount(), null, NOW)).toBeNull();
  });

  it('keeps a retry that comes before the publish time', () => {
    const outcome = alarmAccount({ retryAt: '2026-12-11T17:30:00.000Z' });
    expect(nextEventAtOf(outcome, SLOT_AT, NOW)).toEqual(new Date('2026-12-11T17:30:00.000Z'));
  });

  it('wakes for the next processing check of a parked container', () => {
    const remote: PendingRemote = { id: 'container-1', checks: 3, firstCheckAt: NOW.toISOString() };
    const outcome = alarmAccount({ pendingRemote: remote });
    expect(nextEventAtOf(outcome, SLOT_AT, NOW)).toEqual(new Date('2026-12-11T12:01:00.000Z'));
  });

  it('wakes soon for an upload that has to resume', () => {
    const uploadState: YouTubeUploadState = {
      kind: 'youtube',
      v: 1,
      restarts: 0,
      sessionUri: 'https://upload.example/session',
      offset: 0,
      total: 10,
    };
    const outcome = alarmAccount({ uploadState });
    expect(nextEventAtOf(outcome, SLOT_AT, NOW)).toEqual(new Date('2026-12-11T12:00:05.000Z'));
  });

  it('has no event left for a terminal failure', () => {
    const failed = alarmAccount({ status: 'failed', code: 'publish_rejected', requiresUser: true, attempts: 1 });
    expect(nextEventAtOf(failed, SLOT_AT, NOW)).toBeNull();
    expect(nextEventAtOf(alarmAccount({ status: 'published' }), SLOT_AT, NOW)).toBeNull();
  });
});

describe('nextEventAtOf for a native account', () => {
  it('checks access 15 minutes before the publish time first', () => {
    expect(nextEventAtOf(nativeAccount(), SLOT_AT, NOW)).toEqual(new Date('2026-12-11T17:45:00.000Z'));
  });

  it('confirms 5 minutes after the publish time once the access check has passed', () => {
    const afterAccessCheck = new Date('2026-12-11T17:50:00.000Z');
    expect(nextEventAtOf(nativeAccount(), SLOT_AT, afterAccessCheck)).toEqual(
      new Date('2026-12-11T18:05:00.000Z'),
    );
  });

  it('backs the confirm off and stops after the third check', () => {
    const afterFirstCheck = new Date('2026-12-11T18:06:00.000Z');
    expect(nextEventAtOf(nativeAccount({ checks: 1 }), SLOT_AT, afterFirstCheck)).toEqual(
      new Date('2026-12-11T18:10:00.000Z'),
    );
    const afterThirdCheck = new Date('2026-12-11T18:30:00.000Z');
    expect(nextEventAtOf(nativeAccount({ checks: 3 }), SLOT_AT, afterThirdCheck)).toBeNull();
  });

  it('wakes now when the confirm check is already due', () => {
    const late = new Date('2026-12-11T18:20:00.000Z');
    expect(nextEventAtOf(nativeAccount(), SLOT_AT, late)).toEqual(late);
  });

  it('has nothing to wake for once the state left the scheduled step', () => {
    for (const status of ['out_of_sync', 'confirmed', 'cancelled', 'unknown'] as const) {
      expect(nextEventAtOf(nativeAccount({ status }), SLOT_AT, NOW)).toBeNull();
    }
  });
});

describe('nextEventAtOf for a native upload that has not run yet', () => {
  it('wakes now so the upload starts', () => {
    const planned = alarmAccount({ provider: 'fanvue' });
    expect(nextEventAtOf(planned, SLOT_AT, NOW, { nativeUpload: true })).toEqual(NOW);
  });

  it('keeps the publish time for an account that publishes through the alarm', () => {
    const photo = alarmAccount({ provider: 'facebook' });
    expect(nextEventAtOf(photo, SLOT_AT, NOW)).toEqual(new Date(SLOT_AT));
  });
});
