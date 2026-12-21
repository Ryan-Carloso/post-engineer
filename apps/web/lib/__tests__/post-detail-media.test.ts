import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveCustomThumbnailUrl, resolveSlotMedia, resolveSlotMediaBatch, signUploadPreviewUrl } from '../post-detail-media';
import { logger } from '../logger';
import { headR2Object } from '@/lib/storage/r2-objects';

vi.mock('../logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/storage/r2-objects', () => ({
  deleteR2Object: vi.fn(),
  getR2Object: vi.fn(),
  headR2Object: vi.fn(async () => null),
  presignR2Put: vi.fn(),
  readR2ObjectStart: vi.fn(),
}));

function fakeService(options: { upload?: unknown; signedUrl?: string | null; lookupError?: { message: string } | null }) {
  const createSignedUrl = vi.fn(async () =>
    options.signedUrl === null
      ? { data: null, error: { message: 'gone' } }
      : { data: { signedUrl: options.signedUrl ?? 'https://signed.test/video.mp4' }, error: null },
  );
  const maybeSingle = vi.fn(async () =>
    options.lookupError
      ? { data: null, error: options.lookupError }
      : { data: options.upload ?? null, error: null },
  );
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  const storageFrom = vi.fn(() => ({ createSignedUrl }));
  const service = { from, storage: { from: storageFrom } } as unknown as SupabaseClient;
  return { service, createSignedUrl, storageFrom, from };
}

const UPLOAD_ID = '11111111-2222-4333-8444-555555555555';
const UPLOAD_ID_2 = '22222222-3333-4444-8555-666666666666';
const FOREIGN_ID = '33333333-3333-4333-8333-333333333333';
const CONSUMED_ID = '44444444-4444-4444-8444-444444444444';
const FAILED_CONSUMED_ID = '55555555-5555-4555-8555-555555555555';
const INVALID_ID = '66666666-6666-4666-8666-666666666666';
const MISSING_ID = '77777777-7777-4777-8777-777777777777';
const EXPIRED_ID = '88888888-8888-4888-8888-888888888888';

const UPLOAD_ROW = { media_kind: 'upload', media_ref: UPLOAD_ID, media_content_type: 'video/mp4', status: 'ready' };

function fakeBatchService(options: {
  uploads?: unknown[];
  signedUrl?: string;
  lookupError?: { message: string };
  throwOnFrom?: boolean;
} = {}) {
  const createSignedUrl = vi.fn(async () => ({
    data: { signedUrl: options.signedUrl ?? 'https://signed.test/video.mp4' },
    error: null,
  }));
  const inFn = vi.fn(async () =>
    options.lookupError
      ? { data: null, error: options.lookupError }
      : { data: options.uploads ?? [], error: null },
  );
  const eqFn = vi.fn((_column: string, value: string) => ({
    maybeSingle: async () => ({
      data: (options.uploads ?? []).find((upload) => (upload as { id?: string }).id === value) ?? null,
      error: null,
    }),
  }));
  const select = vi.fn(() => ({ in: inFn, eq: eqFn }));
  const from = vi.fn(() => {
    if (options.throwOnFrom) throw new Error('boom');
    return { select };
  });
  const storageFrom = vi.fn(() => ({ createSignedUrl }));
  const service = { from, storage: { from: storageFrom } } as unknown as SupabaseClient;
  return { service, createSignedUrl, storageFrom, from, select, inFn, eqFn };
}

function batchUploadRow(ref: string, status = 'ready') {
  return { media_kind: 'upload', media_ref: ref, media_content_type: 'video/mp4', status };
}

