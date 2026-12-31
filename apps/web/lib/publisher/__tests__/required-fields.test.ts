import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadPersonaBoundAccounts,
  planMediaFromFields,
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
  media_ref: '22222222-2222-4222-8222-222222222222',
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

const UPLOAD_FACTS = { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 12 };

function boundClient(
  rows: unknown[],
  error: unknown = null,
  uploadFacts: Record<string, unknown> | null = UPLOAD_FACTS,
): SupabaseClient {
  const chainFor = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: async () => ({ data: rows, error }),
      maybeSingle: async () => ({
        data: table === 'video_uploads' ? uploadFacts : null,
        error,
      }),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: rows, error }).then(resolve, reject),
    };
    return chain;
  };
  return { from: (table: string) => chainFor(table) } as unknown as SupabaseClient;
}

describe('planMediaFromFields', () => {
  it('keeps an unrecognised media kind visible to media validation instead of skipping it', () => {
    expect(
      planMediaFromFields({ mediaKind: 'hologram', mediaRef: 'ref-1', mediaContentType: null, mediaSizeBytes: 12 }),
    ).toEqual({ kind: null, contentType: null, sizeBytes: 12 });
    expect(
      planMediaFromFields({ mediaKind: null, mediaRef: null, mediaContentType: null, mediaSizeBytes: null }),
    ).toBeNull();
  });
});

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

  it('accepts a Hashnode JPEG/PNG cover image upload and rejects Hashnode video or a missing title', () => {
    const schedule = makeSchedule({
      providers: ['hashnode'],
      accountIds: { ...emptyAccountIds(), hashnode: ['pub-1'] },
    });
    const base = {
      schedule,
      title: 'Hello Hashnode',
      description: 'Body text',
      boundAccounts: { hashnode: ['pub-1'] },
      mediaKind: 'image',
      mediaRef: 'image-ref',
      mediaContentType: 'image/png',
      mediaSizeBytes: 1024,
      requireMedia: true,
    };
    expect(() => validateRequiredPublishFields(base)).not.toThrow();
    expect(() => validateRequiredPublishFields({ ...base, title: '   ' })).toThrow(
      'hashnode publish requires a non-empty title',
    );
    expect(() =>
      validateRequiredPublishFields({
        ...base,
        mediaKind: 'upload',
        mediaContentType: 'video/mp4',
      }),
    ).toThrow('hashnode cannot publish video media');
    expect(() =>
      validateRequiredPublishFields({
        ...base,
        mediaKind: 'image',
        mediaContentType: 'video/mp4',
      }),
    ).toThrow('hashnode publish media content type does not match its media kind');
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
        mediaContentType: 'video/mp4',
        mediaSizeBytes: 12,
        requireMedia: true,
      }),
    ).not.toThrow();
  });

  it('accepts a video-kind slot without a stored content type', () => {
    expect(() =>
      validateRequiredPublishFields({
        schedule: makeSchedule(),
        title: 'Porto in one minute',
        description: 'A short guide',
        boundAccounts: { youtube: ['yt-1'] },
        mediaKind: 'video',
        mediaRef: 'legacy/path.mp4',
        mediaContentType: null,
        mediaSizeBytes: null,
      }),
    ).not.toThrow();
  });

  it('rejects upload media without a content type, whether null or omitted', () => {
    const base = {
      schedule: makeSchedule(),
      title: 'Porto in one minute',
      description: 'A short guide',
      boundAccounts: { youtube: ['yt-1'] },
      mediaKind: 'upload',
      mediaRef: 'upload-1',
      mediaSizeBytes: 12,
      requireMedia: true,
    };
    expect(() => validateRequiredPublishFields({ ...base, mediaContentType: null })).toThrow(
      'youtube publish media is missing its kind or content type',
    );
    expect(() => validateRequiredPublishFields(base)).toThrow(
      'youtube publish media is missing its kind or content type',
    );
  });

  it('accepts legacy upload media whose size is unknown while still enforcing known sizes', () => {
    const base = {
      schedule: makeSchedule(),
      title: 'Porto in one minute',
      description: 'A short guide',
      boundAccounts: { youtube: ['yt-1'] },
      mediaKind: 'upload',
      mediaRef: 'upload-1',
      mediaContentType: 'video/mp4',
      requireMedia: true,
    };
    expect(() => validateRequiredPublishFields({ ...base, mediaSizeBytes: null })).not.toThrow();
    expect(() => validateRequiredPublishFields({ ...base, mediaSizeBytes: 0 })).toThrow(
      'youtube publish media size is invalid',
    );
    expect(() =>
      validateRequiredPublishFields({
        ...base,
        mediaSizeBytes: 11,
        accountLimits: { 'youtube:yt-1': { maxTextChars: null, maxImageBytes: 1024, maxVideoBytes: 10 } },
      }),
    ).toThrow(/exceeds the .* MB limit for account yt-1/);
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

  it('accepts a legacy stored upload slot whose row has no size or detected content type', async () => {
    const legacyFacts = { declared_content_type: 'video/mp4', detected_content_type: '', size_bytes: null };
    await expect(
      validateStoredPublishSlot(boundClient([], null, legacyFacts), slot, scheduleRow),
    ).resolves.toBeUndefined();
  });

  it('accepts a legacy stored upload slot with a path reference and a stored content type', async () => {
    await expect(
      validateStoredPublishSlot(
        boundClient([], null, null),
        { ...slot, media_ref: 'e2e-native/slot-1.mp4', media_content_type: 'video/mp4' },
        scheduleRow,
      ),
    ).resolves.toBeUndefined();
  });

  it('rejects a stored upload slot whose upload facts are missing', async () => {
    await expect(validateStoredPublishSlot(boundClient([], null, null), slot, scheduleRow)).rejects.toThrow(
      'slot upload media facts are missing',
    );
    await expect(
      validateStoredPublishSlot(
        boundClient([], null, { declared_content_type: null, detected_content_type: null, size_bytes: null }),
        slot,
        scheduleRow,
      ),
    ).rejects.toThrow();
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

describe('Mastodon required fields and stored slot validation', () => {
  const mastodonSchedule = makeSchedule({
    providers: ['mastodon'],
    accountIds: { ...emptyAccountIds(), mastodon: ['mastodon.social:1'] },
  });
  const mastodonLimits = {
    'mastodon.social:1': {
      maxCharacters: 800,
      charactersReservedPerUrl: 23,
      maxMediaAttachments: 4,
      imageSizeLimit: 1024 * 1024,
      videoSizeLimit: 4 * 1024 * 1024,
      descriptionLimit: 1500,
      supportedMimeTypes: ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'],
    },
  };

  function mastodonClient(options: {
    accounts?: unknown[];
    upload?: unknown;
    uploadError?: unknown;
    bound?: unknown[];
  } = {}): SupabaseClient {
    const from = (table: string) => {
      if (table === 'video_uploads') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: options.upload ?? null, error: options.uploadError ?? null }),
        };
        return chain;
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        in: async () => ({
          data: options.accounts ?? [{ provider_account_id: 'mastodon.social:1', account_metadata: {} }],
          error: null,
        }),
        then: (resolve: (value: { data: unknown; error: unknown }) => unknown) =>
          Promise.resolve({ data: options.bound ?? [], error: null }).then(resolve),
      };
      return chain;
    };
    return { from } as unknown as SupabaseClient;
  }

  function ownedUploadClient(uploads: Array<Record<string, unknown>>): SupabaseClient {
    const from = (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return chain;
        },
        in: async () => ({
          data: [{ provider_account_id: 'mastodon.social:1', account_metadata: {} }],
          error: null,
        }),
        maybeSingle: async () => {
          if (table !== 'video_uploads') return { data: null, error: null };
          const row = uploads.find((upload) => filters.every(([column, value]) => upload[column] === value));
          return { data: row ?? null, error: null };
        },
        then: (resolve: (value: { data: unknown; error: unknown }) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
      };
      return chain;
    };
    return { from } as unknown as SupabaseClient;
  }

  async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
      return 'resolved';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  const mastodonSlot = {
    ...slot,
    media_content_type: 'video/mp4',
  };
  const mastodonRow = {
    id: 'sched-1',
    user_id: 'user-1',
    persona_id: null,
    providers: ['mastodon'],
    mastodon_account_ids: ['mastodon.social:1'],
    pinterest_board_id: null,
  };

  it('validates Mastodon copy against the per-account limit, never truncating', () => {
    expect(() =>
      validateRequiredPublishFields({
        schedule: mastodonSchedule,
        title: 'Title',
        description: 'x'.repeat(800),
        boundAccounts: null,
        mastodonLimits: { 'mastodon.social:1': { maxCharacters: 800, charactersReservedPerUrl: 23 } },
      }),
    ).not.toThrow();
    expect(() =>
      validateRequiredPublishFields({
        schedule: mastodonSchedule,
        title: 'Title',
        description: 'x'.repeat(801),
        boundAccounts: null,
        mastodonLimits: { 'mastodon.social:1': { maxCharacters: 800, charactersReservedPerUrl: 23 } },
      }),
    ).toThrow('mastodon publish description exceeds the 800-character limit for account mastodon.social:1');
  });

  it('validates media type and size against the account limits when both are present', () => {
    const fields = {
      schedule: mastodonSchedule,
      title: 'Title',
      description: 'short',
      boundAccounts: null,
      mastodonAccountLimits: mastodonLimits,
    };
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        mediaContentType: 'video/mp4',
        mediaSizeBytes: 2048,
      }),
    ).not.toThrow();
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        mediaContentType: 'video/mp4',
        mediaSizeBytes: 5 * 1024 * 1024,
      }),
    ).toThrow(/accepts video files up to 4 MB/);
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        mediaContentType: 'image/gif',
        mediaSizeBytes: 10,
      }),
    ).toThrow(/Mastodon accepts a JPEG or PNG image/);
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        mediaContentType: null,
        mediaSizeBytes: 2048,
      }),
    ).toThrow('mastodon publish media type or size could not be confirmed');
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        mediaContentType: 'video/mp4',
        mediaSizeBytes: null,
      }),
    ).toThrow('mastodon publish media type or size could not be confirmed');
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
      }),
    ).toThrow('mastodon publish media type or size could not be confirmed');
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        mediaContentType: 'video/mp4',
      }),
    ).toThrow('mastodon publish media type or size could not be confirmed');
    expect(() =>
      validateRequiredPublishFields({
        ...fields,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        mediaSizeBytes: 2048,
      }),
    ).toThrow('mastodon publish media type or size could not be confirmed');
  });

  it('accepts a stored Mastodon slot whose upload fits the instance limits', async () => {
    const client = mastodonClient({
      accounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: { max_characters: 800 } }],
      upload: { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 2048 },
    });
    await expect(validateStoredPublishSlot(client, mastodonSlot, mastodonRow)).resolves.toBeUndefined();
  });

  it('accepts a stored Mastodon slot whose upload belongs to the schedule owner', async () => {
    const client = ownedUploadClient([
      {
        id: slot.media_ref,
        user_id: 'user-1',
        declared_content_type: 'video/mp4',
        detected_content_type: 'video/mp4',
        size_bytes: 2048,
      },
    ]);
    await expect(validateStoredPublishSlot(client, mastodonSlot, mastodonRow)).resolves.toBeUndefined();
  });

  it('answers a cross-user upload id the same as an id that does not exist', async () => {
    const foreignClient = ownedUploadClient([
      {
        id: slot.media_ref,
        user_id: 'user-2',
        declared_content_type: 'video/mp4',
        detected_content_type: 'video/mp4',
        size_bytes: 2048,
      },
    ]);
    const missingClient = ownedUploadClient([]);
    const foreignMessage = await rejectionMessage(validateStoredPublishSlot(foreignClient, mastodonSlot, mastodonRow));
    const missingMessage = await rejectionMessage(validateStoredPublishSlot(missingClient, mastodonSlot, mastodonRow));
    expect(foreignMessage).toBe('mastodon publish media upload was not found');
    expect(foreignMessage).toBe(missingMessage);
  });

  it('refuses to read Mastodon upload facts when the schedule has no owner user', async () => {
    const client = mastodonClient({
      accounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: {} }],
      upload: { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 2048 },
    });
    await expect(
      validateStoredPublishSlot(client, mastodonSlot, {
        ...mastodonRow,
        user_id: null,
        mastodon_account_ids: [],
      }),
    ).rejects.toThrow('mastodon publish media upload requires an owner user id');
  });

  it('rejects a stored Mastodon slot over the instance text limit', async () => {
    const client = mastodonClient({
      accounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: { max_characters: 10 } }],
      upload: { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 10 },
    });
    await expect(validateStoredPublishSlot(client, { ...mastodonSlot, description: 'longer than ten' }, mastodonRow)).rejects.toThrow(
      'mastodon publish description exceeds the 10-character limit',
    );
  });

  it('rejects a stored Mastodon slot whose upload facts are missing or incomplete', async () => {
    await expect(validateStoredPublishSlot(mastodonClient(), mastodonSlot, mastodonRow)).rejects.toThrow(
      'mastodon publish media upload was not found',
    );
    await expect(
      validateStoredPublishSlot(
        mastodonClient({ upload: { declared_content_type: 'video/mp4', detected_content_type: null, size_bytes: null } }),
        mastodonSlot,
        mastodonRow,
      ),
    ).rejects.toThrow('mastodon publish media type or size could not be confirmed');
  });

  it('rejects a stored Mastodon slot whose upload exceeds the instance media limit', async () => {
    const client = mastodonClient({
      accounts: [
        {
          provider_account_id: 'mastodon.social:1',
          account_metadata: { video_size_limit: 1024, supported_mime_types: ['video/mp4'] },
        },
      ],
      upload: { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 2048 },
    });
    await expect(validateStoredPublishSlot(client, mastodonSlot, mastodonRow)).rejects.toThrow(
      /This Mastodon instance accepts video files up to 1024 bytes/,
    );
  });

  it('rejects a missing Mastodon media reference as required media', async () => {
    const client = mastodonClient({
      accounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: {} }],
    });
    await expect(validateStoredPublishSlot(client, { ...mastodonSlot, media_ref: '' }, mastodonRow)).rejects.toThrow(
      'media is required',
    );
  });

  it('fails closed when the stored Mastodon account limits row is missing', async () => {
    const client = mastodonClient({
      accounts: [],
      upload: { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 10 },
    });
    await expect(validateStoredPublishSlot(client, mastodonSlot, mastodonRow)).rejects.toThrow(
      'mastodon publish limits are unavailable for account mastodon.social:1',
    );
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
