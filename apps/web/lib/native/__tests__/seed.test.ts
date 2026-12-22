import { describe, expect, it } from 'vitest';
import {
  isSeededOutcome,
  seedSlotOutcomes,
  settleSeededOutcomes,
  type OutcomeRow,
  type SeedAccount,
  type SeedableSlot,
} from '@/lib/native/seed';
import type { AccountOutcome } from '@/lib/publisher/types';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const SLOT_AT = new Date(NOW.getTime() + 3 * DAY_MS).toISOString();

function slot(overrides: Partial<SeedableSlot> = {}): SeedableSlot {
  return {
    status: 'ready',
    slotAt: SLOT_AT,
    mediaKind: 'upload',
    mediaStored: true,
    outcomes: [],
    ...overrides,
  };
}

function outcome(overrides: Partial<OutcomeRow>): OutcomeRow {
  return {
    provider: 'youtube',
    accountId: 'yt-1',
    video: 'upload-1.mp4',
    status: 'retrying',
    ...overrides,
  };
}

const YOUTUBE: SeedAccount = { provider: 'youtube', accountId: 'yt-1' };
const INSTAGRAM: SeedAccount = { provider: 'instagram', accountId: 'ig-1' };

function placeholder(provider: string, accountId: string, nextEventAt: string | null = null): AccountOutcome {
  return {
    provider,
    accountId,
    video: '',
    status: 'scheduled_pending',
    attempts: 0,
    code: null,
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
    ...(nextEventAt === null ? {} : { nextEventAt }),
  };
}

function seed(accounts: SeedAccount[], overrides: Partial<SeedableSlot> = {}, now: Date = NOW) {
  return seedSlotOutcomes({ slot: slot(overrides), accounts, now });
}

describe('seedSlotOutcomes', () => {
  it('writes a pending outcome that wakes the slot now for the upload step', () => {
    const result = seed([YOUTUBE]);

    expect(result.seeded).toEqual(['youtube:yt-1']);
    expect(result.placeholders).toEqual([placeholder('youtube', 'yt-1', NOW.toISOString())]);
    expect(isSeededOutcome(result.placeholders[0] as AccountOutcome)).toBe(true);
  });

  it('does not wake a site-held YouTube post for an early upload', () => {
    const result = seed([YOUTUBE], { scheduleMode: 'site' });
    expect(result.placeholders).toEqual([placeholder('youtube', 'yt-1')]);
    expect(result.placeholders[0]).not.toHaveProperty('nextEventAt');
  });

  it('writes a pending outcome for the alarm account of a mixed post too', () => {
    const result = seed([YOUTUBE, INSTAGRAM]);

    expect(result.seeded).toEqual(['youtube:yt-1', 'instagram:ig-1']);
    expect(result.placeholders).toEqual([
      placeholder('youtube', 'yt-1', NOW.toISOString()),
      placeholder('instagram', 'ig-1'),
    ]);
  });

  it('leaves the publish time to the slot floor for an account the network cannot schedule ahead', () => {
    const pinned = seed([INSTAGRAM]);

    expect(pinned.seeded).toEqual(['instagram:ig-1']);
    expect(pinned.placeholders[0]).not.toHaveProperty('nextEventAt');
    expect(seed([YOUTUBE], { mediaKind: 'image' }).placeholders.map((item) => item.provider)).toEqual(['youtube']);
    expect(
      seed([{ provider: 'facebook', accountId: 'fb-1' }], { mediaKind: 'image' }).placeholders[0],
    ).not.toHaveProperty('nextEventAt');
    expect(
      seed([{ provider: 'fanvue', accountId: 'fv-1' }], {
        slotAt: new Date(NOW.getTime() + 400 * DAY_MS).toISOString(),
      }).placeholders[0],
    ).not.toHaveProperty('nextEventAt');
  });

  it('seeds nothing for a post that waits for approval', () => {
    for (const status of ['awaiting_approval', 'publishing', 'pending', 'failed', null]) {
      const result = seed([YOUTUBE, INSTAGRAM], { status });

      expect(result.seeded).toEqual([]);
      expect(result.placeholders).toEqual([]);
    }
  });

  it('seeds nothing until the media is stored', () => {
    expect(seed([YOUTUBE, INSTAGRAM], { mediaStored: false }).seeded).toEqual([]);
  });

  it('never resets an account that is already scheduled on the network', () => {
    const scheduled = outcome({
      status: 'scheduled',
      native: { network: 'youtube', remoteId: 'vid-1', publishAt: SLOT_AT, syncedVersion: 1, status: 'scheduled' },
      nextEventAt: '2026-12-14T11:45:00.000Z',
    });

    expect(seed([YOUTUBE], { outcomes: [scheduled] }).seeded).toEqual([]);
  });

  it('never resets an account that already published', () => {
    expect(seed([YOUTUBE], { outcomes: [outcome({ status: 'published' })] }).seeded).toEqual([]);
  });

  it('keeps the placeholder of the first call when it runs again later', () => {
    const first = seed([YOUTUBE, INSTAGRAM]);
    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    const second = seed([YOUTUBE, INSTAGRAM], { outcomes: first.placeholders }, later);

    expect(second.seeded).toEqual([]);
    expect(second.placeholders).toEqual([]);
  });

  it('seeds an account that already carries a real outcome only once', () => {
    const instagram = outcome({ provider: 'instagram', accountId: 'ig-1', video: 'image.jpg' });

    const result = seed([YOUTUBE, INSTAGRAM], { outcomes: [instagram] });

    expect(result.seeded).toEqual(['youtube:yt-1']);
    expect(result.placeholders).toHaveLength(1);
  });

  it('reads outcomes it cannot make sense of without failing', () => {
    const stored = [outcome({ provider: 'instagram', accountId: 'ig-1' }), 'not-an-outcome', { provider: 7 }];

    expect(seed([YOUTUBE, INSTAGRAM], { outcomes: stored }).seeded).toEqual(['youtube:yt-1']);
  });});

describe('settleSeededOutcomes', () => {
  function seededRow(provider: string, accountId: string, nextEventAt?: string): OutcomeRow {
    return outcome({ provider, accountId, video: '', status: 'scheduled_pending', ...(nextEventAt === undefined ? {} : { nextEventAt }) });
  }

  it('removes the placeholder of an account whose attempt starts', () => {
    const published = outcome({ provider: 'youtube', accountId: 'yt-2', status: 'published' });
    const outcomes = [seededRow('youtube', 'yt-1', NOW.toISOString()), published];

    expect(settleSeededOutcomes(outcomes, 'youtube', new Set(['yt-1']))).toBe(true);
    expect(outcomes).toEqual([published]);
  });

  it('leaves the upload step to the publish time when the account is not due', () => {
    const outcomes = [seededRow('youtube', 'yt-1', NOW.toISOString())];

    expect(settleSeededOutcomes(outcomes, 'youtube', new Set())).toBe(true);
    expect(outcomes).toEqual([seededRow('youtube', 'yt-1')]);
  });

  it('keeps an alarm placeholder until its own account starts, because it carries no next event', () => {
    const outcomes = [seededRow('instagram', 'ig-1')];

    expect(settleSeededOutcomes(outcomes, 'instagram', new Set())).toBe(false);
    expect(outcomes).toEqual([seededRow('instagram', 'ig-1')]);
  });

  it('reports no change when the provider carries no placeholder', () => {
    const outcomes = [outcome({})];

    expect(settleSeededOutcomes(outcomes, 'youtube', new Set())).toBe(false);
    expect(outcomes).toHaveLength(1);
  });
});
