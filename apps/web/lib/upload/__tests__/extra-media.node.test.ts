import { describe, it, expect, vi, beforeEach } from 'vitest';

const { uploadPublishMedia, deletePublishMedia, sniffPublishMedia, resolveStoredPublishMedia } = vi.hoisted(() => ({
  uploadPublishMedia: vi.fn(async () => 'https://cdn.example/staged.jpg'),
  deletePublishMedia: vi.fn(async () => undefined),
  sniffPublishMedia: vi.fn(),
  resolveStoredPublishMedia: vi.fn(),
}));

vi.mock('@/lib/upload/publish-media', () => ({ uploadPublishMedia, deletePublishMedia }));
vi.mock('@/lib/upload/publish-media-file', () => ({
  MAX_IMAGE_UPLOAD_BYTES: 8 * 1024 * 1024,
  resolveStoredPublishMedia,
  sniffPublishMedia,
}));

import { hasExtraMedia, stageExtraImageUrls } from '@/lib/upload/extra-media';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
const TEXT = new TextEncoder().encode('not an image');

function formWith(files: File[]): FormData {
  const form = new FormData();
  for (const file of files) form.append('file', file);
  return form;
}

describe('hasExtraMedia', () => {
  it('is false for a single file and for a stray storedMediaBuckets field', () => {
    const single = formWith([new File([JPEG], 'one.jpg', { type: 'image/jpeg' })]);
    expect(hasExtraMedia(single, 'file')).toBe(false);
    single.append('storedMediaBuckets', 'uploads');
    expect(hasExtraMedia(single, 'file')).toBe(false);
  });

  it('is true for stored paths and for more than one file', () => {
    const stored = formWith([new File([JPEG], 'one.jpg', { type: 'image/jpeg' })]);
    stored.append('storedMediaPaths', 'scheduled-media/user-1/a.jpg');
    expect(hasExtraMedia(stored, 'file')).toBe(true);
    const two = formWith([
      new File([JPEG], 'one.jpg', { type: 'image/jpeg' }),
      new File([JPEG], 'two.jpg', { type: 'image/jpeg' }),
    ]);
    expect(hasExtraMedia(two, 'file')).toBe(true);
  });
});

describe('stageExtraImageUrls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveStoredPublishMedia.mockResolvedValue(null);
    sniffPublishMedia.mockImplementation((buffer: Buffer, type: string) =>
      type === 'image/jpeg'
        ? { kind: 'image', buffer, contentType: 'image/jpeg', extension: 'jpg' }
        : null,
    );
  });

  it('ignores a stray storedMediaBuckets field and stages file extras', async () => {
    const form = formWith([
      new File([JPEG], 'one.jpg', { type: 'image/jpeg' }),
      new File([JPEG], 'two.jpg', { type: 'image/jpeg' }),
    ]);
    form.append('storedMediaBuckets', 'uploads');
    const result = await stageExtraImageUrls(form, 'instagram', 'user-1', 'file');
    expect(result).toEqual({ ok: true, urls: ['https://cdn.example/staged.jpg'] });
    expect(uploadPublishMedia).toHaveBeenCalledTimes(1);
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

  it('resolves stored extras and caps them at the provider limit', async () => {
    resolveStoredPublishMedia.mockImplementation(async ({ path }: { path: unknown }) => ({
      ok: true,
      kind: 'image',
      url: `https://cdn.example/${String(path)}`,
    }));
    const form = new FormData();
    form.append('file', new File([JPEG], 'one.jpg', { type: 'image/jpeg' }));
    for (const name of ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']) {
      form.append('storedMediaPaths', `scheduled-media/user-1/${name}`);
      form.append('storedMediaBuckets', 'uploads');
    }
    const result = await stageExtraImageUrls(form, 'mastodon', 'user-1', 'file');
    expect(result).toEqual({
      ok: true,
      urls: [
        'https://cdn.example/scheduled-media/user-1/a.jpg',
        'https://cdn.example/scheduled-media/user-1/b.jpg',
        'https://cdn.example/scheduled-media/user-1/c.jpg',
      ],
    });
    expect(uploadPublishMedia).not.toHaveBeenCalled();
  });

  it('rejects stored extras when paths and buckets counts differ', async () => {
    const form = new FormData();
    form.append('storedMediaPaths', 'scheduled-media/user-1/a.jpg');
    const result = await stageExtraImageUrls(form, 'instagram', 'user-1', 'file');
    expect(result).toEqual({
      ok: false,
      error: 'storedMediaPaths and storedMediaBuckets must be sent together',
    });
  });

  it('rejects a stored extra that is not an image', async () => {
    resolveStoredPublishMedia.mockResolvedValue({ ok: true, kind: 'video', url: 'https://cdn.example/clip.mp4' });
    const form = new FormData();
    form.append('storedMediaPaths', 'scheduled-media/user-1/clip.mp4');
    form.append('storedMediaBuckets', 'uploads');
    const result = await stageExtraImageUrls(form, 'instagram', 'user-1', 'file');
    expect(result).toEqual({ ok: false, error: 'Carousel posts accept images only' });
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
