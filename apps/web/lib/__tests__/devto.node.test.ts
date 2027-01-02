import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/outbound-fetch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/outbound-fetch')>();
  return { ...actual, outboundFetch: vi.fn() };
});

import { DevtoError, TimeoutError, ValidationError } from '@/lib/errors';
import { outboundFetch } from '@/lib/outbound-fetch';
import {
  DEVTO_API_VERSION,
  DEVTO_IMAGE_MAX_BYTES,
  buildDevtoBodyMarkdown,
  createDevtoArticle,
  getDevtoUser,
  parseRetryAfter,
  supportedDevtoImageContentType,
  uploadDevtoImage,
  validateDevtoImage,
} from '@/lib/devto';

const API_KEY = 'devto-secret-api-key';
const USER = { id: 42, username: 'alice', name: 'Alice Example', profile_image: 'https://media2.dev.to/alice.png' };

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function requestHeaders(call: number): Record<string, string> {
  const init = vi.mocked(outboundFetch).mock.calls[call]?.[1];
  const headers = init?.headers;
  expect(headers).toBeDefined();
  return headers as Record<string, string>;
}

describe('Dev.to client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getDevtoUser', () => {
    it('validates the key against /users/me with the v1 Accept header and api-key', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(jsonResponse(USER));

      const user = await getDevtoUser(API_KEY);

      expect(user).toEqual({
        id: '42',
        username: 'alice',
        name: 'Alice Example',
        profileImage: 'https://media2.dev.to/alice.png',
      });
      expect(outboundFetch).toHaveBeenCalledTimes(1);
      const [url, init] = vi.mocked(outboundFetch).mock.calls[0] ?? [];
      expect(url).toBe('https://dev.to/api/users/me');
      expect(init?.method).toBe('GET');
      expect(init?.redirect).toBe('manual');
      expect(requestHeaders(0)).toMatchObject({
        Accept: DEVTO_API_VERSION,
        'api-key': API_KEY,
      });
    });

    it('falls back to the username for a blank name and accepts a null avatar', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        jsonResponse({ id: 7, username: ' bob ', name: '   ', profile_image: null }),
      );

      await expect(getDevtoUser(API_KEY)).resolves.toEqual({
        id: '7',
        username: 'bob',
        name: 'bob',
        profileImage: '',
      });
    });

    it.each([
      [{ id: 7, username: 'bob', name: null, profile_image: null }],
      [{ id: 8, username: 'carol', profile_image: null }],
      [{ id: 9, username: 'dave', name: null }],
    ])('falls back to the username when the display name is absent %j', async (payload) => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(jsonResponse(payload));
      await expect(getDevtoUser(API_KEY)).resolves.toMatchObject({
        username: payload.username,
        name: payload.username,
        profileImage: '',
      });
    });

    it.each([
      [{ id: '42', username: 'alice', name: 'Alice', profile_image: null }],
      [{ id: 0, username: 'alice', name: 'Alice', profile_image: null }],
      [{ id: 1.5, username: 'alice', name: 'Alice', profile_image: null }],
      [{ id: 42, username: '  ', name: 'Alice', profile_image: null }],
      [{ id: 42, username: 'alice', name: 7, profile_image: null }],
      [{ id: 42, username: 'alice', name: 'Alice', profile_image: 9 }],
      [],
      null,
    ])('rejects an invalid profile payload %j', async (payload) => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(jsonResponse(payload));
      await expect(getDevtoUser(API_KEY)).rejects.toMatchObject({
        name: 'DevtoError',
        code: 'invalid_response',
        statusCode: 502,
      });
    });

    it.each([
      [401, 'invalid_credentials'],
      [403, 'invalid_credentials'],
      [422, 'invalid_credentials'],
      [429, 'rate_limited'],
      [500, 'transient'],
      [503, 'transient'],
    ])('maps HTTP %i on the profile request to %s without exposing the response body', async (status, code) => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        jsonResponse({ error: `raw body containing ${API_KEY}` }, status),
      );

      const error = await getDevtoUser(API_KEY).then(
        () => null,
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(DevtoError);
      expect(error).toMatchObject({ code, statusCode: status });
      expect((error as Error).message).not.toContain(API_KEY);
      expect((error as Error).message).not.toContain('raw body');
    });

    it('parses a Retry-After header on a 429 rate limit', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '45' }),
      );

      await expect(getDevtoUser(API_KEY)).rejects.toMatchObject({
        code: 'rate_limited',
        statusCode: 429,
        retryAfterSeconds: 45,
      });
    });

    it('follows only same-origin GET redirects and keeps the api-key header', async () => {
      vi.mocked(outboundFetch)
        .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://dev.to/api/users/me?from=1' } }))
        .mockResolvedValueOnce(jsonResponse(USER));

      await getDevtoUser(API_KEY);

      expect(outboundFetch).toHaveBeenCalledTimes(2);
      expect(vi.mocked(outboundFetch).mock.calls[1]?.[0]).toBe('https://dev.to/api/users/me?from=1');
      expect(requestHeaders(1)).toMatchObject({ Accept: DEVTO_API_VERSION, 'api-key': API_KEY });
    });

    it('rejects a cross-origin redirect before calling the new host, so the key never leaks', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
      );

      await expect(getDevtoUser(API_KEY)).rejects.toMatchObject({
        code: 'invalid_response',
        statusCode: 502,
      });
      expect(outboundFetch).toHaveBeenCalledTimes(1);
    });

    it('rejects a redirect loop after five hops', async () => {
      vi.mocked(outboundFetch).mockImplementation(async () =>
        new Response(null, { status: 302, headers: { location: 'https://dev.to/api/users/me' } }),
      );

      await expect(getDevtoUser(API_KEY)).rejects.toMatchObject({ code: 'invalid_response' });
      expect(outboundFetch).toHaveBeenCalledTimes(6);
    });

    it('treats a timeout or network failure on the profile request as transient', async () => {
      vi.mocked(outboundFetch).mockRejectedValueOnce(new TimeoutError('timed out', 30_000));
      await expect(getDevtoUser(API_KEY)).rejects.toMatchObject({ code: 'transient', statusCode: 504 });

      vi.mocked(outboundFetch).mockRejectedValueOnce(new TypeError('fetch failed'));
      await expect(getDevtoUser(API_KEY)).rejects.toMatchObject({ code: 'transient', statusCode: 502 });
    });
  });

  describe('image validation and upload', () => {
    it('accepts the documented image types and infers from the extension when the type is missing', () => {
      expect(supportedDevtoImageContentType('image/png', 'photo.png')).toBe('image/png');
      expect(supportedDevtoImageContentType('image/jpeg', 'photo.jpeg')).toBe('image/jpeg');
      expect(supportedDevtoImageContentType('image/gif', 'a.gif')).toBe('image/gif');
      expect(supportedDevtoImageContentType('image/webp', 'a.webp')).toBe('image/webp');
      expect(supportedDevtoImageContentType('image/x-icon', 'a.ico')).toBe('image/x-icon');
      expect(supportedDevtoImageContentType('image/bmp', 'a.bmp')).toBe('image/bmp');
      expect(supportedDevtoImageContentType('image/x-adobe-dng', 'a.dng')).toBe('image/x-adobe-dng');
      expect(supportedDevtoImageContentType('', 'photo.JPEG')).toBe('image/jpeg');
      expect(supportedDevtoImageContentType('application/octet-stream', 'photo.webp')).toBe('image/webp');
      expect(supportedDevtoImageContentType('', 'photo.ico')).toBe('image/x-icon');
      expect(supportedDevtoImageContentType('', 'photo.bmp')).toBe('image/bmp');
      expect(supportedDevtoImageContentType('', 'photo.dng')).toBe('image/x-adobe-dng');
      expect(supportedDevtoImageContentType('video/mp4', 'clip.mp4')).toBeNull();
      expect(supportedDevtoImageContentType('', 'notes.txt')).toBeNull();
    });

    it('rejects video, unsupported types and files over 25 MB', () => {
      expect(() => validateDevtoImage(new Blob(['x'], { type: 'video/mp4' }), 'clip.mp4')).toThrow(DevtoError);
      expect(() => validateDevtoImage(new Blob(['x'], { type: 'image/svg+xml' }), 'x.svg')).toThrow(DevtoError);
      const big = new Blob(['x'], { type: 'image/png' });
      Object.defineProperty(big, 'size', { value: DEVTO_IMAGE_MAX_BYTES + 1 });
      expect(() => validateDevtoImage(big, 'big.png')).toThrow(DevtoError);
      expect(() => validateDevtoImage(new Blob(['x'], { type: 'image/png' }), 'ok.png')).not.toThrow();
    });

    it('uploads the image as multipart field "image" to /api/images with the v1 headers', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        jsonResponse({ url: 'https://media2.dev.to/uploaded/image.png' }, 201),
      );
      const file = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });

      await expect(uploadDevtoImage({ apiKey: API_KEY, file, filename: 'cover.png' })).resolves.toEqual({
        url: 'https://media2.dev.to/uploaded/image.png',
      });

      expect(outboundFetch).toHaveBeenCalledTimes(1);
      const [url, init] = vi.mocked(outboundFetch).mock.calls[0] ?? [];
      expect(url).toBe('https://dev.to/api/images');
      expect(init?.method).toBe('POST');
      expect(init?.redirect).toBe('manual');
      expect(requestHeaders(0)).toMatchObject({ Accept: DEVTO_API_VERSION, 'api-key': API_KEY });
      const body = init?.body;
      expect(body).toBeInstanceOf(FormData);
      const uploaded = (body as FormData).get('image');
      expect(uploaded).toBeInstanceOf(File);
      expect((uploaded as File).name).toBe('cover.png');
      expect((uploaded as File).type).toBe('image/png');
    });

    it('rejects a video or missing image type before touching the network', async () => {
      await expect(
        uploadDevtoImage({ apiKey: API_KEY, file: new Blob(['x'], { type: 'video/mp4' }), filename: 'clip.mp4' }),
      ).rejects.toMatchObject({ code: 'content_rejected', statusCode: 415 });
      expect(outboundFetch).not.toHaveBeenCalled();
    });

    it.each([
      [429, 'rate_limited', 30],
      [422, 'content_rejected', undefined],
      [400, 'content_rejected', undefined],
      [503, 'transient', undefined],
      [401, 'invalid_credentials', undefined],
    ] as const)('maps upload HTTP %i to %s', async (status, code, retryAfterSeconds) => {
      const headers: Record<string, string> = status === 429 ? { 'retry-after': String(retryAfterSeconds) } : {};
      vi.mocked(outboundFetch).mockResolvedValueOnce(jsonResponse({ error: 'upstream body' }, status, headers));
      const file = new Blob(['x'], { type: 'image/png' });

      const error = await uploadDevtoImage({ apiKey: API_KEY, file, filename: 'a.png' }).then(
        () => null,
        (caught: unknown) => caught,
      );

      expect(error).toMatchObject({ code, statusCode: status });
      if (retryAfterSeconds !== undefined) {
        expect(error).toMatchObject({ retryAfterSeconds });
      }
      expect((error as Error).message).not.toContain('upstream body');
    });

    it('rejects a missing, malformed or non-https image URL', async () => {
      const file = new Blob(['x'], { type: 'image/png' });
      for (const payload of [{}, { url: '' }, { url: 42 }, { url: 'http://media2.dev.to/a.png' }, { url: 'not a url' }]) {
        vi.mocked(outboundFetch).mockResolvedValueOnce(jsonResponse(payload, 201));
        await expect(uploadDevtoImage({ apiKey: API_KEY, file, filename: 'a.png' })).rejects.toMatchObject({
          code: 'invalid_response',
          statusCode: 502,
        });
      }
    });

    it('does not follow a POST redirect', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        new Response(null, { status: 307, headers: { location: 'https://dev.to/api/images' } }),
      );
      const file = new Blob(['x'], { type: 'image/png' });
      await expect(uploadDevtoImage({ apiKey: API_KEY, file, filename: 'a.png' })).rejects.toMatchObject({
        code: 'invalid_response',
      });
      expect(outboundFetch).toHaveBeenCalledTimes(1);
    });

    it('treats an upload timeout as transient', async () => {
      vi.mocked(outboundFetch).mockRejectedValueOnce(new TimeoutError('timed out', 120_000));
      const file = new Blob(['x'], { type: 'image/png' });
      await expect(uploadDevtoImage({ apiKey: API_KEY, file, filename: 'a.png' })).rejects.toMatchObject({
        code: 'transient',
        statusCode: 504,
      });
    });
  });

  describe('buildDevtoBodyMarkdown', () => {
    it('normalizes line endings, trims lines and keeps paragraph breaks', () => {
      expect(buildDevtoBodyMarkdown('  first line  \r\nsecond line\r\n\r\n  third  ')).toBe(
        'first line\nsecond line\n\nthird',
      );
      expect(buildDevtoBodyMarkdown('   \n\n  ')).toBe('');
    });

    it('escapes raw HTML, Markdown, Liquid and front matter so the article cannot inject fields', () => {
      const input = [
        '---',
        'title: hacked',
        'published: false',
        '---',
        '',
        '<script>alert(1)</script>',
        '',
        '![x](https://evil.test/x.png)',
        '',
        '[click](javascript:alert(2))',
        '',
        '{% assign owned = true %}',
      ].join('\r\n');

      const markdown = buildDevtoBodyMarkdown(input);

      expect(markdown.startsWith('---')).toBe(false);
      expect(markdown.startsWith('\\-\\-\\-')).toBe(true);
      expect(markdown).not.toContain('<script>');
      expect(markdown).not.toContain('![x](');
      expect(markdown).not.toContain('[click](');
      expect(markdown).not.toContain('{%');
      expect(markdown).not.toContain('%}');
      expect(markdown).toContain('&lt;script&gt;alert\\(1\\)&lt;/script&gt;');
      expect(markdown).toContain('&#123;% assign owned = true %&#125;');
      expect(markdown).toContain('\\!\\[x\\]\\(https\\://evil\\.test/x\\.png\\)');
      expect(markdown).toContain('\\[click\\]\\(javascript\\:alert\\(2\\)\\)');
      expect(markdown).toContain('title\\: hacked');
    });

    it('escapes ampersands and markdown syntax characters deterministically', () => {
      expect(buildDevtoBodyMarkdown('a & b_*`~|#+\\ ')).toBe('a &amp; b\\_\\*\\`\\~\\|\\#\\+\\\\');
      expect(buildDevtoBodyMarkdown('1. item')).toBe('1\\. item');
      expect(buildDevtoBodyMarkdown('line\nline')).toBe('line\nline');
      expect(buildDevtoBodyMarkdown('a\n\n\nb')).toBe('a\n\nb');
    });
  });

  describe('createDevtoArticle', () => {
    it('posts the article envelope with published true, body_markdown and main_image only', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        jsonResponse(
          {
            id: 987,
            url: 'https://dev.to/alice/my-article-2j5',
            slug: 'my-article-2j5',
            canonical_url: 'https://dev.to/alice/canonical',
          },
          201,
        ),
      );

      const result = await createDevtoArticle({
        apiKey: API_KEY,
        title: '  My title  ',
        description: 'Hello <world>\n\nSecond paragraph',
        mainImageUrl: 'https://media2.dev.to/image.png',
      });

      expect(result).toEqual({
        id: '987',
        url: 'https://dev.to/alice/my-article-2j5',
        slug: 'my-article-2j5',
        canonicalUrl: 'https://dev.to/alice/canonical',
      });

      expect(outboundFetch).toHaveBeenCalledTimes(1);
      const [url, init] = vi.mocked(outboundFetch).mock.calls[0] ?? [];
      expect(url).toBe('https://dev.to/api/articles');
      expect(init?.method).toBe('POST');
      expect(init?.redirect).toBe('manual');
      expect(requestHeaders(0)).toMatchObject({
        Accept: DEVTO_API_VERSION,
        'api-key': API_KEY,
        'content-type': 'application/json',
      });
      const payload = JSON.parse(String(init?.body)) as { article: Record<string, unknown> };
      expect(payload).toEqual({
        article: {
          title: 'My title',
          body_markdown: 'Hello &lt;world&gt;\n\nSecond paragraph',
          published: true,
          main_image: 'https://media2.dev.to/image.png',
        },
      });
      expect(payload.article).not.toHaveProperty('tags');
      expect(payload.article).not.toHaveProperty('canonical_url');
      expect(payload.article).not.toHaveProperty('cover_image');
    });

    it('omits main_image when none is provided', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        jsonResponse({ id: 1, url: 'https://dev.to/alice/post' }, 201),
      );
      await createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' });
      const payload = JSON.parse(String(vi.mocked(outboundFetch).mock.calls[0]?.[1]?.body)) as {
        article: Record<string, unknown>;
      };
      expect(payload.article).not.toHaveProperty('main_image');
    });

    it('requires a title and a non-empty description before calling Dev.to', async () => {
      await expect(
        createDevtoArticle({ apiKey: API_KEY, title: '  ', description: 'Body' }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        createDevtoArticle({ apiKey: API_KEY, title: 'Title', description: '   ' }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(outboundFetch).not.toHaveBeenCalled();
    });

    it.each([
      [401, 'invalid_credentials'],
      [403, 'invalid_credentials'],
      [422, 'content_rejected'],
      [400, 'content_rejected'],
      [429, 'rate_limited'],
      [408, 'publish_unknown'],
      [500, 'publish_unknown'],
      [503, 'publish_unknown'],
      [504, 'publish_unknown'],
    ])('maps article HTTP %i to %s', async (status, code) => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(jsonResponse({ error: 'raw upstream text' }, status));
      const error = await createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' }).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toMatchObject({ code, statusCode: status });
      expect((error as Error).message).not.toContain('raw upstream text');
      expect((error as Error).message).not.toContain(API_KEY);
    });

    it.each([
      ['the error text', jsonResponse({ error: 'Validation failed: Title is too long', status: 422 }, 422), 'Dev.to rejected the article (422). Validation failed: Title is too long'],
      ['the message text', jsonResponse({ message: 'Canonical url has already been taken' }, 422), 'Dev.to rejected the article (422). Canonical url has already been taken'],
      ['a list of errors', jsonResponse({ errors: ['Title is too long', 7, 'Tag is invalid'] }, 400), 'Dev.to rejected the article (400). Title is too long; Tag is invalid'],
      ['only the status for an HTML page', new Response('<html>blocked</html>', { status: 422 }), 'Dev.to rejected the article (422).'],
      ['only the status for an empty body', new Response(null, { status: 422 }), 'Dev.to rejected the article (422).'],
      ['only the status for an unknown JSON shape', jsonResponse(['x'], 422), 'Dev.to rejected the article (422).'],
    ])('keeps %s of a rejection as the error detail', async (_name, response, detail) => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(response);
      await expect(createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' })).rejects.toMatchObject({
        code: 'content_rejected',
        detail,
      });
    });

    it.each([
      ['keeps only the status when the text repeats the API key', `bad ${API_KEY}`, 'Dev.to rejected the article (422).'],
      ['hides other secrets in the text', 'bad token=abc123456', 'Dev.to rejected the article (422). bad token=[redacted]'],
      ['limits the size of the text', 'x'.repeat(900), `Dev.to rejected the article (422). ${'x'.repeat(265)}`],
    ])('%s', async (_name, text, detail) => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(jsonResponse({ error: text }, 422));
      await expect(createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' })).rejects.toMatchObject({ detail });
    });

    it('maps an article timeout or abort to publish_unknown instead of transient', async () => {
      vi.mocked(outboundFetch).mockRejectedValueOnce(new TimeoutError('timed out', 30_000));
      await expect(createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' })).rejects.toMatchObject({
        code: 'publish_unknown',
        statusCode: 504,
      });

      const abort = new Error('aborted');
      abort.name = 'AbortError';
      vi.mocked(outboundFetch).mockRejectedValueOnce(abort);
      await expect(createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' })).rejects.toMatchObject({
        code: 'publish_unknown',
        statusCode: 504,
      });
    });

    it.each([
      ['malformed JSON', new Response('{not json', { status: 201 })],
      ['missing id and url', jsonResponse({}, 201)],
      ['non-numeric id', jsonResponse({ id: '987', url: 'https://dev.to/alice/post' }, 201)],
      ['non-https url', jsonResponse({ id: 1, url: 'http://dev.to/alice/post' }, 201)],
      ['blank url', jsonResponse({ id: 1, url: '' }, 201)],
      ['null body', jsonResponse(null, 201)],
    ])('maps a malformed 2xx article response (%s) to publish_unknown', async (_name, response) => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(response);
      await expect(createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' })).rejects.toMatchObject({
        code: 'publish_unknown',
        statusCode: 502,
      });
    });

    it('does not follow a redirect on the article POST', async () => {
      vi.mocked(outboundFetch).mockResolvedValueOnce(
        new Response(null, { status: 307, headers: { location: 'https://dev.to/api/articles' } }),
      );
      await expect(createDevtoArticle({ apiKey: API_KEY, title: 'T', description: 'Body' })).rejects.toMatchObject({
        code: 'invalid_response',
      });
      expect(outboundFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('parseRetryAfter', () => {
    it('parses seconds and HTTP dates, rejecting blanks and junk', () => {
      expect(parseRetryAfter('45')).toBe(45);
      expect(parseRetryAfter(' 0 ')).toBe(0);
      expect(parseRetryAfter(null)).toBeUndefined();
      expect(parseRetryAfter('')).toBeUndefined();
      expect(parseRetryAfter('abc')).toBeUndefined();
      const now = Date.parse('2026-01-01T00:00:10Z');
      expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:40 GMT', now)).toBe(30);
      expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(0);
    });
  });
});
