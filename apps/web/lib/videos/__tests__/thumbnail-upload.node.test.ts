import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { YOUTUBE_THUMBNAIL_MAX_BYTES } from '@/lib/contracts/thumbnail';
import { VideoUploadError, type VideoUploadStorage } from '@/lib/videos/signed-upload';
import { THUMBNAIL_INVALID_CODE, readThumbnailUpload, thumbnailRowIssue } from '@/lib/videos/thumbnail-upload';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function storageWith(bytes: Uint8Array | null) {
  const release = vi.fn(async () => undefined);
  const open = vi.fn(async () => (bytes === null ? null : { blob: new Blob([new Uint8Array(bytes)]), release }));
  return { storage: { open } as unknown as VideoUploadStorage, open, release };
}

const ROW = { storage_path: 'u1/direct-uploads/t1.jpg', declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' };

describe('thumbnailRowIssue', () => {
  it('accepts a JPEG and a PNG at or under 2 MB, and a row whose size is not known yet', () => {
    expect(thumbnailRowIssue({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg', size_bytes: 1000 })).toBeNull();
    expect(thumbnailRowIssue({ declared_content_type: 'image/png', detected_content_type: null, size_bytes: YOUTUBE_THUMBNAIL_MAX_BYTES })).toBeNull();
    expect(thumbnailRowIssue({ declared_content_type: 'image/png', detected_content_type: 'image/png', size_bytes: null })).toBeNull();
  });

  it('refuses a video, an unknown type and an upload over 2 MB', () => {
    const base = { declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg', size_bytes: 10 };
    expect(thumbnailRowIssue({ ...base, declared_content_type: 'video/mp4', detected_content_type: 'video/mp4' })).toContain('JPEG or PNG');
    expect(thumbnailRowIssue({ ...base, declared_content_type: null, detected_content_type: null })).toContain('JPEG or PNG');
    expect(thumbnailRowIssue({ ...base, size_bytes: YOUTUBE_THUMBNAIL_MAX_BYTES + 1 })).toContain('2 MB');
  });

  it('judges the detected type over the declared one', () => {
    expect(thumbnailRowIssue({ declared_content_type: 'image/jpeg', detected_content_type: 'video/mp4', size_bytes: 10 })).not.toBeNull();
  });
});

describe('readThumbnailUpload', () => {
  it('downloads and verifies the stored image, then releases it', async () => {
    const { storage, open, release } = storageWith(JPEG);
    const thumbnail = await readThumbnailUpload(storage, ROW);
    expect(open).toHaveBeenCalledWith('u1/direct-uploads/t1.jpg', YOUTUBE_THUMBNAIL_MAX_BYTES);
    expect(thumbnail.contentType).toBe('image/jpeg');
    expect(thumbnail.buffer.equals(Buffer.from(JPEG))).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('throws a 400 VIDEO_UPLOAD_FILE_MISSING when the file is gone', async () => {
    await expect(readThumbnailUpload(storageWith(null).storage, ROW)).rejects.toMatchObject({ status: 400, code: 'VIDEO_UPLOAD_FILE_MISSING' });
  });

  it('throws THUMBNAIL_INVALID when the bytes are not the declared image', async () => {
    const error = await readThumbnailUpload(storageWith(PNG).storage, ROW).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VideoUploadError);
    expect(error).toMatchObject({ status: 400, code: THUMBNAIL_INVALID_CODE });
  });

  it('throws THUMBNAIL_INVALID for an empty file', async () => {
    await expect(readThumbnailUpload(storageWith(new Uint8Array()).storage, ROW)).rejects.toMatchObject({ code: THUMBNAIL_INVALID_CODE });
  });

  it('turns an oversize object into THUMBNAIL_INVALID and passes other storage errors through', async () => {
    const { storage, open } = storageWith(JPEG);
    open.mockRejectedValueOnce(new VideoUploadError('too large', 413, 'VIDEO_UPLOAD_TOO_LARGE'));
    await expect(readThumbnailUpload(storage, ROW)).rejects.toMatchObject({ status: 400, code: THUMBNAIL_INVALID_CODE });
    open.mockRejectedValueOnce(new VideoUploadError('down', 502, 'VIDEO_UPLOAD_STORAGE_FAILED'));
    await expect(readThumbnailUpload(storage, ROW)).rejects.toMatchObject({ status: 502 });
  });
});
