import { describe, expect, it } from 'vitest';
import {
  blankOutcome,
  exhaustOutcome,
  failOutcome,
  processingOutcome,
  publishOutcome,
  uploadPendingOutcome,
} from '@/lib/publisher/outcomes';
import { loadOutcomes, parseClaimedSlot } from '@/lib/publisher/types';
import type { AccountOutcome } from '@/lib/publisher/types';

const NOW = new Date('2026-12-11T12:00:00.000Z');

const NATIVE = {
  network: 'youtube',
  remoteId: 'vid-1',
  publishAt: '2026-12-11T18:00:00.000Z',
  syncedVersion: 3,
  status: 'scheduled',
  remoteUrl: 'https://youtu.be/vid-1',
  checks: 1,
};

function nativeOutcome(): AccountOutcome {
  return {
    ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 2),
    native: { ...NATIVE, network: 'youtube', status: 'scheduled' },
    nextEventAt: '2026-12-11T17:45:00.000Z',
  };
}

function roundTrip(outcome: AccountOutcome): AccountOutcome {
  const [loaded] = loadOutcomes(JSON.parse(JSON.stringify([outcome])) as unknown);
  if (loaded === undefined) throw new Error('the outcome did not survive the round trip');
  return loaded;
}

describe('a native outcome round trip', () => {
  it('keeps the native state and the next event through the database shape', () => {
    const loaded = roundTrip(nativeOutcome());
    expect(loaded.native).toEqual(NATIVE);
    expect(loaded.nextEventAt).toBe('2026-12-11T17:45:00.000Z');
  });

  it('keeps them when the claim row is parsed', () => {
    const slot = parseClaimedSlot({
      id: 'slot-1',
      slot_at: '2026-12-11T18:00:00.000Z',
      publish_outcomes: [nativeOutcome()],
      schedules: { id: 'sch-1', providers: ['youtube'], youtube_account_ids: ['yt-1'] },
    });
    expect(slot.outcomes[0]?.native).toEqual(NATIVE);
    expect(slot.outcomes[0]?.nextEventAt).toBe('2026-12-11T17:45:00.000Z');
  });

  it('drops a native state it cannot read and a next event that is not a time', () => {
    const [loaded] = loadOutcomes([
      { provider: 'youtube', accountId: 'yt-1', video: 'clip.mp4', status: 'retrying', native: { network: 'youtube' }, nextEventAt: 'soon' },
    ]);
    expect(loaded).not.toHaveProperty('native');
    expect(loaded).not.toHaveProperty('nextEventAt');
  });
});

describe('outcome helpers that change the status keep the native record', () => {
  it('keeps it when the account fails', () => {
    const outcome = nativeOutcome();
    failOutcome(outcome, 'network said no', 'transient', NOW);
    expect(outcome.native).toEqual(NATIVE);
    expect(outcome.nextEventAt).toBe('2026-12-11T17:45:00.000Z');
  });

  it('keeps it when the retries are exhausted', () => {
    const outcome = nativeOutcome();
    exhaustOutcome(outcome);
    expect(outcome.native).toEqual(NATIVE);
  });

  it('keeps it while a container is still processing', () => {
    const outcome = nativeOutcome();
    processingOutcome(outcome, { id: 'container-1', checks: 1, firstCheckAt: NOW.toISOString() }, NOW);
    expect(outcome.native).toEqual(NATIVE);
  });

  it('keeps it while an upload resumes', () => {
    const outcome = nativeOutcome();
    uploadPendingOutcome(
      outcome,
      { kind: 'youtube', v: 1, restarts: 0, sessionUri: 'https://upload.example/session', offset: 0, total: 10 },
      NOW,
    );
    expect(outcome.native).toEqual(NATIVE);
  });

  it('keeps it when the account reports the network post', () => {
    const outcome = nativeOutcome();
    publishOutcome(outcome, { permalink: 'https://youtu.be/vid-1' });
    expect(outcome.native).toEqual(NATIVE);
    expect(outcome.permalink).toBe('https://youtu.be/vid-1');
  });
});
