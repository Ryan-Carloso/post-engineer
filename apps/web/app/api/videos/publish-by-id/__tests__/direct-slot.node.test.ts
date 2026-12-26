import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { ValidationError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import type { PublishUploadedInput } from '@/lib/videos/publish-uploaded';
import { VideoUploadError, type VideoUploadRow } from '@/lib/videos/signed-upload';
import { fakeUploadStorage, fakeUploadStore, type FakeStorage, type FakeStore } from '@/test/video-upload-fakes';
import { directSlotText, queueDirectPublish, type DirectSlotDeps } from '../direct-slot';

const USER = 'user-uuid-1';
const UPLOAD_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const SCHEDULE_ID = '55555555-5555-4555-8555-555555555555';
const SLOT_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-11T10:07:30.000Z');
const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

interface DbError {
  code?: string;
  message: string;
}

interface FakeDb {
  inserts: Array<{ table: string; row: Record<string, unknown> }>;
  deletes: Array<{ table: string; filters: Array<[string, unknown]> }>;
  client: DirectSlotDeps['supabase'];
}

function fakeDb(options: { scheduleError?: DbError; slotError?: DbError; deleteError?: DbError; mastodonAccounts?: unknown[] } = {}): FakeDb {
  const inserts: FakeDb['inserts'] = [];
  const deletes: FakeDb['deletes'] = [];
  const client = {
    from(table: string) {
      if (table === 'social_accounts') {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              in: async () => ({
                data: options.mastodonAccounts ?? [
                  { provider_account_id: 'mastodon.social:1', account_metadata: {} },
                  { provider_account_id: 'other.example:2', account_metadata: {} },
                ],
                error: null,
              }),
            };
            return chain;
          },
        };
      }
      return {
        select() {
          const chain: Record<string, unknown> = {
            eq: () => chain,
            in: async () => ({ data: [], error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
          };
          return chain;
        },
        insert(row: Record<string, unknown>) {
          inserts.push({ table, row });
          if (table === 'schedules') return Promise.resolve({ error: options.scheduleError ?? null });
          return {
            select: () => ({
              single: async () =>
                options.slotError === undefined ? { data: { id: SLOT_ID }, error: null } : { data: null, error: options.slotError },
            }),
          };
        },
        delete() {
          const filters: Array<[string, unknown]> = [];
          deletes.push({ table, filters });
          const chain = {
            eq(column: string, value: unknown) {
              filters.push([column, value]);
              return filters.length === 2 ? Promise.resolve({ error: options.deleteError ?? null }) : chain;
            },
          };
          return chain;
        },
      };
    },
  };
  return { inserts, deletes, client: client as unknown as DirectSlotDeps['supabase'] };
}

function uploadRow(overrides: Partial<VideoUploadRow> = {}): VideoUploadRow {
  return {
    id: UPLOAD_ID,
    user_id: USER,
    storage_path: `${USER}/direct-uploads/${UPLOAD_ID}.mp4`,
    declared_content_type: 'video/mp4',
    detected_content_type: 'video/mp4',
    size_bytes: MP4.length,
    status: 'ready',
    expires_at: new Date(NOW.getTime() + 60_000).toISOString(),
    created_at: NOW.toISOString(),
    consumed_at: null,
    ...overrides,
  };
}

function setup(options: { row?: Partial<VideoUploadRow>; bytes?: Buffer | null; db?: FakeDb; syncDispatch?: DirectSlotDeps['syncDispatch'] } = {}) {
  const store: FakeStore = fakeUploadStore([uploadRow(options.row)]);
  const storage: FakeStorage = fakeUploadStorage(options.bytes === undefined ? MP4 : options.bytes);
  const db = options.db ?? fakeDb();
  const syncDispatch = options.syncDispatch ?? vi.fn(async () => 'interval');
  const seedNative = vi.fn(async () => 'seeded');
  const deps: DirectSlotDeps = { supabase: db.client, store, storage, syncDispatch, seedNative, clock: () => NOW, newId: () => SCHEDULE_ID };
  return { deps, store, storage, db, syncDispatch, seedNative };
}

const instagram: PublishUploadedInput = {
  personaId: PERSONA_ID,
  uploadId: UPLOAD_ID,
  provider: 'instagram',
  accountIds: ['ig-1', 'ig-2'],
  caption: '  hello world ',
  firstComment: 'Link in bio',
};

