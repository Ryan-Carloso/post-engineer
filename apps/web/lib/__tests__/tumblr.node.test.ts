import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTumblrAuthorizationUrl,
  buildTumblrMultipart,
  buildTumblrNpfContent,
  buildTumblrNpfPayload,
  createTumblrPost,
  exchangeTumblrCode,
  fetchTumblrBlogInfo,
  fetchTumblrUserBlogs,
  refreshTumblrToken,
  tumblrPostUrl,
  TUMBLR_AUTHORIZE_URL,
  TUMBLR_SCOPES,
  TUMBLR_TEXT_MAX_CHARS,
  TUMBLR_TOKEN_URL,
} from '@/lib/tumblr';
import { TumblrError } from '@/lib/errors';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

beforeEach(() => {
  vi.stubEnv('TUMBLR_CLIENT_ID', 'tumblr-client-id');
  vi.stubEnv('TUMBLR_CLIENT_SECRET', 'tumblr-client-secret');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Tumblr OAuth URLs and tokens', () => {
  it('builds the authorization URL with the required scopes, state and redirect', () => {
    const url = new URL(buildTumblrAuthorizationUrl('state-1', 'https://app.example/api/tumblr-connect/callback'));
    expect(`${url.origin}${url.pathname}`).toBe(TUMBLR_AUTHORIZE_URL);
    expect(url.searchParams.get('client_id')).toBe('tumblr-client-id');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('basic write offline_access');
    expect([...TUMBLR_SCOPES]).toEqual(['basic', 'write', 'offline_access']);
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example/api/tumblr-connect/callback');
  });

  it('exchanges the code against the fixed token URL with form credentials', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 2520,
        token_type: 'bearer',
        scope: 'basic write offline_access',
      }),
    );
    const token = await exchangeTumblrCode('auth-code', 'https://app.example/cb', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(token.accessToken).toBe('access-1');
    expect(token.refreshToken).toBe('refresh-1');
    expect(token.expiresInSeconds).toBe(2520);
    expect(token.expiresAt.getTime()).toBeGreaterThan(Date.now() + 2500 * 1000);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(TUMBLR_TOKEN_URL);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    const form = new URLSearchParams(String(init.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('client_id')).toBe('tumblr-client-id');
    expect(form.get('client_secret')).toBe('tumblr-client-secret');
    expect(form.get('code')).toBe('auth-code');
    expect(form.get('redirect_uri')).toBe('https://app.example/cb');
  });

  it('rotates the refresh token through the refresh grant', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 2520 }),
    );
    const token = await refreshTumblrToken('refresh-1', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(token.accessToken).toBe('access-2');
    expect(token.refreshToken).toBe('refresh-2');
    const form = new URLSearchParams(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('refresh-1');
  });

  it('rejects an authorization code answer without an access token', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ expires_in: 2520 }));
    await expect(
      exchangeTumblrCode('c', undefined, { fetchImpl: fetchMock as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'token_error' });
  });

  it('rejects an authorization code answer without a refresh token', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ access_token: 'access-1', expires_in: 2520, scope: 'basic write offline_access' }),
    );
    await expect(
      exchangeTumblrCode('c', undefined, { fetchImpl: fetchMock as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'token_error', status: 502 });
  });

  it.each(['basic write', 'basic offline_access', ''])(
    'rejects an authorization code answer that does not grant write and offline_access (scope %j)',
    async (scope) => {
      const fetchMock = vi.fn(async () =>
        jsonResponse({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 2520, scope }),
      );
      await expect(
        exchangeTumblrCode('c', undefined, { fetchImpl: fetchMock as unknown as typeof fetch }),
      ).rejects.toMatchObject({ code: 'token_error', status: 502 });
    },
  );

  it('accepts a refresh response that omits the refresh token and scope', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ access_token: 'access-2', expires_in: 2520 }));
    const token = await refreshTumblrToken('refresh-1', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(token.accessToken).toBe('access-2');
    expect(token.refreshToken).toBeUndefined();
  });

  it('fails explicitly when the client credentials are missing', async () => {
    vi.stubEnv('TUMBLR_CLIENT_ID', '');
    expect(() => buildTumblrAuthorizationUrl('s')).toThrow('TUMBLR_ENV_MISSING: TUMBLR_CLIENT_ID');
  });
});

