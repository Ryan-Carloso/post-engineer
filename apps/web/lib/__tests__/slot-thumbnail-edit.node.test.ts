import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const store = vi.hoisted(() => ({
  getUpload: vi.fn(),
  updateUpload: vi.fn(async () => true),
}));

vi.mock('@/lib/videos/signed-upload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/videos/signed-upload')>();
  return { ...actual, createSupabaseVideoUploadStore: () => store };
});

vi.mock('@/lib/videos/thumbnail-upload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/videos/thumbnail-upload')>();
  return {
    ...actual,
    thumbnailRowIssue: vi.fn(() => null),
    readThumbnailUpload: vi.fn(async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' })),
  };
});

vi.mock('@/lib/videos/upload-slot-reference', () => ({
  assertThumbnailNotScheduled: vi.fn(async () => undefined),
}));

vi.mock('@/lib/videos/upload-storage', () => ({
  createVideoUploadStorage: vi.fn(() => ({ open: vi.fn() })),
}));

import { keepSlotThumbnail, readSlotThumbnail } from '../slot-thumbnail-edit';
import { thumbnailRowIssue } from '@/lib/videos/thumbnail-upload';
import { assertThumbnailNotScheduled } from '@/lib/videos/upload-slot-reference';
import { VideoUploadError } from '@/lib/videos/signed-upload';

const USER_ID = 'user-1';
const UPLOAD_ID = '872827cb-6345-45b8-8153-60924092a648';

const READY_ROW = {
  id: UPLOAD_ID,
  user_id: USER_ID,
  status: 'ready',
  storage_path: 'thumb.jpg',
  declared_content_type: 'image/jpeg',
  detected_content_type: 'image/jpeg',
  size_bytes: 12,
};

describe('readSlotThumbnail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(thumbnailRowIssue).mockReturnValue(null);
    store.getUpload.mockResolvedValue(READY_ROW);
  });

  it('returns the bytes of a ready thumbnail upload the caller owns', async () => {
    const result = await readSlotThumbnail({} as SupabaseClient, USER_ID, UPLOAD_ID);

    expect(result).toMatchObject({ ok: true, thumbnail: { contentType: 'image/jpeg' } });
  });

  it('refuses a value that is not an upload id', async () => {
    const result = await readSlotThumbnail({} as SupabaseClient, USER_ID, 'thumb-1');

    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(store.getUpload).not.toHaveBeenCalled();
  });

  it('refuses an upload of another user as not found', async () => {
    store.getUpload.mockResolvedValue({ ...READY_ROW, user_id: 'someone-else' });

    expect(await readSlotThumbnail({} as SupabaseClient, USER_ID, UPLOAD_ID)).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it('refuses an upload that is still pending as not ready', async () => {
    store.getUpload.mockResolvedValue({ ...READY_ROW, status: 'pending' });

    expect(await readSlotThumbnail({} as SupabaseClient, USER_ID, UPLOAD_ID)).toMatchObject({
      ok: false,
      status: 409,
      error: 'That thumbnail upload is not ready yet.',
      code: 'VIDEO_UPLOAD_NOT_READY',
    });
  });

  it('refuses an upload that was already consumed', async () => {
    store.getUpload.mockResolvedValue({ ...READY_ROW, status: 'consumed' });

    expect(await readSlotThumbnail({} as SupabaseClient, USER_ID, UPLOAD_ID)).toMatchObject({
      ok: false,
      status: 409,
      error: 'That thumbnail upload was already used.',
      code: 'VIDEO_UPLOAD_CONSUMED',
    });
  });

  it('refuses a file that is not a YouTube thumbnail', async () => {
    vi.mocked(thumbnailRowIssue).mockReturnValue('The thumbnail must be a JPEG or PNG image of at most 2 MB.');

    expect(await readSlotThumbnail({} as SupabaseClient, USER_ID, UPLOAD_ID)).toMatchObject({
      ok: false,
      status: 400,
      code: 'THUMBNAIL_INVALID',
    });
  });

  it('refuses a thumbnail already attached to another post', async () => {
    vi.mocked(assertThumbnailNotScheduled).mockRejectedValueOnce(
      new VideoUploadError('thumbnailUploadId: already scheduled', 409, 'VIDEO_UPLOAD_SCHEDULED'),
    );

    expect(await readSlotThumbnail({} as SupabaseClient, USER_ID, UPLOAD_ID)).toMatchObject({
      ok: false,
      status: 409,
      code: 'VIDEO_UPLOAD_SCHEDULED',
    });
  });
});

describe('keepSlotThumbnail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the upload for a day from now and never from the slot time', async () => {
    const now = new Date('2026-12-01T00:00:00.000Z');

    await keepSlotThumbnail(UPLOAD_ID, now);

    expect(store.updateUpload).toHaveBeenCalledWith(UPLOAD_ID, 'ready', {
      expires_at: '2026-12-02T00:00:00.000Z',
    });
  });
});
