import { describe, it, expect, vi, beforeEach } from 'vitest';

const { uploadPublishMedia, deletePublishMedia, sniffPublishMedia } = vi.hoisted(() => ({
  uploadPublishMedia: vi.fn(async () => 'https://cdn.example/staged.jpg'),
  deletePublishMedia: vi.fn(async () => undefined),
  sniffPublishMedia: vi.fn(),
}));

vi.mock('@/lib/upload/publish-media', () => ({ uploadPublishMedia, deletePublishMedia }));
vi.mock('@/lib/upload/publish-media-file', () => ({
  MAX_IMAGE_UPLOAD_BYTES: 8 * 1024 * 1024,
  resolveStoredPublishMedia: vi.fn(async () => null),
  sniffPublishMedia,
}));

import { stageExtraImageUrls } from '@/lib/upload/extra-media';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
const TEXT = new TextEncoder().encode('not an image');

function formWith(files: File[]): FormData {
  const form = new FormData();
  for (const file of files) form.append('file', file);
  return form;
}

describe('stageExtraImageUrls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sniffPublishMedia.mockImplementation((buffer: Buffer, type: string) =>
      type === 'image/jpeg'
        ? { kind: 'image', buffer, contentType: 'image/jpeg', extension: 'jpg' }
        : null,
    );
  });

  it('stages every extra image after the primary', async () => {
    const form = formWith([
      new File([JPEG], 'one.jpg', { type: 'image/jpeg' }),
      new File([JPEG], 'two.jpg', { type: 'image/jpeg' }),
    ]);
    const result = await stageExtraImageUrls(form, 'instagram', 'user-1', 'file');
    expect(result).toEqual({ ok: true, urls: ['https://cdn.example/staged.jpg'] });
    expect(uploadPublishMedia).toHaveBeenCalledTimes(1);
    expect(deletePublishMedia).not.toHaveBeenCalled();
  });

  it('stages at most the provider cap of extras', async () => {
    const files = Array.from({ length: 8 }, (_, index) => new File([JPEG], `p${index}.jpg`, { type: 'image/jpeg' }));
    const result = await stageExtraImageUrls(formWith(files), 'mastodon', 'user-1', 'file');
    expect(result.ok).toBe(true);
    expect(uploadPublishMedia).toHaveBeenCalledTimes(3);
  });

  it('deletes already staged extras and rethrows when an upload fails mid-loop', async () => {
    vi.mocked(uploadPublishMedia)
      .mockResolvedValueOnce('https://cdn.example/staged.jpg')
      .mockRejectedValueOnce(new Error('r2 down'));
    const form = formWith([
      new File([JPEG], 'one.jpg', { type: 'image/jpeg' }),
      new File([JPEG], 'two.jpg', { type: 'image/jpeg' }),
      new File([JPEG], 'three.jpg', { type: 'image/jpeg' }),
    ]);
    await expect(stageExtraImageUrls(form, 'instagram', 'user-1', 'file')).rejects.toThrow('r2 down');
    expect(deletePublishMedia).toHaveBeenCalledTimes(1);
  });

  it('deletes already staged extras when a later file is not an image', async () => {
    const form = formWith([
      new File([JPEG], 'one.jpg', { type: 'image/jpeg' }),
      new File([JPEG], 'two.jpg', { type: 'image/jpeg' }),
      new File([TEXT], 'three.txt', { type: 'text/plain' }),
    ]);
    const result = await stageExtraImageUrls(form, 'instagram', 'user-1', 'file');
    expect(result.ok).toBe(false);
    expect(uploadPublishMedia).toHaveBeenCalledTimes(1);
    expect(deletePublishMedia).toHaveBeenCalledTimes(1);
    expect(deletePublishMedia).toHaveBeenCalledWith(expect.stringMatching(/^instagram\/\d+_[0-9a-f]{8}\.jpg$/));
  });
});