describe('Tumblr blog identity', () => {
  it('lists blogs using the UUID as identifier and keeps the blog name and avatar', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        response: {
          user: {
            blogs: [
              { uuid: 'blog-uuid-1', name: 'alpha', title: 'Alpha Blog', url: 'https://alpha.tumblr.com', avatar: [{ url: 'https://a.example/avatar.png' }] },
              { name: 'legacy', title: '', avatar: [] },
            ],
          },
        },
      }),
    );
    const blogs = await fetchTumblrUserBlogs('access-1', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(blogs).toEqual([
      { identifier: 'blog-uuid-1', uuid: 'blog-uuid-1', name: 'alpha', title: 'Alpha Blog', url: 'https://alpha.tumblr.com', avatarUrl: 'https://a.example/avatar.png' },
      { identifier: 'legacy', uuid: undefined, name: 'legacy', title: null, url: null, avatarUrl: null },
    ]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.tumblr.com/v2/user/info');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer access-1');
  });

  it('fails when Tumblr returns no blogs', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ response: { user: { blogs: [] } } }));
    await expect(
      fetchTumblrUserBlogs('access-1', { fetchImpl: fetchMock as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'api_error' });
  });

  it('fetches the selected blog info by identifier', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ response: { blog: { uuid: 'uuid-9', name: 'beta', title: 'Beta' } } }),
    );
    const blog = await fetchTumblrBlogInfo('uuid-9', 'access-1', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(blog.identifier).toBe('uuid-9');
    expect(blog.name).toBe('beta');
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('https://api.tumblr.com/v2/blog/uuid-9/info');
  });
});

describe('Tumblr NPF payload', () => {
  it('builds text and image blocks with published state and no tags', () => {
    const payload = buildTumblrNpfPayload('  hello world  ', 'image/png');
    expect(payload).toEqual({
      content: [
        { type: 'image', media: [{ type: 'image/png', identifier: 'media-1' }] },
        { type: 'text', text: 'hello world' },
      ],
      state: 'published',
    });
    expect('tags' in payload).toBe(false);
  });

  it('builds video blocks with a singular media object for MP4 and MOV only', () => {
    expect(buildTumblrNpfContent('', 'video/mp4')).toEqual([
      { type: 'video', media: { type: 'video/mp4', identifier: 'media-1' } },
    ]);
    expect(buildTumblrNpfContent('', 'video/quicktime')[0]).toMatchObject({
      type: 'video',
      media: { type: 'video/quicktime', identifier: 'media-1' },
    });
    expect(() => buildTumblrNpfContent('', 'image/gif')).toThrow(TumblrError);
  });

  it('rejects text over the character limit instead of truncating', () => {
    const long = 'a'.repeat(TUMBLR_TEXT_MAX_CHARS + 1);
    expect(() => buildTumblrNpfPayload(long)).toThrow(TumblrError);
    expect(long).toHaveLength(TUMBLR_TEXT_MAX_CHARS + 1);
    expect(() => buildTumblrNpfPayload('a'.repeat(TUMBLR_TEXT_MAX_CHARS))).not.toThrow();
  });

  it('rejects oversized image and video files', () => {
    const bigImage = new Blob([PNG_BYTES], { type: 'image/png' });
    Object.defineProperty(bigImage, 'size', { value: 8 * 1024 * 1024 + 1 });
    expect(() => buildTumblrMultipart('x', { bytes: bigImage, contentType: 'image/png' })).toThrow(TumblrError);
    const bigVideo = new Uint8Array(1);
    Object.defineProperty(bigVideo, 'byteLength', { value: 200 * 1024 * 1024 + 1 });
    expect(() => buildTumblrMultipart('x', { bytes: bigVideo, contentType: 'video/mp4' })).toThrow(TumblrError);
  });

  it('puts json first and names the file part with the media identifier', async () => {
    const form = buildTumblrMultipart('caption', { bytes: PNG_BYTES, contentType: 'image/png', filename: 'pic.png' });
    const entries = [...form.entries()];
    expect(entries.map(([name]) => name)).toEqual(['json', 'media-1']);
    const payload = JSON.parse(String(entries[0][1])) as { content: Array<Record<string, unknown>>; state: string };
    expect(payload.state).toBe('published');
    const media = payload.content[0].media as Array<{ identifier: string }>;
    expect(entries[1][0]).toBe(media[0].identifier);
    expect(entries[1][1]).toBeInstanceOf(Blob);
    expect((entries[1][1] as File).name).toBe('pic.png');
    expect(payload.content[1]).toEqual({ type: 'text', text: 'caption' });
  });

  it('builds one image block with every carousel image and one file part per image', async () => {
    const form = buildTumblrMultipart('caption', [
      { bytes: PNG_BYTES, contentType: 'image/png', filename: 'one.png' },
      { bytes: PNG_BYTES, contentType: 'image/png', filename: 'two.png' },
    ]);
    const entries = [...form.entries()];
    expect(entries.map(([name]) => name)).toEqual(['json', 'media-1', 'media-2']);
    const payload = JSON.parse(String(entries[0][1])) as { content: Array<Record<string, unknown>> };
    expect(payload.content[0]).toEqual({
      type: 'image',
      media: [
        { type: 'image/png', identifier: 'media-1' },
        { type: 'image/png', identifier: 'media-2' },
      ],
    });
    expect((entries[1][1] as File).name).toBe('one.png');
    expect((entries[2][1] as File).name).toBe('two.png');
  });

  it('rejects a carousel that mixes a video in', () => {
    expect(() =>
      buildTumblrMultipart('caption', [
        { bytes: PNG_BYTES, contentType: 'image/png' },
        { bytes: MP4_BYTES, contentType: 'video/mp4' },
      ]),
    ).toThrow(TumblrError);
  });

  it('names the video file part with the singular media identifier', async () => {
    const form = buildTumblrMultipart('caption', { bytes: MP4_BYTES, contentType: 'video/mp4', filename: 'clip.mp4' });
    const entries = [...form.entries()];
    expect(entries.map(([name]) => name)).toEqual(['json', 'media-1']);
    const payload = JSON.parse(String(entries[0][1])) as { content: Array<Record<string, unknown>> };
    expect(payload.content[0]).toEqual({
      type: 'video',
      media: { type: 'video/mp4', identifier: 'media-1' },
    });
    expect(entries[1][1]).toBeInstanceOf(Blob);
  });

  it('builds the public post URL from the blog name and post id', () => {
    expect(tumblrPostUrl('alpha', '12345')).toBe('https://alpha.tumblr.com/post/12345');
    expect(tumblrPostUrl('alpha.tumblr.com', '12345')).toBe('https://alpha.tumblr.com/post/12345');
    expect(tumblrPostUrl('', '12345')).toBeNull();
  });
});

