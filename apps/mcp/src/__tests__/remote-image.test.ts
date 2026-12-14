import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearImageCache, loadImage } from '../remote-image.js';

let PNG: Buffer;
let PNG_DATA_URL: string;

beforeAll(async () => {
  PNG = await sharp({
    create: { width: 4, height: 4, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 1 } },
  })
    .png()
    .toBuffer();
  PNG_DATA_URL = `data:image/png;base64,${PNG.toString('base64')}`;
});

function imageResponse(body: Buffer): Response {
  return new Response(body, { status: 200, headers: { 'content-type': 'image/png' } });
}

const fetchMock = vi.fn();

beforeEach(() => {
  clearImageCache();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadImage', () => {
  it('decodes an image data URL and re-encodes it as a small JPEG', async () => {
    const image = await loadImage(PNG_DATA_URL);
    expect(image).not.toBeNull();
    expect(image?.mimeType).toBe('image/jpeg');
    const output = Buffer.from(image?.data ?? '', 'base64');
    expect(output.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(image?.bytes).toBe(output.length);
  });

  it('rejects a data URL that is not a supported raster image', async () => {
    await expect(loadImage('data:image/svg+xml;base64,PHN2Zy8+')).resolves.toBeNull();
    await expect(loadImage('data:image/png;base64,bm90IGFuIGltYWdl')).resolves.toBeNull();
  });

  it('rejects hosts outside the image allowlist', async () => {
    await expect(loadImage('https://evil.example/a.png')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects plain HTTP, IP literals and credentials', async () => {
    await expect(loadImage('http://yt3.ggpht.com/a.png')).resolves.toBeNull();
    await expect(loadImage('https://127.0.0.1/a.png')).resolves.toBeNull();
    await expect(loadImage('https://user:pass@yt3.ggpht.com/a.png')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('resolves a relative path against the Post Engineer base URL', async () => {
    fetchMock.mockResolvedValue(imageResponse(PNG));
    const image = await loadImage('/avatar.png', { baseUrl: 'https://post-engineer.com' });
    expect(image).not.toBeNull();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://post-engineer.com/avatar.png');
  });

  it('allows the configured local base origin over HTTP', async () => {
    fetchMock.mockResolvedValue(imageResponse(PNG));
    const image = await loadImage('http://127.0.0.1:3000/avatar.png', { baseUrl: 'http://127.0.0.1:3000' });
    expect(image).not.toBeNull();
  });

  it('resizes a large image to the 256 px edge', async () => {
    const large = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 20, g: 40, b: 60 } },
    })
      .png()
      .toBuffer();
    fetchMock.mockResolvedValue(imageResponse(large));
    const image = await loadImage('https://yt3.ggpht.com/large.png');
    expect(image).not.toBeNull();
    const metadata = await sharp(Buffer.from(image?.data ?? '', 'base64')).metadata();
    expect(metadata.width).toBe(256);
    expect(metadata.height).toBe(192);
  });

  it('follows a redirect to an allowed image host', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://i.ytimg.com/a.png' } }))
      .mockResolvedValueOnce(imageResponse(PNG));
    const image = await loadImage('https://yt3.ggpht.com/redirect.png');
    expect(image).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe('https://i.ytimg.com/a.png');
  });

  it('rejects a redirect to a host outside the allowlist', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://evil.example/a.png' } }));
    await expect(loadImage('https://yt3.ggpht.com/redirect.png')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a declared body above the source limit without reading it', async () => {
    fetchMock.mockResolvedValue(
      new Response(PNG, { status: 200, headers: { 'content-length': String(11 * 1024 * 1024) } }),
    );
    await expect(loadImage('https://yt3.ggpht.com/huge.png')).resolves.toBeNull();
  });

  it('returns null when the fetch fails', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    await expect(loadImage('https://yt3.ggpht.com/a.png')).resolves.toBeNull();
  });

  it('caches a loaded image by URL', async () => {
    fetchMock.mockResolvedValue(imageResponse(PNG));
    const first = await loadImage('https://yt3.ggpht.com/a.png');
    const second = await loadImage('https://yt3.ggpht.com/a.png');
    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
