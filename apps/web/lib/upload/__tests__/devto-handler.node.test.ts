import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/outbound-fetch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/outbound-fetch')>();
  return { ...actual, outboundFetch: vi.fn() };
});

vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: vi.fn(),
  touchSocialAccount: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })),
}));

vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: vi.fn(async () => undefined) }));

import { TimeoutError } from '@/lib/errors';
import { outboundFetch } from '@/lib/outbound-fetch';
import { trackApiEvent } from '@/lib/analytics';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';
import { handleDevtoUpload } from '@/lib/upload/devto-handler';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';

const USER_ID = 'user-uuid-1';
const API_KEY = 'devto-secret-key-value';
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

interface SavedCall {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body: unknown;
  signal?: AbortSignal | null;
}
const calls: SavedCall[] = [];

function imageFile(bytes: Uint8Array | readonly number[] = JPEG_BYTES, type = 'image/jpeg', name = 'cover.jpg'): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function formData(overrides: Record<string, string | File | string[]> = {}): FormData {
  const fd = new FormData();
  const merged: Record<string, unknown> = {
    devtoAccountIds: ['acct-1'],
    title: 'My Dev.to article',
    description: 'Hello <world>\n\nSecond paragraph',
    image: imageFile(),
    ...overrides,
  };
  for (const [key, value] of Object.entries(merged)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) fd.append(key, item);
    } else {
      fd.append(key, value as string | Blob);
    }
  }
  return fd;
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function recordFetch(handler: (url: string, headers: Record<string, string>, body: unknown) => Response | Promise<Response>) {
  vi.mocked(outboundFetch).mockImplementation(async (input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body;
    const url = String(input);
    calls.push({ url, method: init?.method, headers, body, signal: init?.signal ?? null });
    return handler(url, headers, body);
  });
}

function happyFetch() {
  recordFetch((url) => {
    if (url === 'https://dev.to/api/images') {
      return jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201);
    }
    if (url === 'https://dev.to/api/articles') {
      return jsonResponse(
        { id: 987, url: 'https://dev.to/alice/my-devto-article-2j5', slug: 'my-devto-article-2j5' },
        201,
      );
    }
    return jsonResponse({ error: 'unexpected' }, 500);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  vi.mocked(getSocialAccountTokens).mockResolvedValue({
    tokens: { access_token: API_KEY },
    account: {} as never,
  });
});