const youtube: PublishUploadedInput = {
  personaId: PERSONA_ID,
  uploadId: UPLOAD_ID,
  provider: 'youtube',
  accountIds: ['chan-1'],
  title: ' My video ',
  description: 'About it',
  tags: ['one', 'two'],
  privacyStatus: 'unlisted',
  firstComment: 'First!',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('directSlotText', () => {
  it('keeps the description for title networks, the caption for caption networks and both for pinterest', () => {
    expect(directSlotText(youtube)).toEqual({ title: 'My video', description: 'About it' });
    expect(directSlotText(instagram)).toEqual({ title: null, description: 'hello world' });
    const pin = { ...instagram, provider: 'pinterest' as const, title: 'Pin', boardId: 'b1' };
    expect(directSlotText(pin)).toEqual({ title: 'Pin', description: 'hello world' });
    expect(directSlotText({ ...pin, description: 'Own text' })).toEqual({ title: 'Pin', description: 'Own text' });
  });
});

describe('queueDirectPublish', () => {
  it('stores an asap schedule and a ready slot due now, keeps the upload, and syncs its dispatch', async () => {
    const { deps, store, db, syncDispatch, storage } = setup();
    const slot = await queueDirectPublish(deps, USER, instagram, 'log-1');

    expect(slot).toEqual({ id: SLOT_ID, slotAt: NOW.toISOString(), status: 'ready' });
    expect(db.inserts.map((entry) => entry.table)).toEqual(['schedules', 'scheduled_posts']);
    expect(db.inserts[0]?.row).toMatchObject({
      id: SCHEDULE_ID,
      user_id: USER,
      persona_id: PERSONA_ID,
      providers: ['instagram'],
      instagram_account_ids: ['ig-1', 'ig-2'],
      youtube_account_ids: [],
      pinterest_board_id: null,
      posts_per_day: 1,
      times: ['10:07'],
      timezone: 'UTC',
      active: true,
      publish_mode: 'asap',
    });
    expect(db.inserts[1]?.row).toMatchObject({
      schedule_id: SCHEDULE_ID,
      user_id: USER,
      slot_at: NOW.toISOString(),
      status: 'ready',
      title: null,
      description: 'hello world',
      first_comment: 'Link in bio',
      youtube_tags: null,
      youtube_privacy: null,
      media_kind: 'upload',
      media_ref: UPLOAD_ID,
      media_content_type: 'video/mp4',
    });
    expect(store.rows.get(UPLOAD_ID)).toMatchObject({
      status: 'ready',
      expires_at: new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(storage.removed).toEqual([]);
    expect(syncDispatch).toHaveBeenCalledWith(SLOT_ID);
  });

  it('seeds the native upload step of the new slot before its alarm', async () => {
    const { deps, seedNative, syncDispatch } = setup();
    await queueDirectPublish(deps, USER, instagram, 'log-1');

    expect(seedNative).toHaveBeenCalledWith(SLOT_ID);
    expect(vi.mocked(seedNative).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(syncDispatch).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('stores the youtube title, tags and privacy on the slot', async () => {
    const { deps, db } = setup();
    await queueDirectPublish(deps, USER, youtube, 'log-1');
    expect(db.inserts[0]?.row).toMatchObject({ providers: ['youtube'], youtube_account_ids: ['chan-1'] });
    expect(db.inserts[1]?.row).toMatchObject({
      title: 'My video',
      description: 'About it',
      youtube_tags: ['one', 'two'],
      youtube_privacy: 'unlisted',
    });
  });

  it('puts the pinterest board on the schedule and the caption as the pin description', async () => {
    const { deps, db } = setup();
    await queueDirectPublish(deps, USER, { ...instagram, provider: 'pinterest', accountIds: ['pin-1'], title: 'Pin', boardId: ' board-1 ' }, 'log-1');
    expect(db.inserts[0]?.row).toMatchObject({ pinterest_board_id: 'board-1', pinterest_account_ids: ['pin-1'] });
    expect(db.inserts[1]?.row).toMatchObject({ title: 'Pin', description: 'hello world' });
  });

  it('records an image upload with its own content type for an image network', async () => {
    const { deps, db } = setup({ row: { declared_content_type: 'image/png', detected_content_type: 'image/png', storage_path: `${USER}/direct-uploads/${UPLOAD_ID}.png` }, bytes: PNG });
    await queueDirectPublish(deps, USER, instagram, 'log-1');
    expect(db.inserts[1]?.row).toMatchObject({ media_kind: 'upload', media_content_type: 'image/png' });
  });

  it('refuses an image upload for a video network before storing anything', async () => {
    const { deps, db } = setup({ row: { declared_content_type: 'image/png', detected_content_type: 'image/png' }, bytes: PNG });
    await expect(queueDirectPublish(deps, USER, youtube, 'log-1')).rejects.toMatchObject({ status: 400, code: 'IMAGE_PROVIDER_UNSUPPORTED' });
    expect(db.inserts).toEqual([]);
  });

  it('refuses a plan the publisher could not run, naming the request field', async () => {
    const { deps, db } = setup();
    const missingTitle = queueDirectPublish(deps, USER, { ...youtube, title: '  ' }, 'log-1');
    await expect(missingTitle).rejects.toBeInstanceOf(ValidationError);
    await expect(missingTitle).rejects.toMatchObject({ field: 'title' });
    await expect(queueDirectPublish(deps, USER, { ...youtube, accountIds: [] }, 'log-1')).rejects.toMatchObject({ field: 'accountIds' });
    await expect(queueDirectPublish(deps, USER, { ...instagram, provider: 'pinterest' }, 'log-1')).rejects.toMatchObject({ field: 'boardId' });
    await expect(queueDirectPublish(deps, USER, { ...instagram, caption: '  ' }, 'log-1')).rejects.toMatchObject({ field: 'caption' });
    expect(db.inserts).toEqual([]);
  });

  it.each([
    ['consumed', { status: 'consumed' as const }, 409, 'VIDEO_UPLOAD_CONSUMED'],
    ['pending', { status: 'pending' as const }, 409, 'VIDEO_UPLOAD_NOT_READY'],
    ["another user's", { user_id: 'someone-else' }, 404, 'VIDEO_UPLOAD_NOT_FOUND'],
    ['persona photo', { storage_path: `${USER}/persona-photos/${UPLOAD_ID}.png` }, 404, 'VIDEO_UPLOAD_NOT_FOUND'],
  ])('refuses a %s upload and stores nothing', async (_label, row, status, code) => {
    const { deps, db } = setup({ row });
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).rejects.toMatchObject({ status, code });
    expect(db.inserts).toEqual([]);
  });

  it('refuses an expired upload with 410 and removes its object', async () => {
    const { deps, db, storage } = setup({ row: { expires_at: new Date(NOW.getTime() - 1).toISOString() } });
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).rejects.toMatchObject({ status: 410, code: 'VIDEO_UPLOAD_EXPIRED' });
    expect(storage.removed).toEqual([[`${USER}/direct-uploads/${UPLOAD_ID}.mp4`]]);
    expect(db.inserts).toEqual([]);
  });

  it('refuses an upload whose stored object is gone', async () => {
    const { deps, db } = setup({ bytes: null });
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).rejects.toBeInstanceOf(VideoUploadError);
    expect(db.inserts).toEqual([]);
  });

  it('answers 409 when the upload changes before its expiry is extended', async () => {
    const { deps, db, store } = setup();
    store.updateUpload = vi.fn(async () => false);
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).rejects.toMatchObject({ status: 409, code: 'VIDEO_UPLOAD_CONSUMED' });
    expect(db.inserts).toEqual([]);
  });

  it('throws when the schedule cannot be stored and stores no slot', async () => {
    const db = fakeDb({ scheduleError: { message: 'db down' } });
    const { deps, syncDispatch } = setup({ db });
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).rejects.toThrow(/schedule insert failed: db down/);
    expect(db.inserts.map((entry) => entry.table)).toEqual(['schedules']);
    expect(syncDispatch).not.toHaveBeenCalled();
  });

  it('removes the schedule and answers 409 when another slot already holds the upload', async () => {
    const db = fakeDb({ slotError: { code: '23505', message: 'duplicate key value violates unique constraint "scheduled_posts_upload_media_ref_key"' } });
    const { deps, syncDispatch } = setup({ db });
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).rejects.toMatchObject({ status: 409, code: 'VIDEO_UPLOAD_SCHEDULED' });
    expect(db.deletes).toEqual([{ table: 'schedules', filters: [['id', SCHEDULE_ID], ['user_id', USER]] }]);
    expect(syncDispatch).not.toHaveBeenCalled();
  });

  it('removes the schedule, logs a failed cleanup and throws on any other slot error', async () => {
    const db = fakeDb({ slotError: { message: 'slot write failed' }, deleteError: { message: 'cleanup failed' } });
    const { deps } = setup({ db });
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).rejects.toThrow(/slot insert failed: slot write failed/);
    expect(db.deletes).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledWith('[publish-by-id] schedule cleanup failed', { message: 'cleanup failed' }, { schedule_id: SCHEDULE_ID, user_id: USER });
  });

  it('uses the caption as the Mastodon slot description and stores mastodon_account_ids', async () => {
    const { deps, db } = setup();
    const mastodon = { ...instagram, provider: 'mastodon' as const, accountIds: ['mastodon.social:1', 'other.example:2'] };
    expect(directSlotText(mastodon)).toEqual({ title: null, description: 'hello world' });
    await queueDirectPublish(deps, USER, mastodon, 'log-1');
    expect(db.inserts[0]?.row).toMatchObject({
      providers: ['mastodon'],
      mastodon_account_ids: ['mastodon.social:1', 'other.example:2'],
    });
    expect(db.inserts[1]?.row).toMatchObject({ description: 'hello world' });
  });

  it('rejects Mastodon copy over the default 500-character limit before storing anything', async () => {
    const { deps, db } = setup();
    const mastodon = { ...instagram, provider: 'mastodon' as const, accountIds: ['mastodon.social:1'], caption: 'x'.repeat(501) };
    await expect(queueDirectPublish(deps, USER, mastodon, 'log-1')).rejects.toMatchObject({
      field: 'caption',
    });
    expect(db.inserts).toEqual([]);
  });

  it('fails closed when the Mastodon account limits row is missing', async () => {
    const db = fakeDb({ mastodonAccounts: [] });
    const { deps } = setup({ db });
    const mastodon = { ...instagram, provider: 'mastodon' as const, accountIds: ['mastodon.social:1'] };
    await expect(queueDirectPublish(deps, USER, mastodon, 'log-1')).rejects.toBeInstanceOf(ValidationError);
    await expect(queueDirectPublish(deps, USER, mastodon, 'log-1')).rejects.toMatchObject({
      field: 'accountIds',
    });
    expect(db.inserts).toEqual([]);
  });

  it('uses the stored instance max_characters for direct Mastodon copy', async () => {
    const db = fakeDb({
      mastodonAccounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: { max_characters: 800 } }],
    });
    const { deps } = setup({ db });
    const mastodon = { ...instagram, provider: 'mastodon' as const, accountIds: ['mastodon.social:1'], caption: 'x'.repeat(600) };
    await expect(queueDirectPublish(deps, USER, mastodon, 'log-1')).resolves.toMatchObject({ status: 'ready' });
  });

  it('rejects direct Mastodon copy over a smaller stored instance limit', async () => {
    const db = fakeDb({
      mastodonAccounts: [{ provider_account_id: 'mastodon.social:1', account_metadata: { max_characters: 100 } }],
    });
    const { deps } = setup({ db });
    const mastodon = { ...instagram, provider: 'mastodon' as const, accountIds: ['mastodon.social:1'], caption: 'x'.repeat(200) };
    await expect(queueDirectPublish(deps, USER, mastodon, 'log-1')).rejects.toMatchObject({
      field: 'caption',
    });
    expect(db.inserts).toEqual([]);
  });

  it('rejects direct Mastodon media over the instance size or unsupported by the instance', async () => {
    const small = fakeDb({
      mastodonAccounts: [
        {
          provider_account_id: 'mastodon.social:1',
          account_metadata: { video_size_limit: 1024, supported_mime_types: ['video/mp4'] },
        },
      ],
    });
    const oversized = setup({ db: small, row: { size_bytes: 2048 } });
    const mastodon = { ...instagram, provider: 'mastodon' as const, accountIds: ['mastodon.social:1'] };
    await expect(queueDirectPublish(oversized.deps, USER, mastodon, 'log-1')).rejects.toMatchObject({
      field: 'uploadId',
    });
    expect(small.inserts).toEqual([]);

    const pngOnly = fakeDb({
      mastodonAccounts: [
        {
          provider_account_id: 'mastodon.social:1',
          account_metadata: { supported_mime_types: ['image/png'] },
        },
      ],
    });
    const wrongType = setup({ db: pngOnly });
    await expect(queueDirectPublish(wrongType.deps, USER, mastodon, 'log-1')).rejects.toThrow(
      'This Mastodon instance does not accept video/mp4 media.',
    );
    expect(pngOnly.inserts).toEqual([]);
  });

  it('still answers with the slot when the dispatch sync fails', async () => {
    const syncDispatch = vi.fn(async () => {
      throw new Error('worker unreachable');
    });
    const { deps } = setup({ syncDispatch });
    await expect(queueDirectPublish(deps, USER, instagram, 'log-1')).resolves.toEqual({ id: SLOT_ID, slotAt: NOW.toISOString(), status: 'ready' });
    expect(logger.warn).toHaveBeenCalledWith('[publish-by-id] slot dispatch sync failed', {
      logId: 'log-1',
      metadata: { slotId: SLOT_ID, error: 'worker unreachable' },
    });
  });
});
