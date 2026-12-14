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


  it('returns null for an empty, invalid or unbaseable URL', async () => {
    await expect(loadImage('   ')).resolves.toBeNull();
    await expect(loadImage('not a url')).resolves.toBeNull();
    await expect(loadImage('/avatar.png', { baseUrl: 'not a url' })).resolves.toBeNull();
  });

  it('returns null for a response without a body or with a non-2xx status', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(loadImage('https://yt3.ggpht.com/empty.png')).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(loadImage('https://yt3.ggpht.com/missing.png')).resolves.toBeNull();
  });

  it('stops reading a stream that exceeds the source cap', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream({
      start(controller) {
        for (let index = 0; index < 11; index += 1) controller.enqueue(chunk);
        controller.close();
      },
    });
    fetchMock.mockResolvedValue(new Response(stream, { status: 200 }));
    await expect(loadImage('https://yt3.ggpht.com/huge.png')).resolves.toBeNull();
  });

  it('rejects a redirect without a location, an invalid location and a redirect loop', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302 }));
    await expect(loadImage('https://yt3.ggpht.com/no-location.png')).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://[::1' } }));
    await expect(loadImage('https://yt3.ggpht.com/bad-location.png')).resolves.toBeNull();
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://yt3.ggpht.com/loop.png' } }));
    await expect(loadImage('https://yt3.ggpht.com/loop-start.png')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('rejects an unsupported format and invalid image bytes', async () => {
    const tiff = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123456' } })
      .tiff()
      .toBuffer();
    fetchMock.mockResolvedValueOnce(new Response(tiff, { status: 200, headers: { 'content-type': 'image/tiff' } }));
    await expect(loadImage('https://yt3.ggpht.com/a.tiff')).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response(Buffer.from('not an image'), { status: 200 }));
    await expect(loadImage('https://yt3.ggpht.com/a.bin')).resolves.toBeNull();
  });

  it('drops an expired cache entry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      fetchMock.mockResolvedValue(imageResponse(PNG));
      await loadImage('https://yt3.ggpht.com/cache.png');
      vi.setSystemTime(Date.now() + 6 * 60 * 1000);
      await loadImage('https://yt3.ggpht.com/cache.png');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('caches a loaded image by URL', async () => {
    fetchMock.mockResolvedValue(imageResponse(PNG));
    const first = await loadImage('https://yt3.ggpht.com/a.png');
    const second = await loadImage('https://yt3.ggpht.com/a.png');
    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
