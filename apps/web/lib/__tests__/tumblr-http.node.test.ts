import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixedApiUrl, tumblrJson } from '@/lib/tumblr-http';
import { exchangeTumblrCode, createTumblrPost } from '@/lib/tumblr';
import { TumblrError } from '@/lib/errors';

function response(status: number, body: string, contentType = 'application/json', headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { 'content-type': contentType, ...headers } });
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return response(status, JSON.stringify(body), 'application/json', headers);
}

const FETCH_PATH = 'https://api.tumblr.com/v2/blog/blog-uuid/posts';

beforeEach(() => {
  vi.stubEnv('TUMBLR_CLIENT_ID', 'tumblr-client-id');
  vi.stubEnv('TUMBLR_CLIENT_SECRET', 'tumblr-client-secret');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Tumblr HTTP error classification', () => {
  it.each([
    [401, 'unauthorized', 401],
    [403, 'unauthorized', 403],
  ])('classifies %i as an unauthorized credential error', async (status, code, expectedStatus) => {
    const fetchMock = vi.fn(async () => json(status, { meta: { status, msg: 'Not authorized' } }));
    await expect(
      tumblrJson(FETCH_PATH, { method: 'GET' }, fetchMock as unknown as typeof fetch, [], { stage: 'publish' }),
    ).rejects.toMatchObject({ code, status: expectedStatus });
  });

  it('classifies 429 with Retry-After as rate_limited and keeps the parsed delay', async () => {
    const fetchMock = vi.fn(async () => json(429, { meta: { msg: 'Rate limit exceeded' } }, { 'retry-after': '120' }));
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'GET' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish' },
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TumblrError);
    expect(error).toMatchObject({ code: 'rate_limited', status: 429, retryAfterSeconds: 120 });
  });

  it.each([400, 422])('classifies %i as content_rejected', async (status) => {
    const fetchMock = vi.fn(async () => json(status, { meta: { msg: 'Post could not be processed' } }));
    await expect(
      tumblrJson(FETCH_PATH, { method: 'POST' }, fetchMock as unknown as typeof fetch, [], { stage: 'publish', postCreation: true }),
    ).rejects.toMatchObject({ code: 'content_rejected', status });
  });

  it('captures the exact Tumblr errors[] code, title and detail on a 400 instead of the generic meta message', async () => {
    const fetchMock = vi.fn(async () =>
      json(400, {
        meta: { status: 400, msg: 'Bad Request' },
        response: {},
        errors: [
          {
            title: 'Invalid content',
            code: 8001,
            detail: 'The video block media must be a single media object.',
          },
        ],
      }),
    );
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'POST' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish', postCreation: true },
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TumblrError);
    expect(error).toMatchObject({ code: 'content_rejected', status: 400 });
    expect((error as Error).message).toBe('Tumblr rejected the post content.');
    expect((error as Error).message).not.toContain('single media object');
    const detail = (error as TumblrError).detail ?? '';
    expect(detail).toContain('8001');
    expect(detail).toContain('Invalid content');
    expect(detail).toContain('The video block media must be a single media object.');
    expect(detail).not.toBe('Bad Request');
  });

  it('joins every usable errors[] entry and skips entries without fields', async () => {
    const fetchMock = vi.fn(async () =>
      json(400, {
        meta: { status: 400, msg: 'Bad Request' },
        errors: [
          'not-a-record',
          { detail: 'Only a detail.' },
          { title: 'Second problem', code: '8005' },
          { code: 8001, title: 'Invalid content', detail: 'Full entry.' },
          {},
        ],
      }),
    );
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'POST' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish', postCreation: true },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'content_rejected', status: 400 });
    expect((error as TumblrError).detail).toBe(
      'Only a detail.; 8005 Second problem; 8001 Invalid content: Full entry.',
    );
  });

  it('keeps the meta message as detail when errors[] is empty', async () => {
    const fetchMock = vi.fn(async () =>
      json(400, { meta: { status: 400, msg: 'Post could not be processed' }, errors: [] }),
    );
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'POST' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish', postCreation: true },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'content_rejected', status: 400 });
    expect((error as TumblrError).detail).toBe('Post could not be processed');
  });

  it('keeps the meta message as detail when the error body has no errors[]', async () => {
    const fetchMock = vi.fn(async () => json(400, { meta: { status: 400, msg: 'Post could not be processed' } }));
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'POST' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish', postCreation: true },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'content_rejected', status: 400 });
    expect((error as TumblrError).detail).toBe('Post could not be processed');
  });

  it('classifies a 504 while creating a post as publish_unknown without retrying', async () => {
    const fetchMock = vi.fn(async () => json(504, { meta: { msg: 'Gateway timeout' } }));
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'POST' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish', postCreation: true },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'publish_unknown', status: 504 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([408, 500, 503])('classifies a %i while creating a post as publish_unknown', async (status) => {
    const fetchMock = vi.fn(async () => json(status, { meta: { msg: 'Unavailable' } }));
    await expect(
      tumblrJson(FETCH_PATH, { method: 'POST' }, fetchMock as unknown as typeof fetch, [], { stage: 'publish', postCreation: true }),
    ).rejects.toMatchObject({ code: 'publish_unknown', status });
  });

  it('classifies a 503 outside post creation as transient', async () => {
    const fetchMock = vi.fn(async () => json(503, { meta: { msg: 'Unavailable' } }));
    await expect(
      tumblrJson(FETCH_PATH, { method: 'GET' }, fetchMock as unknown as typeof fetch, [], { stage: 'publish' }),
    ).rejects.toMatchObject({ code: 'transient', status: 503 });
  });

  it.each([404, 405])('classifies %i as a localized api_error', async (status) => {
    const fetchMock = vi.fn(async () => json(status, { meta: { msg: 'Not found' } }));
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'GET' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish' },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'api_error', status });
    expect((error as Error).message).not.toContain('Not found');
  });

  it('classifies an HTML login or WAF page without exposing its markup', async () => {
    const html = '<!doctype html><html><body><h1>Log in</h1><script>alert(1)</script></body></html>';
    const fetchMock = vi.fn(async () => response(403, html, 'text/html'));
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'POST' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish', postCreation: true },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'publish_unknown' });
    expect((error as Error).message).not.toContain('<');
    expect((error as TumblrError).detail).toBeUndefined();
  });

  it('blocks redirects and never sends credentials to another origin', async () => {
    const fetchMock = vi.fn(async () =>
      response(307, '', 'text/plain', { location: 'https://evil.example/steal' }),
    );
    await expect(
      createTumblrPost({
        blogIdentifier: 'blog-uuid',
        blogName: 'alpha',
        accessToken: 'secret-token',
        text: 'hello',
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'redirect_blocked' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].redirect).toBe('manual');
  });

  it('refuses a non-Tumblr origin before calling fetch', () => {
    expect(() => fixedApiUrl('https://evil.example/v2/user/info')).toThrow(TumblrError);
    expect(() => fixedApiUrl('http://api.tumblr.com/v2/user/info')).toThrow(TumblrError);
  });

  it('classifies network failures and timeouts as transient', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const fetchMock = vi.fn(async () => {
      throw timeout;
    });
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'GET' },
      fetchMock as unknown as typeof fetch,
      [],
      { stage: 'publish' },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'transient', status: 0 });
    expect((error as Error).message).toContain('timed out');
  });

  it('classifies a network failure or timeout while creating a post as publish_unknown', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    for (const failure of [new TypeError('fetch failed'), timeout]) {
      const fetchMock = vi.fn(async () => {
        throw failure;
      });
      await expect(
        tumblrJson(FETCH_PATH, { method: 'POST' }, fetchMock as unknown as typeof fetch, [], {
          stage: 'publish',
          postCreation: true,
        }),
      ).rejects.toMatchObject({ code: 'publish_unknown', status: 0 });
    }
  });

  it('classifies an unreadable 2xx response while creating a post as publish_unknown', async () => {
    const fetchMock = vi.fn(async () => response(200, 'not json', 'application/json'));
    await expect(
      tumblrJson(FETCH_PATH, { method: 'POST' }, fetchMock as unknown as typeof fetch, [], {
        stage: 'publish',
        postCreation: true,
      }),
    ).rejects.toMatchObject({ code: 'publish_unknown', status: 502 });
  });

  it('scrubs remote provider text and secrets out of outcome detail', async () => {
    const fetchMock = vi.fn(async () =>
      json(400, { meta: { msg: 'bad token secret-token-123 and password=abc' } }),
    );
    const error = await tumblrJson(
      FETCH_PATH,
      { method: 'POST' },
      fetchMock as unknown as typeof fetch,
      ['secret-token-123'],
      { stage: 'publish', postCreation: true },
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'content_rejected' });
    const detail = (error as TumblrError).detail ?? '';
    expect(detail).toContain('[redacted]');
    expect(detail).not.toContain('secret-token-123');
  });
});

