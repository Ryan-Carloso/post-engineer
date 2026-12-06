import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { blankOutcome } from '@/lib/publisher/outcomes';
import { discardSlotThumbnail, resolveSlotThumbnail, thumbnailNotices } from '@/lib/publisher/thumbnail';
import { SLOT_ID, USER_ID, emptyAccountIds, makeSchedule, makeSlot, makeStore, mediaFile, readyUpload } from './helpers';

const THUMBNAIL_ID = 'thumb-1';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function thumbnailRow(overrides: Parameters<typeof readyUpload>[0] = {}) {
  return readyUpload({
    id: THUMBNAIL_ID,
    storage_path: `${USER_ID}/direct-uploads/${THUMBNAIL_ID}.jpg`,
    declared_content_type: 'image/jpeg',
    detected_content_type: 'image/jpeg',
    ...overrides,
  });
}

function slotWithThumbnail() {
  return makeSlot({ thumbnailUploadId: THUMBNAIL_ID });
}

const THUMBNAIL_CLEANUP = { bucket: 'videos', path: `${USER_ID}/direct-uploads/${THUMBNAIL_ID}.jpg` };

function expectUnavailable(
  result: Awaited<ReturnType<typeof resolveSlotThumbnail>>,
  reason: string,
  found: { uploadId: string | null; cleanup: typeof THUMBNAIL_CLEANUP | null } = { uploadId: null, cleanup: null },
): void {
  expect(result).toEqual({ media: null, unavailable: true, ...found });
  expect(logger.warn).toHaveBeenCalledWith('[publisher] slot thumbnail unavailable, publishing without it', { slotId: SLOT_ID, reason });
}

describe('resolveSlotThumbnail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('downloads the thumbnail upload and names it after its type', async () => {
    const store = makeStore({
      getVideoUpload: vi.fn(async () => thumbnailRow()),
      openVideoUpload: vi.fn(async () => mediaFile(JPEG)),
    });
    const result = await resolveSlotThumbnail(store, slotWithThumbnail());
    expect(store.getVideoUpload).toHaveBeenCalledWith(THUMBNAIL_ID);
    expect(store.openVideoUpload).toHaveBeenCalledWith(`${USER_ID}/direct-uploads/${THUMBNAIL_ID}.jpg`, 2 * 1024 * 1024);
    expect(result).toEqual({
      media: { name: 'thumbnail.jpg', bytes: JPEG, contentType: 'image/jpeg' },
      unavailable: false,
      uploadId: THUMBNAIL_ID,
      cleanup: THUMBNAIL_CLEANUP,
    });
  });

  it('names a PNG thumbnail with a png extension', async () => {
    const store = makeStore({
      getVideoUpload: vi.fn(async () => thumbnailRow({ declared_content_type: 'image/png', detected_content_type: 'image/png' })),
      openVideoUpload: vi.fn(async () => mediaFile(PNG)),
    });
    const result = await resolveSlotThumbnail(store, slotWithThumbnail());
    expect(result.media).toMatchObject({ name: 'thumbnail.png', contentType: 'image/png' });
  });

  it('reads nothing for a slot without a thumbnail or without a YouTube account', async () => {
    const store = makeStore();
    expect(await resolveSlotThumbnail(store, makeSlot())).toEqual({ media: null, unavailable: false, uploadId: null, cleanup: null });
    const noYoutube = makeSlot({
      thumbnailUploadId: THUMBNAIL_ID,
      schedule: makeSchedule({ providers: ['instagram'], accountIds: { ...emptyAccountIds(), instagram: ['ig-1'] } }),
    });
    expect(await resolveSlotThumbnail(store, noYoutube)).toEqual({ media: null, unavailable: false, uploadId: null, cleanup: null });
    expect(store.getVideoUpload).not.toHaveBeenCalled();
    expect(store.openVideoUpload).not.toHaveBeenCalled();
  });

  it('marks the thumbnail unavailable when the upload row is gone or belongs to another user', async () => {
    const missing = await resolveSlotThumbnail(makeStore({ getVideoUpload: vi.fn(async () => null) }), slotWithThumbnail());
    expectUnavailable(missing, 'thumbnail upload not found');
    vi.clearAllMocks();
    const foreign = await resolveSlotThumbnail(
      makeStore({ getVideoUpload: vi.fn(async () => thumbnailRow({ user_id: 'someone-else' })) }),
      slotWithThumbnail(),
    );
    expectUnavailable(foreign, 'thumbnail upload not found');
  });

  it('marks the thumbnail unavailable for a pending upload, a missing path and a swept file', async () => {
    const pending = await resolveSlotThumbnail(makeStore({ getVideoUpload: vi.fn(async () => thumbnailRow({ status: 'pending' })) }), slotWithThumbnail());
    expectUnavailable(pending, 'thumbnail upload is not completed');
    vi.clearAllMocks();
    const noPath = await resolveSlotThumbnail(makeStore({ getVideoUpload: vi.fn(async () => thumbnailRow({ storage_path: null })) }), slotWithThumbnail());
    expectUnavailable(noPath, 'thumbnail upload has no stored file');
    vi.clearAllMocks();
    const swept = await resolveSlotThumbnail(
      makeStore({
        getVideoUpload: vi.fn(async () => thumbnailRow()),
        openVideoUpload: vi.fn(async () => {
          throw new Error('storage object not found in videos');
        }),
      }),
      slotWithThumbnail(),
    );
    expectUnavailable(swept, 'storage object not found in videos');
  });

  it('marks the thumbnail unavailable when the bytes are not the declared image', async () => {
    const result = await resolveSlotThumbnail(
      makeStore({ getVideoUpload: vi.fn(async () => thumbnailRow()), openVideoUpload: vi.fn(async () => mediaFile(PNG)) }),
      slotWithThumbnail(),
    );
    expectUnavailable(result, 'The thumbnail content does not match its content type.', { uploadId: THUMBNAIL_ID, cleanup: THUMBNAIL_CLEANUP });
  });

  it('marks the thumbnail unavailable when the store read fails, without throwing into the publish', async () => {
    const result = await resolveSlotThumbnail(
      makeStore({
        getVideoUpload: vi.fn(async () => {
          throw new Error('db down');
        }),
      }),
      slotWithThumbnail(),
    );
    expectUnavailable(result, 'db down');
  });
});

