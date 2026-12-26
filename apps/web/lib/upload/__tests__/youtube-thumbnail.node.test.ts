import { describe, expect, it, vi } from 'vitest';

const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => ({ logger: { warn, info: vi.fn(), error: vi.fn() } }));

import { YOUTUBE_THUMBNAIL_MAX_BYTES } from '@/lib/contracts/thumbnail';
import { ValidationError } from '@/lib/errors';
import { attemptThumbnail, checkThumbnailBytes, classifyThumbnailError, readThumbnailField } from '../youtube-thumbnail';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function formWith(file: File | string): FormData {
  const form = new FormData();
  form.append('thumbnail', file);
  return form;
}

describe('checkThumbnailBytes', () => {
  it('accepts a JPEG and a PNG whose bytes match the declared type', () => {
    expect(checkThumbnailBytes(JPEG, 'image/jpeg')).toEqual({ ok: true, value: { buffer: JPEG, contentType: 'image/jpeg' } });
    expect(checkThumbnailBytes(PNG, 'image/png')).toMatchObject({ ok: true });
  });

  it('rejects a type YouTube does not take as a thumbnail', () => {
    expect(checkThumbnailBytes(JPEG, 'image/webp')).toMatchObject({ ok: false, error: expect.stringContaining('JPEG or PNG') });
    expect(checkThumbnailBytes(JPEG, 'video/mp4')).toMatchObject({ ok: false });
  });

  it('rejects empty bytes and bytes over the 2 MB limit', () => {
    expect(checkThumbnailBytes(Buffer.alloc(0), 'image/jpeg')).toMatchObject({ ok: false });
    const oversized = Buffer.concat([JPEG, Buffer.alloc(YOUTUBE_THUMBNAIL_MAX_BYTES)]);
    expect(checkThumbnailBytes(oversized, 'image/jpeg')).toMatchObject({ ok: false, error: expect.stringContaining('2 MB') });
    const atLimit = Buffer.concat([JPEG, Buffer.alloc(YOUTUBE_THUMBNAIL_MAX_BYTES - JPEG.length)]);
    expect(checkThumbnailBytes(atLimit, 'image/jpeg')).toMatchObject({ ok: true });
  });

  it('rejects bytes whose magic type differs from the declared type', () => {
    expect(checkThumbnailBytes(PNG, 'image/jpeg')).toMatchObject({ ok: false, error: expect.stringContaining('does not match') });
  });
});

describe('readThumbnailField', () => {
  it('returns null when the form has no thumbnail', async () => {
    expect(await readThumbnailField(new FormData())).toBeNull();
  });

  it('reads a valid thumbnail file', async () => {
    const thumbnail = await readThumbnailField(formWith(new File([JPEG], 'cover.jpg', { type: 'image/jpeg' })));
    expect(thumbnail?.contentType).toBe('image/jpeg');
    expect(thumbnail?.buffer.equals(JPEG)).toBe(true);
  });

  it('throws a ValidationError naming the thumbnail field for a value that is not a file', async () => {
    await expect(readThumbnailField(formWith('cover.jpg'))).rejects.toMatchObject({ name: 'ValidationError', field: 'thumbnail' });
  });

  it('throws a ValidationError for a file over the limit before reading its bytes', async () => {
    const big = new File([new Uint8Array(YOUTUBE_THUMBNAIL_MAX_BYTES + 1)], 'big.jpg', { type: 'image/jpeg' });
    await expect(readThumbnailField(formWith(big))).rejects.toBeInstanceOf(ValidationError);
  });

  it('throws a ValidationError for a file whose bytes are not the declared image', async () => {
    await expect(readThumbnailField(formWith(new File([PNG], 'cover.jpg', { type: 'image/jpeg' })))).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('classifyThumbnailError', () => {
  it('maps a 403 to the unverified channel code and any other failure to the generic code', () => {
    expect(classifyThumbnailError({ code: 403 })).toBe('THUMBNAIL_CHANNEL_UNVERIFIED');
    expect(classifyThumbnailError({ response: { status: 403 } })).toBe('THUMBNAIL_CHANNEL_UNVERIFIED');
    expect(classifyThumbnailError({ code: 500 })).toBe('THUMBNAIL_FAILED');
    expect(classifyThumbnailError(new Error('socket hang up'))).toBe('THUMBNAIL_FAILED');
  });
});

describe('attemptThumbnail', () => {
  const thumbnail = { buffer: JPEG, contentType: 'image/jpeg' as const };

  it('does nothing without a thumbnail', async () => {
    const run = vi.fn();
    expect(await attemptThumbnail({ accountId: 'UC1', videoId: 'v1', thumbnail: null }, run)).toEqual({});
    expect(run).not.toHaveBeenCalled();
  });

  it('runs the upload and reports no warning when it succeeds', async () => {
    const run = vi.fn(async () => undefined);
    expect(await attemptThumbnail({ accountId: 'UC1', videoId: 'v1', thumbnail }, run)).toEqual({});
    expect(run).toHaveBeenCalledWith(thumbnail);
  });

  it('keeps the video and returns a warning with a scrubbed log when YouTube refuses', async () => {
    warn.mockClear();
    const refusal = Object.assign(new Error('forbidden Bearer ya29.secret-token'), { code: 403 });
    const result = await attemptThumbnail({ accountId: 'UC1', videoId: 'v1', thumbnail }, async () => {
      throw refusal;
    });
    expect(result).toEqual({ warnings: ['THUMBNAIL_CHANNEL_UNVERIFIED'] });
    expect(warn).toHaveBeenCalledTimes(1);
    const [message, fields] = warn.mock.calls[0] as [string, Record<string, unknown>];
    expect(message).toBe('upload-content: thumbnail failed, the video stays published');
    expect(fields).toMatchObject({ provider: 'youtube', account_id: 'UC1', videoId: 'v1', code: 'THUMBNAIL_CHANNEL_UNVERIFIED' });
    expect(String(fields.error)).not.toContain('ya29.secret-token');
  });
});