describe('Tumblr token endpoint error classification', () => {
  it('marks an invalid_grant refresh rejection as a credential error', async () => {
    const fetchMock = vi.fn(async () =>
      json(400, { error: 'invalid_grant', error_description: 'Refresh token expired' }),
    );
    await expect(
      exchangeTumblrCode('code', undefined, { fetchImpl: fetchMock as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'invalid_grant', status: 400 });
  });

  it('keeps a 5xx token service outage transient instead of invalidating credentials', async () => {
    const fetchMock = vi.fn(async () => json(503, { error: 'temporarily_unavailable' }));
    await expect(
      exchangeTumblrCode('code', undefined, { fetchImpl: fetchMock as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'transient', status: 503 });
  });

  it.each([401, 403])('reports a %i invalid_client as a 502 server misconfiguration', async (status) => {
    const fetchMock = vi.fn(async () => json(status, { error: 'invalid_client' }));
    await expect(
      exchangeTumblrCode('code', undefined, { fetchImpl: fetchMock as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'invalid_client', status: 502 });
  });

  it.each([
    [400, 400],
    [403, 502],
  ])('reports a %i invalid_scope as a token_error (status %i), not a credential rejection', async (status, expected) => {
    const fetchMock = vi.fn(async () => json(status, { error: 'invalid_scope' }));
    await expect(
      exchangeTumblrCode('code', undefined, { fetchImpl: fetchMock as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: 'token_error', status: expected });
  });
});
