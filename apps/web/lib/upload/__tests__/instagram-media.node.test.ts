import { describe, it, expect, vi, beforeEach } from 'vitest';

const { stageExtraImageUrls } = vi.hoisted(() => ({ stageExtraImageUrls: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/upload/extra-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/upload/extra-media')>()),
  stageExtraImageUrls,
}));
vi.mock('@/lib/upload/publish-media', () => ({
  presignPublishMedia: vi.fn(async () => 'https://cdn.example/archive.mp4'),
  uploadPublishMedia: vi.fn(async () => 'https://cdn.example/staged.jpg'),
}));
vi.mock('@/lib/upload/publish-media-file', () => ({
  resolveStoredPublishMedia: vi.fn(async () => null),
}));

import { instagramCarouselUrls } from '@/lib/upload/instagram-media';
import { ValidationError } from '@/lib/errors';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

function formWith(files: File[]): FormData {
  const form = new FormData();
  for (const file of files) form.append('file', file);
  return form;
}

describe('instagramCarouselUrls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects a video primary with stored extra images instead of dropping them', async () => {
    const form = formWith([new File([JPEG], 'clip.mp4', { type: 'video/mp4' })]);
    form.append('storedMediaPaths', 'scheduled-media/user-1/extra.jpg');
    form.append('storedMediaBuckets', 'uploads');
    await expect(instagramCarouselUrls(form, 'user-1', 'https://cdn.example/clip.mp4', true)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(stageExtraImageUrls).not.toHaveBeenCalled();
  });

  it('rejects a video primary with extra files before staging anything', async () => {
    const form = formWith([
      new File([JPEG], 'clip.mp4', { type: 'video/mp4' }),
      new File([JPEG], 'extra.jpg', { type: 'image/jpeg' }),
    ]);
    await expect(instagramCarouselUrls(form, 'user-1', 'https://cdn.example/clip.mp4', true)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(stageExtraImageUrls).not.toHaveBeenCalled();
  });

  it('returns the primary plus staged extras for an image primary', async () => {
    stageExtraImageUrls.mockResolvedValue({ ok: true, urls: ['https://cdn.example/extra.jpg'] });
    const form = formWith([new File([JPEG], 'one.jpg', { type: 'image/jpeg' })]);
    await expect(instagramCarouselUrls(form, 'user-1', 'https://cdn.example/one.jpg', false)).resolves.toEqual([
      'https://cdn.example/one.jpg',
      'https://cdn.example/extra.jpg',
    ]);
  });
});
