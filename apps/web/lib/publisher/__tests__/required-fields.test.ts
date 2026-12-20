import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadPersonaBoundAccounts,
  publishScheduleFromRow,
  validateRequiredPublishFields,
  validateStoredPublishSlot,
} from '@/lib/publisher/required-fields';
import { emptyAccountIds, makeSchedule } from './helpers';

const slot = {
  title: 'Porto in one minute',
  description: 'A short guide to Porto',
  media_kind: 'upload',
  media_ref: 'upload-1',
  youtube_tags: null,
  youtube_privacy: null,
};

const scheduleRow = {
  id: 'sched-1',
  user_id: 'user-1',
  persona_id: null,
  providers: ['youtube'],
  youtube_account_ids: ['UC1'],
  pinterest_board_id: null,
};

function boundClient(rows: unknown[], error: unknown = null): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: async () => ({ data: rows, error }),
    maybeSingle: async () => ({ data: null, error }),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve({ data: rows, error }).then(resolve, reject),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe('publishScheduleFromRow', () => {
  it('reads providers, account columns and the pinterest board from a schedule row', () => {
    const schedule = publishScheduleFromRow({
      ...scheduleRow,
      persona_id: 'persona-1',
      providers: ['youtube', 'pinterest'],
      pinterest_account_ids: ['pin-1', ''],
      pinterest_board_id: 'board-1',
    });
    expect(schedule.personaId).toBe('persona-1');
    expect(schedule.providers).toEqual(['youtube', 'pinterest']);
    expect(schedule.accountIds.youtube).toEqual(['UC1']);
    expect(schedule.accountIds.pinterest).toEqual(['pin-1']);
    expect(schedule.pinterestBoardId).toBe('board-1');
  });

  it('treats a missing row as an empty schedule that validation rejects', () => {
    const schedule = publishScheduleFromRow(null);
    expect(schedule.providers).toEqual([]);
    expect(() =>
      validateRequiredPublishFields({ schedule, title: 'T', description: 'D', boundAccounts: null }),
    ).toThrow('at least one publish provider is required');
  });
});

describe('validateRequiredPublishFields', () => {
  it.each([
    ['a blank description', { description: '   ' }, 'slot has no video description'],
    ['no providers', { schedule: makeSchedule({ providers: [] }) }, 'at least one publish provider is required'],
    [
      'a provider without accounts',
      { schedule: makeSchedule({ accountIds: emptyAccountIds() }) },
      'youtube publish requires at least one account id',
    ],
    ['a youtube title deriving zero tags', { title: '!!!' }, 'youtube publish requires at least one tag'],
    [
      'pinterest without a board',
      {
        schedule: makeSchedule({
          providers: ['pinterest'],
          accountIds: { ...emptyAccountIds(), pinterest: ['pin-1'] },
          pinterestBoardId: null,
        }),
      },
      'pinterest publish requires a board id',
    ],
    [
      'an account not bound to the persona',
      { boundAccounts: { youtube: ['UC-other'] } },
      'is not bound to persona',
    ],
    ['missing media', { requireMedia: true, mediaKind: null, mediaRef: null }, 'media is required'],
    ['media without a reference', { requireMedia: true, mediaKind: 'upload', mediaRef: '' }, 'media is required'],
  ])('rejects %s immediately', (_label, overrides, message) => {
    expect(() =>
      validateRequiredPublishFields({
        schedule: makeSchedule({ accountIds: { ...emptyAccountIds(), youtube: ['yt-1'] } }),
        title: 'Porto in one minute',
        description: 'A short guide',
        boundAccounts: { youtube: ['yt-1'] },
        ...overrides,
      }),
    ).toThrow(message);
  });

  it('accepts a complete plan with media', () => {
    expect(() =>
      validateRequiredPublishFields({
        schedule: makeSchedule(),
        title: 'Porto in one minute',
        description: 'A short guide',
        boundAccounts: { youtube: ['yt-1'] },
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
      }),
    ).not.toThrow();
  });
});

describe('validateStoredPublishSlot', () => {
  it('rejects a legacy slot with no description', async () => {
    await expect(
      validateStoredPublishSlot(boundClient([]), { ...slot, description: null }, scheduleRow),
    ).rejects.toThrow('slot has no video description');
  });

  it('checks persona binding when the schedule has a persona', async () => {
    const client = boundClient([{ provider: 'youtube', provider_account_id: 'UC-other' }]);
    await expect(
      validateStoredPublishSlot(client, slot, { ...scheduleRow, persona_id: 'persona-1' }),
    ).rejects.toThrow('is not bound to persona persona-1');
  });

  it('accepts a complete stored slot', async () => {
    await expect(validateStoredPublishSlot(boundClient([]), slot, scheduleRow)).resolves.toBeUndefined();
  });
});

describe('loadPersonaBoundAccounts', () => {
  it('groups bound accounts by provider and skips blank rows', async () => {
    const client = boundClient([
      { provider: 'youtube', provider_account_id: 'UC1' },
      { provider: 'youtube', provider_account_id: '' },
      { provider: 'bluesky', provider_account_id: 'did:1' },
    ]);
    await expect(loadPersonaBoundAccounts(client, 'persona-1')).resolves.toEqual({
      youtube: ['UC1'],
      bluesky: ['did:1'],
    });
  });

  it('throws when the bound accounts read fails', async () => {
    await expect(loadPersonaBoundAccounts(boundClient([], { message: 'db down' }), 'persona-1')).rejects.toThrow(
      'Failed to list persona default accounts: db down',
    );
  });
});