describe('thumbnailNotices', () => {
  function outcome(accountId: string, status: string, warnings?: string[]) {
    return { ...blankOutcome('youtube', accountId, 'clip.mp4', 1), status, ...(warnings === undefined ? {} : { warnings }) };
  }

  it('lists the published accounts whose thumbnail was not applied, with the first thumbnail code', () => {
    const notices = thumbnailNotices([
      outcome('yt-1', 'published', ['FIRST_COMMENT_FAILED', 'THUMBNAIL_CHANNEL_UNVERIFIED']),
      outcome('yt-2', 'published', ['THUMBNAIL_FAILED']),
    ]);
    expect(notices).toEqual([
      { provider: 'youtube', accountId: 'yt-1', code: 'THUMBNAIL_CHANNEL_UNVERIFIED' },
      { provider: 'youtube', accountId: 'yt-2', code: 'THUMBNAIL_FAILED' },
    ]);
  });

  it('ignores published accounts without a thumbnail warning and accounts that did not publish', () => {
    expect(
      thumbnailNotices([
        outcome('yt-1', 'published'),
        outcome('yt-2', 'published', ['FIRST_COMMENT_FAILED']),
        outcome('yt-3', 'failed', ['THUMBNAIL_FAILED']),
        outcome('yt-4', 'retrying', ['THUMBNAIL_FAILED']),
      ]),
    ).toEqual([]);
  });
});

describe('discardSlotThumbnail', () => {
  const NOW_DATE = new Date('2026-11-27T12:00:00.000Z');
  const thumbnail = { media: null, unavailable: false, uploadId: THUMBNAIL_ID, cleanup: THUMBNAIL_CLEANUP };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('removes the stored file first and then marks the upload consumed', async () => {
    const order: string[] = [];
    const store = makeStore({
      removeStorageObject: vi.fn(async () => {
        order.push('remove');
        return true;
      }),
      claimVideoUpload: vi.fn(async () => {
        order.push('claim');
        return readyUpload({ id: THUMBNAIL_ID, status: 'consumed' });
      }),
    });
    await discardSlotThumbnail(store, SLOT_ID, thumbnail, NOW_DATE);
    expect(store.removeStorageObject).toHaveBeenCalledWith('videos', THUMBNAIL_CLEANUP.path);
    expect(store.claimVideoUpload).toHaveBeenCalledWith(THUMBNAIL_ID, NOW_DATE);
    expect(order).toEqual(['remove', 'claim']);
  });

  it('leaves the upload ready for the sweep when the file could not be removed', async () => {
    const store = makeStore({ removeStorageObject: vi.fn(async () => false) });
    await discardSlotThumbnail(store, SLOT_ID, thumbnail, NOW_DATE);
    expect(store.claimVideoUpload).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[publisher] slot thumbnail could not be removed', { slotId: SLOT_ID, bucket: 'videos' });
  });

  it('logs and never throws when the cleanup fails', async () => {
    const store = makeStore({
      removeStorageObject: vi.fn(async () => {
        throw new Error('storage down');
      }),
    });
    await expect(discardSlotThumbnail(store, SLOT_ID, thumbnail, NOW_DATE)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('[publisher] slot thumbnail cleanup failed', { slotId: SLOT_ID, reason: 'storage down' });
  });

  it('does nothing for a slot that had no thumbnail', async () => {
    const store = makeStore();
    await discardSlotThumbnail(store, SLOT_ID, { media: null, unavailable: false, uploadId: null, cleanup: null }, NOW_DATE);
    expect(store.removeStorageObject).not.toHaveBeenCalled();
    expect(store.claimVideoUpload).not.toHaveBeenCalled();
  });
});
