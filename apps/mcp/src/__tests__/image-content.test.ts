import { beforeEach, describe, expect, it, vi } from 'vitest';

const loadImage = vi.hoisted(() => vi.fn());

vi.mock('../remote-image.js', () => ({ loadImage }));

import { buildImageBlocks } from '../image-content.js';

const IMAGE = { data: 'YWJj', mimeType: 'image/jpeg', bytes: 3 };

beforeEach(() => {
  loadImage.mockReset();
  loadImage.mockResolvedValue(IMAGE);
});

describe('buildImageBlocks', () => {
  it('puts each label immediately before its image, in source order', async () => {
    const blocks = await buildImageBlocks([
      { label: 'first:', url: 'https://a.test/1.png' },
      { label: 'second:', url: 'https://a.test/2.png' },
    ]);
    expect(blocks).toEqual([
      { type: 'text', text: 'first:' },
      { type: 'image', data: IMAGE.data, mimeType: IMAGE.mimeType },
      { type: 'text', text: 'second:' },
      { type: 'image', data: IMAGE.data, mimeType: IMAGE.mimeType },
    ]);
  });

  it('caps the number of images and skips duplicate or empty URLs', async () => {
    const blocks = await buildImageBlocks(
      [
        { label: 'one:', url: 'https://a.test/1.png' },
        { label: 'duplicate:', url: 'https://a.test/1.png' },
        { label: 'empty:', url: '   ' },
        { label: 'two:', url: 'https://a.test/2.png' },
        { label: 'three:', url: 'https://a.test/3.png' },
      ],
      { maxImages: 2 },
    );
    expect(blocks.filter((block) => block.type === 'image')).toHaveLength(2);
    expect(blocks[0]).toEqual({ type: 'text', text: 'one:' });
    expect(blocks[2]).toEqual({ type: 'text', text: 'two:' });
    expect(loadImage).toHaveBeenCalledTimes(2);
  });

  it('skips a failed image without dropping the others', async () => {
    loadImage.mockImplementation(async (url: string) =>
      url.includes('missing') ? null : IMAGE,
    );
    const blocks = await buildImageBlocks([
      { label: 'missing:', url: 'https://a.test/missing.png' },
      { label: 'ok:', url: 'https://a.test/ok.png' },
    ]);
    expect(blocks).toEqual([
      { type: 'text', text: 'ok:' },
      { type: 'image', data: IMAGE.data, mimeType: IMAGE.mimeType },
    ]);
  });

  it('skips an image loader that rejects', async () => {
    loadImage.mockRejectedValueOnce(new Error('boom'));
    await expect(buildImageBlocks([{ label: 'a:', url: 'https://a.test/a.png' }])).resolves.toEqual([]);
  });

  it('passes the base URL through and falls back to a generic label', async () => {
    await buildImageBlocks([{ label: '  ', url: '/avatar.png' }], { baseUrl: 'https://post-engineer.com' });
    expect(loadImage).toHaveBeenCalledWith('/avatar.png', { baseUrl: 'https://post-engineer.com' });
    expect((await buildImageBlocks([{ label: '  ', url: '/avatar.png' }]))[0]).toEqual({
      type: 'text',
      text: 'Image:',
    });
  });

  it('returns nothing for an empty source list or a zero cap', async () => {
    await expect(buildImageBlocks([])).resolves.toEqual([]);
    await expect(buildImageBlocks([{ label: 'a:', url: 'https://a.test/a.png' }], { maxImages: 0 })).resolves.toEqual([]);
    expect(loadImage).not.toHaveBeenCalled();
  });
});