describe('resolveSlotMedia', () => {
  it('signs the stored file of a ready upload slot for its owner', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID });
    expect(storageFrom).toHaveBeenCalledWith('videos');
  });

  it('signs an image published as an upload as an image', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.jpg', user_id: 'user-1', status: 'ready' },
      signedUrl: 'https://signed.test/pic.jpg',
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'upload', media_ref: UPLOAD_ID, media_content_type: 'image/jpeg', status: 'ready',
    });
    expect(media).toEqual({ kind: 'image', url: 'https://signed.test/pic.jpg', contentType: 'image/jpeg', uploadId: UPLOAD_ID });
    expect(storageFrom).toHaveBeenCalledWith('videos');
  });

  it('never signs an upload owned by another user', async () => {
    const { service, createSignedUrl } = fakeService({
      upload: { storage_path: 'other/direct-uploads/upload-1.mp4', user_id: 'someone-else', status: 'ready' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media?.url).toBeNull();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('never signs a scheduled image that escapes the owner prefix', async () => {
    const { service, createSignedUrl } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'image', media_ref: 'scheduled-media/user-1/../user-2/x.jpg', media_content_type: 'image/jpeg', status: 'ready',
    });
    expect(media?.url).toBeNull();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('returns no preview url when signing fails', async () => {
    const { service } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
      signedUrl: null,
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4', uploadId: UPLOAD_ID });
  });

  it('returns no preview url when the upload lookup fails', async () => {
    const { service } = fakeService({ lookupError: { message: 'db down' } });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4', uploadId: UPLOAD_ID });
  });

  it('returns no preview url when the storage client throws', async () => {
    const throwing = {
      from: () => { throw new Error('boom'); },
      storage: { from: () => { throw new Error('boom'); } },
    } as unknown as SupabaseClient;
    const media = await resolveSlotMedia(throwing, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4', uploadId: UPLOAD_ID });
  });

  it('signs the stored file of a ready upload slot', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'ready' });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID });
    expect(storageFrom).toHaveBeenCalledWith('videos');
  });

  it('signs a scheduled image of a ready slot', async () => {
    const { service, storageFrom } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'image', media_ref: 'scheduled-media/user-1/pic.jpg', media_content_type: 'image/jpeg', status: 'ready',
    });
    expect(media).toEqual({ kind: 'image', url: 'https://signed.test/video.mp4', contentType: 'image/jpeg', uploadId: null });
    expect(storageFrom).toHaveBeenCalledWith('uploads');
  });

  it('signs the stored file of a failed upload slot while its media is retained', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      ...UPLOAD_ROW, status: 'failed', media_expires_at: '2030-01-01T00:00:00.000Z',
    });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID });
    expect(storageFrom).toHaveBeenCalledWith('videos');
  });

  it('signs a scheduled image of a failed slot while its media is retained', async () => {
    const { service, storageFrom } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'image',
      media_ref: 'scheduled-media/user-1/pic.jpg',
      media_content_type: 'image/jpeg',
      status: 'failed',
      media_expires_at: '2030-01-01T00:00:00.000Z',
    });
    expect(media).toEqual({ kind: 'image', url: 'https://signed.test/video.mp4', contentType: 'image/jpeg', uploadId: null });
    expect(storageFrom).toHaveBeenCalledWith('uploads');
  });

  it('signs a consumed upload of a publishing slot, whose scheduling consumed the upload', async () => {
    const { service } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'consumed' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'publishing' });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID });
  });

  it('signs a consumed upload of a ready slot, whose scheduling consumed the upload', async () => {
    const { service } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'consumed' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'ready' });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID });
  });

  it('never signs a consumed upload owned by another user', async () => {
    const { service, createSignedUrl } = fakeService({
      upload: { storage_path: 'other/direct-uploads/upload-1.mp4', user_id: 'someone-else', status: 'consumed' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'publishing' });
    expect(media?.url).toBeNull();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('signs a claimed upload of a failed slot while its media is retained', async () => {
    const { service } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'consumed' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      ...UPLOAD_ROW, status: 'failed', media_expires_at: '2030-01-01T00:00:00.000Z',
    });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID });
  });

  it('returns no preview url for a failed slot past its media retention', async () => {
    for (const mediaExpiresAt of ['2020-01-01T00:00:00.000Z', null]) {
      const { service, createSignedUrl } = fakeService({});
      const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
        media_kind: 'image',
        media_ref: 'scheduled-media/user-1/pic.jpg',
        media_content_type: 'image/jpeg',
        status: 'failed',
        media_expires_at: mediaExpiresAt,
      });
      expect(media).toEqual({ kind: 'image', url: null, contentType: 'image/jpeg', uploadId: null });
      expect(createSignedUrl).not.toHaveBeenCalled();
    }
  });

  it('returns no preview url for an expired slot, whose media is gone', async () => {
    const { service, from, createSignedUrl } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'expired' });
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4', uploadId: UPLOAD_ID });
    expect(from).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('returns no preview url for a published upload slot whose bytes were cleaned up', async () => {
    const { service, from } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'published' });
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4', uploadId: UPLOAD_ID });
    expect(from).not.toHaveBeenCalled();
  });

  it('signs a scheduled image under the owner prefix only', async () => {
    const { service, storageFrom } = fakeService({});
    const own = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'image', media_ref: 'scheduled-media/user-1/pic.jpg', media_content_type: 'image/jpeg', status: 'ready',
    });
    expect(own?.url).toBe('https://signed.test/video.mp4');
    expect(storageFrom).toHaveBeenCalledWith('uploads');
    const foreign = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'image', media_ref: 'scheduled-media/someone-else/pic.jpg', media_content_type: 'image/jpeg', status: 'ready',
    });
    expect(foreign?.url).toBeNull();
  });

  it('returns null for a slot without a published video', async () => {
    const { service } = fakeService({});
    await expect(resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: null, media_ref: null, media_content_type: null, status: 'ready',
    })).resolves.toBeNull();
  });

  it('skips the upload lookup for a legacy storage-path media ref', async () => {
    vi.mocked(logger.warn).mockClear();
    const { service, from, createSignedUrl } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'upload', media_ref: 'review-demo/3.mp4', media_content_type: 'video/mp4', status: 'ready',
    });
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4', uploadId: null });
    expect(from).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('resolveCustomThumbnailUrl', () => {
  const THUMB_ROW = { thumbnail_upload_id: 'thumb-1', status: 'ready' };
  const OWNED_THUMB = { storage_path: 'user-1/direct-uploads/thumb-1.jpg', user_id: 'user-1', status: 'ready' };

  it('signs the custom thumbnail of a scheduled slot', async () => {
    const { service } = fakeService({ upload: OWNED_THUMB, signedUrl: 'https://signed.test/thumb.jpg' });
    await expect(resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', THUMB_ROW)).resolves.toBe('https://signed.test/thumb.jpg');
    const awaiting = fakeService({ upload: OWNED_THUMB, signedUrl: 'https://signed.test/thumb.jpg' });
    await expect(
      resolveCustomThumbnailUrl(awaiting.service, 'slot-1', 'user-1', { ...THUMB_ROW, status: 'ready' }),
    ).resolves.toBe('https://signed.test/thumb.jpg');
  });

  it('signs the custom thumbnail of a failed slot while its media is retained', async () => {
    const { service } = fakeService({ upload: OWNED_THUMB, signedUrl: 'https://signed.test/thumb.jpg' });
    await expect(
      resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', { ...THUMB_ROW, status: 'failed' }),
    ).resolves.toBe('https://signed.test/thumb.jpg');
  });

  it('signs a consumed custom thumbnail of a publishing slot', async () => {
    const { service } = fakeService({
      upload: { ...OWNED_THUMB, status: 'consumed' },
      signedUrl: 'https://signed.test/thumb.jpg',
    });
    await expect(
      resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', { ...THUMB_ROW, status: 'publishing' }),
    ).resolves.toBe('https://signed.test/thumb.jpg');
  });

  it('returns null for an expired slot, whose media is gone', async () => {
    const { service, from, createSignedUrl } = fakeService({});
    await expect(
      resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', { ...THUMB_ROW, status: 'expired' }),
    ).resolves.toBeNull();
    expect(from).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('signs the custom thumbnail of a published slot for the facade, even once consumed', async () => {
    const { service, createSignedUrl } = fakeService({
      upload: { ...OWNED_THUMB, status: 'consumed' },
      signedUrl: 'https://signed.test/thumb.jpg',
    });
    await expect(
      resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', { ...THUMB_ROW, status: 'published' }),
    ).resolves.toBe('https://signed.test/thumb.jpg');
    expect(createSignedUrl).toHaveBeenCalled();
  });

  it('returns null when the slot has no custom thumbnail', async () => {
    const { service, from } = fakeService({});
    await expect(
      resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', { thumbnail_upload_id: null, status: 'ready' }),
    ).resolves.toBeNull();
    expect(from).not.toHaveBeenCalled();
  });
});

describe('signUploadPreviewUrl', () => {
  const OWNED = { storage_path: 'user-1/direct-uploads/thumb-1.jpg', user_id: 'user-1', status: 'ready' };

  it('presigns an upload held by R2 without touching Supabase Storage', async () => {
    vi.stubEnv('R2_ACCOUNT_ID', 'acct123');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
    vi.mocked(headR2Object).mockResolvedValueOnce({ sizeBytes: 3 });
    const { service, storageFrom } = fakeService({ upload: OWNED });
    const url = await signUploadPreviewUrl(service, 'slot-1', 'user-1', 'thumb-1');
    expect(url).toContain('https://acct123.r2.cloudflarestorage.com/videos/user-1/direct-uploads/thumb-1.jpg?');
    expect(storageFrom).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('returns no url, without throwing, when R2 cannot be reached', async () => {
    vi.mocked(headR2Object).mockRejectedValueOnce(new Error('R2 head failed: HTTP 500'));
    const { service } = fakeService({ upload: OWNED });
    expect(await signUploadPreviewUrl(service, 'slot-1', 'user-1', 'thumb-1')).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] media preview signing failed', {
      slotId: 'slot-1',
      bucket: 'videos',
      error: 'R2 head failed: HTTP 500',
    });
  });

  it('signs the stored file of an upload its owner can see', async () => {
    const { service, storageFrom, createSignedUrl } = fakeService({ upload: OWNED, signedUrl: 'https://signed.test/thumb.jpg' });
    expect(await signUploadPreviewUrl(service, 'slot-1', 'user-1', 'thumb-1')).toBe('https://signed.test/thumb.jpg');
    expect(storageFrom).toHaveBeenCalledWith('videos');
    expect(createSignedUrl).toHaveBeenCalledWith('user-1/direct-uploads/thumb-1.jpg', 48 * 60 * 60);
  });

  it("never signs another user's upload or one that was already consumed", async () => {
    const foreign = fakeService({ upload: { ...OWNED, user_id: 'someone-else' } });
    expect(await signUploadPreviewUrl(foreign.service, 'slot-1', 'user-1', 'thumb-1')).toBeNull();
    expect(foreign.createSignedUrl).not.toHaveBeenCalled();
    const consumed = fakeService({ upload: { ...OWNED, status: 'consumed' } });
    expect(await signUploadPreviewUrl(consumed.service, 'slot-1', 'user-1', 'thumb-1')).toBeNull();
    expect(consumed.createSignedUrl).not.toHaveBeenCalled();
  });

  it('returns null and logs when the upload lookup fails', async () => {
    const { service, createSignedUrl } = fakeService({ lookupError: { message: 'db down' } });
    expect(await signUploadPreviewUrl(service, 'slot-1', 'user-1', 'thumb-1')).toBeNull();
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] media upload lookup failed', { slotId: 'slot-1', error: 'db down' });
  });

  it('returns null for an unknown upload', async () => {
    const { service } = fakeService({});
    expect(await signUploadPreviewUrl(service, 'slot-1', 'user-1', 'missing')).toBeNull();
  });
});

describe('resolveSlotMediaBatch', () => {
  it('fetches unique uploads in one query and signs identical storage paths once', async () => {
    const { service, from, select, inFn, createSignedUrl } = fakeBatchService({
      uploads: [
        { id: UPLOAD_ID, storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
        { id: UPLOAD_ID_2, storage_path: 'user-1/direct-uploads/upload-2.mp4', user_id: 'user-1', status: 'ready' },
      ],
    });
    const media = await resolveSlotMediaBatch(service, 'user-1', [
      { slotId: 'slot-1', row: batchUploadRow(UPLOAD_ID) },
      { slotId: 'slot-2', row: batchUploadRow(UPLOAD_ID_2) },
      { slotId: 'slot-3', row: batchUploadRow(UPLOAD_ID) },
    ]);
    expect(media).toEqual([
      { kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID },
      { kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID_2 },
      { kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID },
    ]);
    expect(from).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith('video_uploads');
    expect(select).toHaveBeenCalledWith('id, storage_path, user_id, status');
    expect(inFn).toHaveBeenCalledTimes(1);
    expect(inFn).toHaveBeenCalledWith('id', [UPLOAD_ID, UPLOAD_ID_2]);
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
  });

  it('preserves ownership, missing, invalid and preview-status checks, and signs consumed uploads', async () => {
    const { service, inFn, createSignedUrl } = fakeBatchService({
      uploads: [
        { id: FOREIGN_ID, storage_path: 'other/direct-uploads/x.mp4', user_id: 'someone-else', status: 'ready' },
        { id: CONSUMED_ID, storage_path: 'user-1/direct-uploads/c.mp4', user_id: 'user-1', status: 'consumed' },
        { id: FAILED_CONSUMED_ID, storage_path: 'user-1/direct-uploads/f.mp4', user_id: 'user-1', status: 'consumed' },
        { id: INVALID_ID, user_id: 'user-1', status: 'ready' },
        { id: EXPIRED_ID, storage_path: 'user-1/direct-uploads/e.mp4', user_id: 'user-1', status: 'ready' },
      ],
    });
    const media = await resolveSlotMediaBatch(service, 'user-1', [
      { slotId: 'slot-foreign', row: batchUploadRow(FOREIGN_ID) },
      { slotId: 'slot-consumed', row: batchUploadRow(CONSUMED_ID, 'publishing') },
      {
        slotId: 'slot-failed',
        row: { ...batchUploadRow(FAILED_CONSUMED_ID, 'failed'), media_expires_at: '2030-01-01T00:00:00.000Z' },
      },
      { slotId: 'slot-invalid', row: batchUploadRow(INVALID_ID) },
      { slotId: 'slot-missing', row: batchUploadRow(MISSING_ID) },
      { slotId: 'slot-expired', row: batchUploadRow(EXPIRED_ID, 'expired') },
      {
        slotId: 'slot-traversal',
        row: {
          media_kind: 'image',
          media_ref: 'scheduled-media/user-1/../user-2/x.jpg',
          media_content_type: 'image/jpeg',
          status: 'ready',
        },
      },
    ]);
    expect(media?.map((entry) => entry?.url)).toEqual([
      null,
      'https://signed.test/video.mp4',
      'https://signed.test/video.mp4',
      null,
      null,
      null,
      null,
    ]);
    expect(inFn).toHaveBeenCalledWith('id', [FOREIGN_ID, CONSUMED_ID, FAILED_CONSUMED_ID, INVALID_ID, MISSING_ID]);
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
  });

  it('signs duplicate image refs once and skips the upload query when there are no uploads', async () => {
    const { service, from, createSignedUrl, storageFrom } = fakeBatchService({});
    const imageRow = {
      media_kind: 'image',
      media_ref: 'scheduled-media/user-1/pic.jpg',
      media_content_type: 'image/jpeg',
      status: 'ready',
    };
    const media = await resolveSlotMediaBatch(service, 'user-1', [
      { slotId: 'slot-1', row: imageRow },
      { slotId: 'slot-2', row: { ...imageRow } },
      { slotId: 'slot-3', row: { media_kind: null, media_ref: null, media_content_type: null, status: 'ready' } },
    ]);
    expect(media).toEqual([
      { kind: 'image', url: 'https://signed.test/video.mp4', contentType: 'image/jpeg', uploadId: null },
      { kind: 'image', url: 'https://signed.test/video.mp4', contentType: 'image/jpeg', uploadId: null },
      null,
    ]);
    expect(from).not.toHaveBeenCalled();
    expect(storageFrom).toHaveBeenCalledTimes(1);
    expect(storageFrom).toHaveBeenCalledWith('uploads');
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
  });

  it('degrades to one lookup per row when the batched lookup fails', async () => {
    vi.mocked(logger.warn).mockClear();
    const failing = fakeBatchService({
      lookupError: { message: 'db down' },
      uploads: [
        { id: UPLOAD_ID, storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
        { id: UPLOAD_ID_2, storage_path: 'user-1/direct-uploads/upload-2.mp4', user_id: 'user-1', status: 'ready' },
      ],
    });
    const failed = await resolveSlotMediaBatch(failing.service, 'user-1', [
      { slotId: 'slot-1', row: batchUploadRow(UPLOAD_ID) },
      { slotId: 'slot-2', row: batchUploadRow(UPLOAD_ID_2) },
    ]);
    expect(failed).toEqual([
      { kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID },
      { kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID_2 },
    ]);
    expect(failing.inFn).toHaveBeenCalledTimes(1);
    expect(failing.eqFn.mock.calls.map((call) => call[1])).toEqual([UPLOAD_ID, UPLOAD_ID_2]);
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] media upload lookup failed', {
      uploadCount: 2,
      error: 'db down',
    });

    const throwing = fakeBatchService({ throwOnFrom: true });
    const thrown = await resolveSlotMediaBatch(throwing.service, 'user-1', [
      { slotId: 'slot-1', row: batchUploadRow(UPLOAD_ID) },
    ]);
    expect(thrown).toEqual([{ kind: 'upload', url: null, contentType: 'video/mp4', uploadId: UPLOAD_ID }]);
    expect(throwing.createSignedUrl).not.toHaveBeenCalled();
    expect(throwing.from).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] media upload lookup failed', {
      uploadCount: 1,
      error: 'boom',
    });
    expect(logger.warn).toHaveBeenCalledWith('[post-detail] media preview lookup failed', {
      slotId: 'slot-1',
      error: 'boom',
    });
  });

  it('excludes a legacy storage-path media ref from the batch lookup', async () => {
    vi.mocked(logger.warn).mockClear();
    const { service, inFn, createSignedUrl } = fakeBatchService({
      uploads: [
        { id: UPLOAD_ID, storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
      ],
    });
    const media = await resolveSlotMediaBatch(service, 'user-1', [
      { slotId: 'slot-legacy', row: batchUploadRow('review-demo/3.mp4') },
      { slotId: 'slot-1', row: batchUploadRow(UPLOAD_ID) },
    ]);
    expect(media).toEqual([
      { kind: 'upload', url: null, contentType: 'video/mp4', uploadId: null },
      { kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4', uploadId: UPLOAD_ID },
    ]);
    expect(inFn).toHaveBeenCalledTimes(1);
    expect(inFn).toHaveBeenCalledWith('id', [UPLOAD_ID]);
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
