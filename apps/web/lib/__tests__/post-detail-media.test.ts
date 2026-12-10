import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveCustomThumbnailUrl, resolveSlotMedia, signUploadPreviewUrl } from '../post-detail-media';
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

const UPLOAD_ROW = { media_kind: 'upload', media_ref: 'upload-1', media_content_type: 'video/mp4', status: 'ready' };

describe('resolveSlotMedia', () => {
  it('signs the stored file of a ready upload slot for its owner', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4' });
    expect(storageFrom).toHaveBeenCalledWith('videos');
  });

  it('signs an image published as an upload as an image', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.jpg', user_id: 'user-1', status: 'ready' },
      signedUrl: 'https://signed.test/pic.jpg',
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'upload', media_ref: 'upload-1', media_content_type: 'image/jpeg', status: 'ready',
    });
    expect(media).toEqual({ kind: 'image', url: 'https://signed.test/pic.jpg', contentType: 'image/jpeg' });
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
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4' });
  });

  it('returns no preview url when the upload lookup fails', async () => {
    const { service } = fakeService({ lookupError: { message: 'db down' } });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4' });
  });

  it('returns no preview url when the storage client throws', async () => {
    const throwing = {
      from: () => { throw new Error('boom'); },
      storage: { from: () => { throw new Error('boom'); } },
    } as unknown as SupabaseClient;
    const media = await resolveSlotMedia(throwing, 'slot-1', 'user-1', UPLOAD_ROW);
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4' });
  });

  it('signs the stored file of an awaiting_approval upload slot', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'awaiting_approval' });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4' });
    expect(storageFrom).toHaveBeenCalledWith('videos');
  });

  it('signs a scheduled image of an awaiting_approval slot', async () => {
    const { service, storageFrom } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      media_kind: 'image', media_ref: 'scheduled-media/user-1/pic.jpg', media_content_type: 'image/jpeg', status: 'awaiting_approval',
    });
    expect(media).toEqual({ kind: 'image', url: 'https://signed.test/video.mp4', contentType: 'image/jpeg' });
    expect(storageFrom).toHaveBeenCalledWith('uploads');
  });

  it('signs the stored file of a failed upload slot while its media is retained', async () => {
    const { service, storageFrom } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'ready' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      ...UPLOAD_ROW, status: 'failed', media_expires_at: '2030-01-01T00:00:00.000Z',
    });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4' });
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
    expect(media).toEqual({ kind: 'image', url: 'https://signed.test/video.mp4', contentType: 'image/jpeg' });
    expect(storageFrom).toHaveBeenCalledWith('uploads');
  });

  it('signs a claimed upload of a failed slot while its media is retained', async () => {
    const { service } = fakeService({
      upload: { storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: 'user-1', status: 'consumed' },
    });
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', {
      ...UPLOAD_ROW, status: 'failed', media_expires_at: '2030-01-01T00:00:00.000Z',
    });
    expect(media).toEqual({ kind: 'upload', url: 'https://signed.test/video.mp4', contentType: 'video/mp4' });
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
      expect(media).toEqual({ kind: 'image', url: null, contentType: 'image/jpeg' });
      expect(createSignedUrl).not.toHaveBeenCalled();
    }
  });

  it('returns no preview url for an expired slot, whose media is gone', async () => {
    const { service, from, createSignedUrl } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'expired' });
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4' });
    expect(from).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('returns no preview url for a published upload slot whose bytes were cleaned up', async () => {
    const { service, from } = fakeService({});
    const media = await resolveSlotMedia(service, 'slot-1', 'user-1', { ...UPLOAD_ROW, status: 'published' });
    expect(media).toEqual({ kind: 'upload', url: null, contentType: 'video/mp4' });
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
});

describe('resolveCustomThumbnailUrl', () => {
  const THUMB_ROW = { thumbnail_upload_id: 'thumb-1', status: 'ready' };
  const OWNED_THUMB = { storage_path: 'user-1/direct-uploads/thumb-1.jpg', user_id: 'user-1', status: 'ready' };

  it('signs the custom thumbnail of a scheduled slot', async () => {
    const { service } = fakeService({ upload: OWNED_THUMB, signedUrl: 'https://signed.test/thumb.jpg' });
    await expect(resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', THUMB_ROW)).resolves.toBe('https://signed.test/thumb.jpg');
    const awaiting = fakeService({ upload: OWNED_THUMB, signedUrl: 'https://signed.test/thumb.jpg' });
    await expect(
      resolveCustomThumbnailUrl(awaiting.service, 'slot-1', 'user-1', { ...THUMB_ROW, status: 'awaiting_approval' }),
    ).resolves.toBe('https://signed.test/thumb.jpg');
  });

  it('signs the custom thumbnail of a failed slot while its media is retained', async () => {
    const { service } = fakeService({ upload: OWNED_THUMB, signedUrl: 'https://signed.test/thumb.jpg' });
    await expect(
      resolveCustomThumbnailUrl(service, 'slot-1', 'user-1', { ...THUMB_ROW, status: 'failed' }),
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
    expect(createSignedUrl).toHaveBeenCalledWith('user-1/direct-uploads/thumb-1.jpg', 3600);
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