describe('createTumblrPost', () => {
  it('publishes NPF multipart against the fixed API origin and returns the post URL', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ response: { id: 987654 } }));
    const created = await createTumblrPost({
      blogIdentifier: 'blog-uuid-1',
      blogName: 'alpha',
      accessToken: 'access-1',
      text: 'hello',
      media: { bytes: MP4_BYTES, contentType: 'video/mp4' },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(created).toEqual({ id: '987654', url: 'https://alpha.tumblr.com/post/987654' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.tumblr.com/v2/blog/blog-uuid-1/posts');
    expect(init.redirect).toBe('manual');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer access-1');
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    const payload = JSON.parse(String(form.get('json'))) as { state: string; content: Array<Record<string, unknown>> };
    expect(payload.state).toBe('published');
    const media = payload.content[0].media as { identifier: string };
    expect(form.get(media.identifier)).toBeInstanceOf(Blob);
  });

  it('publishes a carousel from mediaItems alone, without a primary media', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ response: { id: 555 } }));
    const created = await createTumblrPost({
      blogIdentifier: 'blog-uuid-1',
      blogName: 'alpha',
      accessToken: 'access-1',
      text: 'two photos',
      mediaItems: [
        { bytes: JPEG_BYTES, contentType: 'image/jpeg' },
        { bytes: PNG_BYTES, contentType: 'image/png' },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(created.id).toBe('555');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    const payload = JSON.parse(String(form.get('json'))) as { content: Array<Record<string, unknown>> };
    const media = payload.content[0].media as Array<{ identifier: string }>;
    expect(media).toHaveLength(2);
    expect(form.get(media[0].identifier)).toBeInstanceOf(Blob);
    expect(form.get(media[1].identifier)).toBeInstanceOf(Blob);
  });

  it('publishes a captionless carousel from mediaItems alone', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ response: { id: 556 } }));
    const created = await createTumblrPost({
      blogIdentifier: 'blog-uuid-1',
      blogName: 'alpha',
      accessToken: 'access-1',
      text: '',
      mediaItems: [
        { bytes: JPEG_BYTES, contentType: 'image/jpeg' },
        { bytes: PNG_BYTES, contentType: 'image/png' },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(created.id).toBe('556');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBeInstanceOf(FormData);
  });

  it('treats a 2xx response with no post id as publish_unknown', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ response: { id: null } }));
    await expect(
      createTumblrPost({
        blogIdentifier: 'uuid',
        blogName: 'alpha',
        accessToken: 'access-1',
        text: 'hello',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({
      code: 'publish_unknown',
      status: 502,
    });
  });

  it('rejects an empty post without text or media before calling Tumblr', async () => {
    const fetchMock = vi.fn();
    await expect(
      createTumblrPost({
        blogIdentifier: 'uuid',
        blogName: 'alpha',
        accessToken: 'access-1',
        text: '   ',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'content_rejected' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid blog name or a missing blog identifier before calling Tumblr', async () => {
    const fetchMock = vi.fn();
    await expect(
      createTumblrPost({
        blogIdentifier: 'uuid',
        blogName: 'not a blog name',
        accessToken: 'access-1',
        text: 'hello',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'api_error', status: 400 });
    await expect(
      createTumblrPost({
        blogIdentifier: '   ',
        blogName: 'alpha',
        accessToken: 'access-1',
        text: 'hello',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'api_error', status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
