import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadPersonaBoundAccounts,
  publishScheduleFromRow,
  validateRequiredPublishFields,
  validateStoredPublishSlot,
} from '@/lib/publisher/required-fields';
import { emptyAccountIds, makeSchedule } from './helpers';

const { headStorageObject } = vi.hoisted(() => ({ headStorageObject: vi.fn() }));

vi.mock('@/lib/publisher/store', () => ({
  createPublisherStore: () => ({ headStorageObject }),
}));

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
    eq: async () => ({ data: rows, error }),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

function wordpressClient(rows: unknown[], error: unknown = null): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: async () => ({ data: rows, error }),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

const wordpressSlot = {
  title: 'WordPress image',
  description: 'Stored image slot',
  media_kind: 'image',
  media_ref: 'scheduled-media/user-1/photo.jpg',
  media_content_type: 'image/jpeg',
  youtube_tags: null,
  youtube_privacy: null,
};

const wordpressScheduleRow = {
  id: 'sched-wp',
  user_id: 'user-1',
  persona_id: null,
  providers: ['wordpress'],
  wordpress_account_ids: ['https://example.com:1'],
  pinterest_board_id: null,
};

beforeEach(() => {
  headStorageObject.mockReset();
});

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

  it('reads the real stored image size before checking WordPress limits', async () => {
    headStorageObject.mockResolvedValue({ sizeBytes: 1024 });
    const client = wordpressClient([
      {
        provider_account_id: 'https://example.com:1',
        account_metadata: { limits: { maxUploadBytes: 2 * 1024 * 1024 } },
      },
    ]);
    await expect(validateStoredPublishSlot(client, wordpressSlot, wordpressScheduleRow)).resolves.toBeUndefined();
    expect(headStorageObject).toHaveBeenCalledWith('uploads', 'scheduled-media/user-1/photo.jpg');

    headStorageObject.mockResolvedValue({ sizeBytes: 3 * 1024 * 1024 });
    await expect(validateStoredPublishSlot(client, wordpressSlot, wordpressScheduleRow)).rejects.toThrow(
      /image exceeds the WordPress upload limit of 2 MB/,
    );
  });

  it('fails closed for a stored WordPress image missing from storage or with an invalid path', async () => {
    const client = wordpressClient([{ provider_account_id: 'https://example.com:1', account_metadata: null }]);

    headStorageObject.mockResolvedValue(null);
    await expect(validateStoredPublishSlot(client, wordpressSlot, wordpressScheduleRow)).rejects.toThrow(
      /could not be verified in storage/,
    );

    headStorageObject.mockResolvedValue({ sizeBytes: 0 });
    await expect(validateStoredPublishSlot(client, wordpressSlot, wordpressScheduleRow)).rejects.toThrow(
      /could not be verified in storage/,
    );

    headStorageObject.mockReset();
    await expect(
      validateStoredPublishSlot(client, { ...wordpressSlot, media_content_type: '' }, wordpressScheduleRow),
    ).rejects.toThrow(/content type is missing/);
    await expect(
      validateStoredPublishSlot(client, { ...wordpressSlot, media_ref: 'scheduled-media/other/photo.jpg' }, wordpressScheduleRow),
    ).rejects.toThrow(/storage path is invalid/);
    await expect(
      validateStoredPublishSlot(
        client,
        { ...wordpressSlot, media_ref: 'scheduled-media/user-1/../other/photo.jpg' },
        wordpressScheduleRow,
      ),
    ).rejects.toThrow(/storage path is invalid/);
    await expect(
      validateStoredPublishSlot(client, { ...wordpressSlot, media_ref: 'scheduled-media/user-1//photo.jpg' }, wordpressScheduleRow),
    ).rejects.toThrow(/storage path is invalid/);
    await expect(
      validateStoredPublishSlot(client, wordpressSlot, { ...wordpressScheduleRow, user_id: null }),
    ).rejects.toThrow(/storage path is invalid/);
    expect(headStorageObject).not.toHaveBeenCalled();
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


describe('validateRequiredPublishFields text-only Blogger', () => {
  const bloggerSchedule = () =>
    makeSchedule({ providers: ['blogger'], accountIds: { ...emptyAccountIds(), blogger: ['blog-1'] } });
  const base = {
    schedule: bloggerSchedule(),
    title: 'Porto notes',
    description: '<p>A note</p>',
    boundAccounts: { blogger: ['blog-1'] },
  };

  it('accepts a stored text slot for Blogger', () => {
    expect(() =>
      validateRequiredPublishFields({ ...base, mediaKind: 'text', mediaRef: null, requireMedia: true }),
    ).not.toThrow();
  });

  it.each([
    ['an upload', { mediaKind: 'upload', mediaRef: 'upload-1', requireMedia: true }, 'blogger publish text only: remove the media upload'],
    ['an image', { mediaKind: 'image', mediaRef: 'scheduled-media/u/a.png', requireMedia: true }, 'blogger publish text only: remove the media upload'],
    ['no media', { mediaKind: null, mediaRef: null, requireMedia: true }, 'text media is required to publish to blogger'],
    ['no media without requireMedia', { mediaKind: null, mediaRef: null }, 'text media is required to publish to blogger'],
  ])('rejects %s', (_label, overrides, message) => {
    expect(() => validateRequiredPublishFields({ ...base, ...overrides })).toThrow(message);
  });

  it('accepts a stored text slot row for Blogger', async () => {
    const client = boundClient([{ provider: 'blogger', provider_account_id: 'blog-1' }]);
    await expect(
      validateStoredPublishSlot(
        client,
        { ...slot, media_kind: 'text', media_ref: null },
        {
          ...scheduleRow,
          persona_id: 'persona-1',
          providers: ['blogger'],
          blogger_account_ids: ['blog-1'],
        },
      ),
    ).resolves.toBeUndefined();
  });

  it('rejects text media on a media provider and mixing text-only with media providers', () => {
    expect(() =>
      validateRequiredPublishFields({
        schedule: makeSchedule(),
        title: 'Porto',
        description: 'copy',
        boundAccounts: { youtube: ['yt-1'] },
        mediaKind: 'text',
        mediaRef: null,
        requireMedia: true,
      }),
    ).toThrow('youtube require a video or image upload: text-only posts are not accepted');
    const mixed = makeSchedule({
      providers: ['blogger', 'youtube'],
      accountIds: { ...emptyAccountIds(), blogger: ['blog-1'], youtube: ['yt-1'] },
    });
    expect(() =>
      validateRequiredPublishFields({
        schedule: mixed,
        title: 'Porto',
        description: 'copy',
        boundAccounts: { blogger: ['blog-1'], youtube: ['yt-1'] },
        mediaKind: 'text',
        mediaRef: null,
        requireMedia: true,
      }),
    ).toThrow('cannot mix text-only providers (blogger) with media providers (youtube) in one slot');
  });
});