describe('handleDevtoUpload', () => {
  it('validates the required fields before touching any network', async () => {
    const noAccounts = await handleDevtoUpload(formData({ devtoAccountIds: [] }), USER_ID);
    expect(noAccounts).toMatchObject({
      success: false,
      results: [expect.objectContaining({ success: false, errorCode: 'content_rejected' })],
    });
    expect(noAccounts.results[0]?.error).toContain('At least one Dev.to account ID');

    const noTitle = await handleDevtoUpload(formData({ title: '   ' }), USER_ID);
    expect(noTitle.results[0]?.error).toContain('A title is required for Dev.to');

    const noDescription = await handleDevtoUpload(formData({ description: '   ' }), USER_ID);
    expect(noDescription.results[0]?.error).toContain('A description is required for Dev.to');

    const noImage = await handleDevtoUpload(formData({ image: undefined as unknown as File }), USER_ID);
    expect(noImage.results[0]).toMatchObject({
      success: false,
      error: 'An image is required for Dev.to',
      errorCode: 'content_rejected',
    });

    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(outboundFetch).not.toHaveBeenCalled();
  });

  it('accepts a caption as the description fallback', async () => {
    happyFetch();
    const fd = formData();
    fd.delete('description');
    fd.append('caption', 'Caption body');
    const res = await handleDevtoUpload(fd, USER_ID);
    expect(res.success).toBe(true);
    const articleCall = calls.find((call) => call.url === 'https://dev.to/api/articles');
    const payload = JSON.parse(String(articleCall?.body)) as { article: { body_markdown: string } };
    expect(payload.article.body_markdown).toBe('Caption body');
  });

  it('rejects video files, MP4 bytes disguised as images and oversize images before any network call', async () => {
    const video = await handleDevtoUpload(
      formData({ image: imageFile([1, 2, 3], 'video/mp4', 'clip.mp4') }),
      USER_ID,
    );
    expect(video.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(video.results[0]?.error).toContain('Dev.to does not support video');

    const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const disguised = await handleDevtoUpload(
      formData({ image: imageFile(mp4, 'image/jpeg', 'fake.jpg') }),
      USER_ID,
    );
    expect(disguised.results[0]?.error).toContain('Dev.to does not support video');

    const big = imageFile();
    Object.defineProperty(big, 'size', { value: 25 * 1024 * 1024 + 1 });
    const oversize = await handleDevtoUpload(formData({ image: big }), USER_ID);
    expect(oversize.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(oversize.results[0]?.error).toContain('25 MB');

    const unsupported = await handleDevtoUpload(
      formData({ image: new File(['<!doctype html>'], 'page.html', { type: 'text/html' }) }),
      USER_ID,
    );
    expect(unsupported.results[0]?.error).toContain('JPEG, GIF, PNG, ICO, BMP, DNG and WebP');

    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(outboundFetch).not.toHaveBeenCalled();
  });

  it('uploads the image, then publishes the article with main_image and returns the article url', async () => {
    happyFetch();
    const res = await handleDevtoUpload(formData(), USER_ID);

    expect(res).toEqual({
      success: true,
      results: [
        {
          accountId: 'acct-1',
          success: true,
          postId: '987',
          permalink: 'https://dev.to/alice/my-devto-article-2j5',
        },
      ],
    });
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), USER_ID, 'devto', 'acct-1');
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), USER_ID, 'devto', 'acct-1');
    expect(calls.map((call) => call.url)).toEqual([
      'https://dev.to/api/images',
      'https://dev.to/api/articles',
    ]);

    const upload = calls[0];
    expect(upload?.method).toBe('POST');
    expect(upload?.headers).toMatchObject({
      Accept: 'application/vnd.forem.api-v1+json',
      'api-key': API_KEY,
    });
    expect(upload?.body).toBeInstanceOf(FormData);
    const image = (upload?.body as FormData).get('image');
    expect(image).toBeInstanceOf(File);
    expect((image as File).name).toBe('cover.jpg');

    const article = calls[1];
    expect(article?.method).toBe('POST');
    expect(article?.headers).toMatchObject({
      Accept: 'application/vnd.forem.api-v1+json',
      'api-key': API_KEY,
      'content-type': 'application/json',
    });
    expect(JSON.parse(String(article?.body))).toEqual({
      article: {
        title: 'My Dev.to article',
        body_markdown: 'Hello &lt;world&gt;\n\nSecond paragraph',
        published: true,
        main_image: 'https://media2.dev.to/uploaded/cover.png',
      },
    });
  });

  it('supports PNG uploads with the sniffed type', async () => {
    happyFetch();
    const res = await handleDevtoUpload(
      formData({ image: imageFile(PNG_BYTES, 'image/png', '') }),
      USER_ID,
    );
    expect(res.success).toBe(true);
    const image = (calls[0]?.body as FormData).get('image') as File;
    expect(image.name).toBe('image.png');
    expect(image.type).toBe('image/png');
  });

  it('does not call /api/articles for a second account after the first account succeeds and the second fails', async () => {
    recordFetch((url, headers) => {
      if (headers['api-key'] === 'bad-key') {
        return jsonResponse({ error: 'raw upstream text with bad-key' }, 401);
      }
      if (url === 'https://dev.to/api/images') {
        return jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201);
      }
      return jsonResponse({ id: 987, url: 'https://dev.to/alice/post' }, 201);
    });
    vi.mocked(getSocialAccountTokens).mockImplementation(async (_supabase, _owner, _provider, accountId) => ({
      tokens: { access_token: accountId === 'acct-1' ? API_KEY : 'bad-key' },
      account: {} as never,
    }));

    const res = await handleDevtoUpload(
      formData({ devtoAccountIds: ['acct-1', 'acct-2'] }),
      USER_ID,
    );

    expect(res.success).toBe(true);
    expect(res.results).toHaveLength(2);
    expect(res.results[0]).toMatchObject({ accountId: 'acct-1', success: true, postId: '987' });
    expect(res.results[1]).toMatchObject({ accountId: 'acct-2', success: false, errorCode: 'token_expired' });
    expect(res.results[1]?.error).not.toContain('raw upstream text');
    expect(res.results[1]?.error).not.toContain('bad-key');
    expect(trackApiEvent).toHaveBeenCalledWith(
      'publish_account_unauthorized',
      expect.objectContaining({ provider: 'devto', account_id: 'acct-2', user_id: USER_ID }),
    );
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith(USER_ID, 'devto', 'acct-2');
  });

  it('reports token_missing and marks reconnect when the stored key is absent', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValueOnce({
      tokens: { access_token: '' },
      account: {} as never,
    });
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res).toMatchObject({
      success: false,
      results: [{ accountId: 'acct-1', success: false, errorCode: 'token_missing' }],
    });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith(USER_ID, 'devto', 'acct-1');
    expect(outboundFetch).not.toHaveBeenCalled();
  });

  it('maps upload 429 to upload_limit with Retry-After and does not create the article', async () => {
    recordFetch(() => jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '25' }));
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res).toMatchObject({
      success: false,
      results: [
        {
          accountId: 'acct-1',
          success: false,
          errorCode: 'upload_limit',
          retryAfterSeconds: 25,
        },
      ],
    });
    expect(res.results[0]?.error).not.toContain('slow down');
    expect(res.results[0]?.error).not.toContain(API_KEY);
    expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(0);
  });

  it.each([
    [422, 'content_rejected'],
    [400, 'content_rejected'],
    [503, 'transient'],
    [500, 'transient'],
  ] as const)('maps upload HTTP %i to %s without creating the article', async (status, errorCode) => {
    recordFetch(() => jsonResponse({ error: `raw upload body ${API_KEY}` }, status));
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({ success: false, errorCode });
    expect(res.results[0]?.error).not.toContain(API_KEY);
    expect(res.results[0]?.error).not.toContain('raw upload body');
    expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(0);
  });

  it('maps upload transient timeout to transient without creating the article', async () => {
    vi.mocked(outboundFetch).mockRejectedValueOnce(new TimeoutError('timed out', 120_000));
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({ success: false, errorCode: 'transient' });
    expect(outboundFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, 'token_expired'],
    [403, 'token_expired'],
    [422, 'content_rejected'],
    [400, 'content_rejected'],
    [429, 'upload_limit'],
    [408, 'publish_unknown'],
    [500, 'publish_unknown'],
    [503, 'publish_unknown'],
  ] as const)('maps article HTTP %i to %s without leaking provider text', async (status, errorCode) => {
    recordFetch((url) => {
      if (url === 'https://dev.to/api/images') return jsonResponse({ url: 'https://media2.dev.to/a.png' }, 201);
      return jsonResponse({ error: `raw article body ${API_KEY}` }, status, status === 429 ? { 'retry-after': '60' } : {});
    });
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({ success: false, errorCode });
    if (status === 429) expect(res.results[0]).toMatchObject({ retryAfterSeconds: 60 });
    expect(res.results[0]?.error).not.toContain(API_KEY);
    expect(res.results[0]?.error).not.toContain('raw article body');
    expect(touchSocialAccount).not.toHaveBeenCalled();
    if (status === 401) {
      expect(markAccountNeedsReconnect).toHaveBeenCalledWith(USER_ID, 'devto', 'acct-1');
    }
  });

  it('maps an ambiguous article timeout to publish_unknown and never retries the POST', async () => {
    vi.mocked(outboundFetch).mockImplementation(async (input) => {
      const url = String(input);
      calls.push({ url, headers: {}, body: undefined });
      if (url === 'https://dev.to/api/images') {
        return jsonResponse({ url: 'https://media2.dev.to/a.png' }, 201);
      }
      throw new TimeoutError('timed out', 30_000);
    });

    const res = await handleDevtoUpload(formData(), USER_ID);

    expect(res.results[0]).toMatchObject({ success: false, errorCode: 'publish_unknown' });
    expect(res.results[0]?.error).toContain('may have been created');
    expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it('maps a malformed 2xx article response to publish_unknown', async () => {
    recordFetch((url) => {
      if (url === 'https://dev.to/api/images') return jsonResponse({ url: 'https://media2.dev.to/a.png' }, 201);
      return new Response('{not json', { status: 201 });
    });
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res.results[0]).toMatchObject({ success: false, errorCode: 'publish_unknown' });
  });

  it('never exposes the API key in the handler response on failure', async () => {
    recordFetch(() => jsonResponse({ error: `echo ${API_KEY}` }, 500));
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(JSON.stringify(res)).not.toContain(API_KEY);
    expect(JSON.stringify(res)).not.toContain('echo ');
  });

  it('carries what Dev.to said about a rejected article in the account detail', async () => {
    recordFetch((url) =>
      url === 'https://dev.to/api/images'
        ? jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201)
        : jsonResponse({ error: 'Validation failed: Title is too long', status: 422 }, 422),
    );
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res.results).toEqual([
      {
        accountId: 'acct-1',
        success: false,
        error: 'Dev.to rejected the article (422).',
        errorCode: 'content_rejected',
        detail: 'Dev.to rejected the article (422). Validation failed: Title is too long',
      },
    ]);
  });

  it('reports an account-level auth error thrown by the token lookup as a safe failure', async () => {
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(new Error('Failed to load account token'));
    const res = await handleDevtoUpload(formData(), USER_ID);
    expect(res.success).toBe(false);
    expect(res.results[0]).toMatchObject({ accountId: 'acct-1', success: false });
  });

  it('retries the article POST after a short 429 Retry-After and succeeds without re-uploading the image', async () => {
    vi.useFakeTimers();
    try {
      let articleAttempts = 0;
      recordFetch((url) => {
        if (url === 'https://dev.to/api/images') {
          return jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201);
        }
        if (url === 'https://dev.to/api/articles') {
          articleAttempts += 1;
          if (articleAttempts === 1) return jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '1' });
          return jsonResponse(
            { id: 987, url: 'https://dev.to/alice/my-devto-article-2j5', slug: 'my-devto-article-2j5' },
            201,
          );
        }
        return jsonResponse({ error: 'unexpected' }, 500);
      });

      const pending = handleDevtoUpload(formData(), USER_ID);
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(1200);
      const res = await pending;

      expect(res).toEqual({
        success: true,
        results: [
          {
            accountId: 'acct-1',
            success: true,
            postId: '987',
            permalink: 'https://dev.to/alice/my-devto-article-2j5',
          },
        ],
      });
      expect(calls.filter((call) => call.url === 'https://dev.to/api/images')).toHaveLength(1);
      expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries a short 429 on the image upload and then creates the article', async () => {
    vi.useFakeTimers();
    try {
      let uploadAttempts = 0;
      recordFetch((url) => {
        if (url === 'https://dev.to/api/images') {
          uploadAttempts += 1;
          if (uploadAttempts === 1) return jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '1' });
          return jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201);
        }
        if (url === 'https://dev.to/api/articles') {
          return jsonResponse(
            { id: 987, url: 'https://dev.to/alice/my-devto-article-2j5', slug: 'my-devto-article-2j5' },
            201,
          );
        }
        return jsonResponse({ error: 'unexpected' }, 500);
      });

      const pending = handleDevtoUpload(formData(), USER_ID);
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(1200);
      const res = await pending;

      expect(res.success).toBe(true);
      expect(calls.map((call) => call.url)).toEqual([
        'https://dev.to/api/images',
        'https://dev.to/api/images',
        'https://dev.to/api/articles',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up with upload_limit after repeated short 429 responses on the article POST', async () => {
    vi.useFakeTimers();
    try {
      recordFetch((url) => {
        if (url === 'https://dev.to/api/images') return jsonResponse({ url: 'https://media2.dev.to/a.png' }, 201);
        return jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '1' });
      });

      const pending = handleDevtoUpload(formData(), USER_ID);
      for (let wait = 0; wait < 3; wait += 1) {
        await vi.advanceTimersByTimeAsync(1);
        await vi.advanceTimersByTimeAsync(1200);
      }
      const res = await pending;

      expect(res).toMatchObject({
        success: false,
        results: [
          {
            accountId: 'acct-1',
            success: false,
            errorCode: 'upload_limit',
            retryAfterSeconds: 1,
          },
        ],
      });
      expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(4);
      expect(calls.filter((call) => call.url === 'https://dev.to/api/images')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['no Retry-After header', {}],
    ['a zero Retry-After header', { 'retry-after': '0' }],
  ])('retries a 429 with %s after the fallback delay', async (_label, headers) => {
    vi.useFakeTimers();
    try {
      let articleAttempts = 0;
      recordFetch((url) => {
        if (url === 'https://dev.to/api/images') {
          return jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201);
        }
        articleAttempts += 1;
        if (articleAttempts === 1) return jsonResponse({ error: 'slow down' }, 429, headers);
        return jsonResponse(
          { id: 987, url: 'https://dev.to/alice/my-devto-article-2j5', slug: 'my-devto-article-2j5' },
          201,
        );
      });

      const pending = handleDevtoUpload(formData(), USER_ID);
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(1198);
      expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      const res = await pending;

      expect(res.success).toBe(true);
      expect(res.results[0]).toMatchObject({ accountId: 'acct-1', success: true, postId: '987' });
      expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(2);
      expect(calls.filter((call) => call.url === 'https://dev.to/api/images')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries after a short 429 when an AbortSignal is provided and never aborts', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      let articleAttempts = 0;
      recordFetch((url) => {
        if (url === 'https://dev.to/api/images') {
          return jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201);
        }
        articleAttempts += 1;
        if (articleAttempts === 1) return jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '1' });
        return jsonResponse(
          { id: 987, url: 'https://dev.to/alice/my-devto-article-2j5', slug: 'my-devto-article-2j5' },
          201,
        );
      });

      const pending = handleDevtoUpload(formData(), USER_ID, controller.signal);
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(1200);
      const res = await pending;

      expect(res.success).toBe(true);
      expect(res.results[0]).toMatchObject({ accountId: 'acct-1', success: true, postId: '987' });
      expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(2);
      expect(calls.filter((call) => call.url === 'https://dev.to/api/images')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops the retry wait and does not retry when the signal aborts during the wait', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      recordFetch((url) => {
        if (url === 'https://dev.to/api/images') {
          return jsonResponse({ url: 'https://media2.dev.to/uploaded/cover.png' }, 201);
        }
        return jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '1' });
      });

      const pending = handleDevtoUpload(formData(), USER_ID, controller.signal);
      await vi.advanceTimersByTimeAsync(1);
      controller.abort(new Error('client disconnected'));
      const res = await pending;

      expect(res.success).toBe(false);
      expect(res.results[0]).toMatchObject({ accountId: 'acct-1', success: false });
      expect(res.results[0]?.error).toContain('client disconnected');
      expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(1);
      expect(touchSocialAccount).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry when the signal is already aborted before the retry wait', async () => {
    const controller = new AbortController();
    controller.abort('halted by caller');
    recordFetch(() => jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '1' }));

    const res = await handleDevtoUpload(formData(), USER_ID, controller.signal);

    expect(res.success).toBe(false);
    expect(res.results[0]).toMatchObject({ accountId: 'acct-1', success: false });
    expect(res.results[0]?.error).toContain('The operation was aborted');
    expect(calls.filter((call) => call.url === 'https://dev.to/api/images')).toHaveLength(1);
    expect(calls.filter((call) => call.url === 'https://dev.to/api/articles')).toHaveLength(0);
  });
});
