import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { GhostError } from '@/lib/errors';
import {
  GHOST_ACCEPT_VERSION,
  GHOST_JWT_CACHE_MS,
  GHOST_JWT_TTL_SECONDS,
  buildGhostPostHtml,
  createGhostJwt,
  fetchGhostSite,
  ghostApiUrl,
  ghostJwtFor,
  ghostPublicSiteUrl,
  normalizeGhostAdminUrl,
  parseGhostAdminKey,
  publishGhostPost,
  resolveGhostImageUrl,
  resolveGhostPostUrl,
  uploadGhostImage,
  type GhostAdminKey,
  type GhostFetchDeps,
} from '@/lib/ghost';
import { PinnedResponseTooLargeError, type PinnedRequestOptions } from '@/lib/ssrf/pinned-request';

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

let keyCounter = 0;
function freshKey(): GhostAdminKey {
  keyCounter += 1;
  const id = crypto.createHash('sha256').update(`ghost-id-${keyCounter}`).digest('hex').slice(0, 24);
  const secretHex = crypto.createHash('sha256').update(`ghost-secret-${keyCounter}`).digest('hex');
  return { id, secretHex };
}

interface RecordedCall {
  url: string;
  addresses: readonly string[];
  options: PinnedRequestOptions;
}

type Responder = (call: RecordedCall, index: number) => Response | Promise<Response>;

function harness(responder: Responder, options: { now?: () => number; lookup?: GhostFetchDeps['lookup'] } = {}) {
  const calls: RecordedCall[] = [];
  const lookup = options.lookup ?? (async () => [{ address: '93.184.216.34' }]);
  const deps: GhostFetchDeps = {
    lookup: (hostname, opts) => lookup(hostname, opts),
    request: async (url, addresses, requestOptions) => {
      const call: RecordedCall = { url, addresses, options: requestOptions };
      calls.push(call);
      return responder(call, calls.length - 1);
    },
    now: options.now ?? (() => NOW),
  };
  return { deps, calls };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

const SITE = { site: { title: 'My Blog', url: 'https://blog.example.com/', icon: '/content/images/icon.png' } };

describe('parseGhostAdminKey', () => {
  it('accepts a 24-hex id and 64-hex secret, trimming surrounding whitespace', () => {
    const secret = 'ab'.repeat(32);
    const id = '0123456789abcdef01234567';
    expect(parseGhostAdminKey(`  ${id}:${secret}  `)).toEqual({ id, secretHex: secret });
  });

  it('accepts uppercase hex digits', () => {
    const id = 'ABCDEF0123456789ABCDEF01';
    const secret = 'ABCDEF'.repeat(10) + 'ABCD';
    expect(parseGhostAdminKey(`${id}:${secret}`)).toEqual({ id, secretHex: secret });
  });

  it.each([
    '',
    'not-a-key',
    '0123456789abcdef01234567',
    '0123456789abcdef0123456:aa',
    '0123456789abcdef012345678:' + 'ab'.repeat(32),
    '0123456789abcdef01234567:' + 'ab'.repeat(31),
    '0123456789abcdef01234567:' + 'zz'.repeat(32),
    'xyz3456789abcdef01234567:' + 'ab'.repeat(32),
  ])('rejects %j', (value) => {
    expect(parseGhostAdminKey(value)).toBeNull();
  });
});

describe('normalizeGhostAdminUrl', () => {
  it.each([
    ['https://blog.example.com', 'https://blog.example.com/ghost'],
    ['https://blog.example.com/', 'https://blog.example.com/ghost'],
    ['https://blog.example.com/ghost', 'https://blog.example.com/ghost'],
    ['https://blog.example.com/ghost/', 'https://blog.example.com/ghost/'.slice(0, -1)],
    ['https://blog.example.com/GHOST/', 'https://blog.example.com/ghost'],
    ['https://example.com/blog', 'https://example.com/blog/ghost'],
    ['https://example.com/blog/ghost/', 'https://example.com/blog/ghost'],
    ['https://example.com/blog/ghost/settings', 'https://example.com/blog/ghost'],
    ['  https://blog.example.com  ', 'https://blog.example.com/ghost'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeGhostAdminUrl(input)).toBe(expected);
  });

  it.each([
    '',
    'http://blog.example.com/ghost',
    'ftp://blog.example.com/ghost',
    'https://user:pass@blog.example.com/ghost',
    'https://blog.example.com/ghost?x=1',
    'https://blog.example.com/ghost#frag',
    'https://blog.example.com:8443/ghost',
    'https://blog example.com/ghost',
    'not a url',
  ])('rejects %j', (input) => {
    expect(normalizeGhostAdminUrl(input)).toBeNull();
  });
});

describe('Ghost URLs', () => {
  it('derives the public site URL by stripping the trailing /ghost', () => {
    expect(ghostPublicSiteUrl('https://blog.example.com/ghost')).toBe('https://blog.example.com');
    expect(ghostPublicSiteUrl('https://example.com/blog/ghost')).toBe('https://example.com/blog');
    expect(ghostPublicSiteUrl('https://blog.example.com')).toBe('https://blog.example.com');
  });

  it('builds admin API paths under the normalized base', () => {
    expect(ghostApiUrl('https://example.com/blog/ghost', 'site/')).toBe(
      'https://example.com/blog/ghost/api/admin/site/',
    );
    expect(ghostApiUrl('https://example.com/blog/ghost', '/posts/?source=html')).toBe(
      'https://example.com/blog/ghost/api/admin/posts/?source=html',
    );
  });

  it('resolves relative image URLs against the public site', () => {
    expect(resolveGhostImageUrl('https://blog.example.com/ghost', '/content/images/a.jpg')).toBe(
      'https://blog.example.com/content/images/a.jpg',
    );
    expect(resolveGhostImageUrl('https://example.com/blog/ghost', 'content/images/a.jpg')).toBe(
      'https://example.com/blog/content/images/a.jpg',
    );
    expect(resolveGhostImageUrl('https://blog.example.com/ghost', 'https://cdn.example.com/a.jpg')).toBe(
      'https://cdn.example.com/a.jpg',
    );
  });

  it.each(['', '   ', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'https://user:pass@cdn.example.com/a.jpg'])(
    'rejects unusable image URL %j',
    (value) => {
      expect(resolveGhostImageUrl('https://blog.example.com/ghost', value)).toBeNull();
    },
  );

  it('resolves post URLs only over HTTPS, keeping a custom public domain', () => {
    expect(resolveGhostPostUrl('https://site.ghost.io/ghost', 'https://blog.example.com/my-post/')).toBe(
      'https://blog.example.com/my-post/',
    );
    expect(resolveGhostPostUrl('https://example.com/blog/ghost', 'my-post/')).toBe(
      'https://example.com/blog/my-post/',
    );
  });

  it.each([
    'http://blog.example.com/my-post/',
    'http://example.com/blog/my-post/',
    'https://user:pass@blog.example.com/my-post/',
    'javascript:alert(1)',
    '',
  ])('rejects unusable post URL %j', (value) => {
    expect(resolveGhostPostUrl('https://example.com/blog/ghost', value)).toBeNull();
  });
});

describe('createGhostJwt / ghostJwtFor', () => {
  it('creates an HS256 JWT with the Ghost header and payload and a hex-decoded HMAC signature', () => {
    const key = freshKey();
    const token = createGhostJwt(key, NOW);
    const [headerPart, payloadPart, signaturePart] = token.split('.');
    expect(headerPart).toBeDefined();
    expect(payloadPart).toBeDefined();
    expect(signaturePart).toBeDefined();

    const header = JSON.parse(Buffer.from(headerPart ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT', kid: key.id });

    const iat = Math.floor(NOW / 1000);
    const payload = JSON.parse(Buffer.from(payloadPart ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(payload).toEqual({ iat, exp: iat + GHOST_JWT_TTL_SECONDS, aud: '/admin/' });
    expect(GHOST_JWT_TTL_SECONDS).toBeLessThanOrEqual(300);

    const expected = crypto
      .createHmac('sha256', Buffer.from(key.secretHex, 'hex'))
      .update(`${headerPart}.${payloadPart}`)
      .digest('base64url');
    expect(signaturePart).toBe(expected);
  });

  it('caches a token for at most four minutes and regenerates when forced', () => {
    const key = freshKey();
    const first = ghostJwtFor(key, NOW);
    expect(ghostJwtFor(key, NOW + GHOST_JWT_CACHE_MS - 1)).toBe(first);
    expect(ghostJwtFor(key, NOW + GHOST_JWT_CACHE_MS)).not.toBe(first);
    const refreshed = ghostJwtFor(key, NOW + GHOST_JWT_CACHE_MS + 10_000);
    expect(ghostJwtFor(key, NOW + GHOST_JWT_CACHE_MS + 20_000, true)).not.toBe(refreshed);
  });

  it('prunes expired cached tokens before inserting a new one', () => {
    const cache = (globalThis as unknown as { __ghostJwtCache?: Map<string, { token: string; generatedAt: number }> })
      .__ghostJwtCache;
    expect(cache).toBeDefined();
    const store = cache as Map<string, { token: string; generatedAt: number }>;
    store.clear();
    store.set('expired-entry', { token: 'old', generatedAt: NOW - GHOST_JWT_CACHE_MS });
    store.set('stale-entry', { token: 'stale', generatedAt: NOW - GHOST_JWT_CACHE_MS - 1 });
    store.set('fresh-entry', { token: 'fresh', generatedAt: NOW - GHOST_JWT_CACHE_MS + 1 });

    const key = freshKey();
    ghostJwtFor(key, NOW);

    expect(store.has('expired-entry')).toBe(false);
    expect(store.has('stale-entry')).toBe(false);
    expect(store.has('fresh-entry')).toBe(true);
    expect(store.size).toBe(2);
  });
});

describe('fetchGhostSite', () => {
  it('GETs /ghost/api/admin/site/ with Accept-Version and the Ghost JWT and returns site metadata', async () => {
    const key = freshKey();
    const { deps, calls } = harness(() => jsonResponse(SITE));

    const site = await fetchGhostSite('https://blog.example.com/ghost', key, deps);

    expect(site).toEqual({
      title: 'My Blog',
      url: 'https://blog.example.com/',
      icon: 'https://blog.example.com/content/images/icon.png',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://blog.example.com/ghost/api/admin/site/');
    expect(calls[0]?.options.method).toBe('GET');
    expect(calls[0]?.options.headers).toMatchObject({
      Accept: 'application/json',
      'Accept-Version': GHOST_ACCEPT_VERSION,
    });
    expect(GHOST_ACCEPT_VERSION).toBe('v6.0');
    const authorization = calls[0]?.options.headers?.Authorization ?? '';
    expect(authorization.startsWith('Ghost ')).toBe(true);
    const token = authorization.slice('Ghost '.length);
    const [headerPart, payloadPart, signaturePart] = token.split('.');
    const expected = crypto
      .createHmac('sha256', Buffer.from(key.secretHex, 'hex'))
      .update(`${headerPart}.${payloadPart}`)
      .digest('base64url');
    expect(signaturePart).toBe(expected);
    expect(calls[0]?.addresses).toEqual(['93.184.216.34']);
  });

  it('resolves relative icons against a subdirectory site', async () => {
    const key = freshKey();
    const { deps } = harness(() =>
      jsonResponse({ site: { title: 'Sub', url: 'https://example.com/blog/', icon: 'content/images/i.png' } }),
    );
    const site = await fetchGhostSite('https://example.com/blog/ghost', key, deps);
    expect(site.icon).toBe('https://example.com/blog/content/images/i.png');
  });

  it('omits the icon when none is returned', async () => {
    const key = freshKey();
    const { deps } = harness(() => jsonResponse({ site: { title: 'No Icon', url: 'https://blog.example.com' } }));
    expect(await fetchGhostSite('https://blog.example.com/ghost', key, deps)).toEqual({
      title: 'No Icon',
      url: 'https://blog.example.com/',
    });
  });

  it('regenerates the JWT once after a 401 and retries before failing', async () => {
    const key = freshKey();
    let now = NOW;
    const { deps, calls } = harness(
      (_call, index) => (index === 0 ? jsonResponse({ error: 'unauthorized' }, 401) : jsonResponse(SITE)),
      { now: () => now },
    );
    const originalNow = deps.now;
    deps.now = () => {
      const value = originalNow();
      now += 1000;
      return value;
    };

    const site = await fetchGhostSite('https://blog.example.com/ghost', key, deps);
    expect(site.title).toBe('My Blog');
    expect(calls).toHaveLength(2);
    const firstAuth = calls[0]?.options.headers?.Authorization;
    const secondAuth = calls[1]?.options.headers?.Authorization;
    expect(firstAuth).toBeDefined();
    expect(secondAuth).toBeDefined();
    expect(secondAuth).not.toBe(firstAuth);
  });

  it('throws unauthorized when the retried request is also rejected', async () => {
    const key = freshKey();
    let calls = 0;
    const { deps } = harness(() => {
      calls += 1;
      return jsonResponse({ error: 'unauthorized' }, 401);
    });
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, deps)).rejects.toMatchObject({
      name: 'GhostError',
      code: 'unauthorized',
      statusCode: 401,
    });
    expect(calls).toBe(2);
  });

  it('maps 403, 404/405, 400/422, 413, 429, 5xx, and network failures to typed errors', async () => {
    const key = freshKey();
    const cases: Array<{ response: () => Response; code: string }> = [
      { response: () => jsonResponse({}, 403), code: 'forbidden' },
      { response: () => jsonResponse({}, 404), code: 'not_found' },
      { response: () => jsonResponse({}, 405), code: 'not_found' },
      { response: () => jsonResponse({}, 400), code: 'content_rejected' },
      { response: () => jsonResponse({}, 422), code: 'content_rejected' },
      { response: () => new Response('', { status: 413 }), code: 'too_large' },
      { response: () => jsonResponse({}, 429, { 'retry-after': '120' }), code: 'rate_limited' },
      { response: () => jsonResponse({}, 500), code: 'transient' },
      { response: () => jsonResponse({}, 503), code: 'transient' },
    ];
    for (const testCase of cases) {
      const { deps } = harness(testCase.response);
      await expect(fetchGhostSite('https://blog.example.com/ghost', key, deps)).rejects.toMatchObject({
        name: 'GhostError',
        code: testCase.code,
      });
    }

    const rateLimited = harness(() => jsonResponse({}, 429, { 'retry-after': '120' }));
    await expect(
      fetchGhostSite('https://blog.example.com/ghost', key, rateLimited.deps),
    ).rejects.toMatchObject({ code: 'rate_limited', retryAfterSeconds: 120, statusCode: 429 });
  });

  it('classifies HTML 429 and 5xx pages by status instead of as invalid responses', async () => {
    const key = freshKey();
    const html429 = harness(() =>
      new Response('<html>Too many requests</html>', {
        status: 429,
        headers: { 'content-type': 'text/html', 'retry-after': '45' },
      }),
    );
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, html429.deps)).rejects.toMatchObject({
      code: 'rate_limited',
      statusCode: 429,
      retryAfterSeconds: 45,
    });
    const html503 = harness(() =>
      new Response('<html>Maintenance</html>', {
        status: 503,
        headers: { 'content-type': 'text/html', 'retry-after': '90' },
      }),
    );
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, html503.deps)).rejects.toMatchObject({
      code: 'transient',
      statusCode: 503,
      retryAfterSeconds: 90,
    });
  });

  it('parses Retry-After as seconds or an HTTP date with the injected clock and ignores unusable values', async () => {
    const key = freshKey();
    const future = new Date(NOW + 125_000).toUTCString();

    const seconds503 = harness(() => jsonResponse({}, 503, { 'retry-after': '17' }));
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, seconds503.deps)).rejects.toMatchObject({
      code: 'transient',
      retryAfterSeconds: 17,
    });

    const date503 = harness(() => jsonResponse({}, 503, { 'retry-after': future }));
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, date503.deps)).rejects.toMatchObject({
      code: 'transient',
      retryAfterSeconds: 125,
    });

    const date429 = harness(() => jsonResponse({}, 429, { 'retry-after': future }));
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, date429.deps)).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 125,
    });

    for (const value of ['0', '-5', 'soon', '', 'Mon, 01 Jan 2001 00:00:00 GMT']) {
      const { deps } = harness(() => jsonResponse({}, 429, { 'retry-after': value }));
      const error = await fetchGhostSite('https://blog.example.com/ghost', key, deps).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'rate_limited' });
      expect((error as GhostError).retryAfterSeconds).toBeUndefined();
    }
  });

  it('maps an oversized response to a retryable transient error marked as sent, not an invalid site URL', async () => {
    const key = freshKey();
    const { deps } = harness(() => {
      throw new PinnedResponseTooLargeError(32);
    });
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, deps)).rejects.toMatchObject({
      code: 'transient',
      requestSent: true,
    });
  });

  it.each(['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT'])(
    'marks pre-send connection failure %s as not sent',
    async (code) => {
      const key = freshKey();
      const { deps } = harness(() => {
        throw Object.assign(new Error(code), { code });
      });
      await expect(fetchGhostSite('https://blog.example.com/ghost', key, deps)).rejects.toMatchObject({
        code: 'transient',
        requestSent: false,
      });
    },
  );

  it('forwards the abort signal to the request and rejects before any network call when already aborted', async () => {
    const key = freshKey();
    const controller = new AbortController();
    const forwarded = harness(() => jsonResponse(SITE));
    await fetchGhostSite('https://blog.example.com/ghost', key, { ...forwarded.deps, signal: controller.signal });
    expect(forwarded.calls[0]?.options.signal).toBe(controller.signal);

    const aborted = new AbortController();
    aborted.abort();
    const { deps, calls } = harness(() => jsonResponse(SITE));
    await expect(
      fetchGhostSite('https://blog.example.com/ghost', key, { ...deps, signal: aborted.signal }),
    ).rejects.toMatchObject({ code: 'transient', requestSent: false });
    expect(calls).toHaveLength(0);
  });

  it('classifies a request timeout separately from other network errors', async () => {
    const key = freshKey();
    const timedOut = harness(() => {
      throw Object.assign(new Error('request timeout'), { name: 'TimeoutError' });
    });
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, timedOut.deps)).rejects.toMatchObject({
      code: 'timeout',
    });
    const failed = harness(() => {
      throw new Error('socket hang up');
    });
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, failed.deps)).rejects.toMatchObject({
      code: 'transient',
    });
  });

  it.each([
    ['text/html', '<!doctype html><html><body>Login</body></html>', 200],
    ['text/html', 'plain body', 401],
    ['application/json', '<html><body>WAF</body></html>', 200],
    ['text/plain', '{"site":{}}', 200],
    ['application/json', 'not json', 200],
  ])('rejects non-Admin-API responses (content-type %s, status %i)', async (contentType, body, status) => {
    const key = freshKey();
    const { deps, calls } = harness(
      () => new Response(body, { status, headers: { 'content-type': contentType } }),
    );
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, deps)).rejects.toMatchObject({
      name: 'GhostError',
      code: 'invalid_response',
    });
    if (status === 401) expect(calls).toHaveLength(1);
  });

  it('rejects a 2xx JSON payload without site identity', async () => {
    const key = freshKey();
    for (const body of [{}, { site: {} }, { site: { title: 'No URL' } }, { site: { title: 'X', url: 'ftp://x' } }, []]) {
      const { deps } = harness(() => jsonResponse(body));
      await expect(fetchGhostSite('https://blog.example.com/ghost', key, deps)).rejects.toMatchObject({
        code: 'invalid_response',
      });
    }
  });

  it('blocks private, loopback, link-local and metadata IPs without sending a request', async () => {
    const key = freshKey();
    for (const host of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1', '169.254.169.254', '[::1]', '[fd00:ec2::254]']) {
      const { deps, calls } = harness(() => jsonResponse(SITE));
      await expect(fetchGhostSite(`https://${host}/ghost`, key, deps)).rejects.toMatchObject({
        code: 'url_not_allowed',
      });
      expect(calls).toHaveLength(0);
    }
  });

  it('blocks a public hostname whose DNS includes a private address', async () => {
    const key = freshKey();
    const { deps, calls } = harness(() => jsonResponse(SITE), {
      lookup: async () => [{ address: '93.184.216.34' }, { address: '169.254.169.254' }],
    });
    await expect(fetchGhostSite('https://rebind.example.com/ghost', key, deps)).rejects.toMatchObject({
      code: 'url_not_allowed',
    });
    expect(calls).toHaveLength(0);
  });

  it('reports an unresolved host as transient', async () => {
    const key = freshKey();
    const { deps, calls } = harness(() => jsonResponse(SITE), {
      lookup: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    await expect(fetchGhostSite('https://missing.example.com/ghost', key, deps)).rejects.toMatchObject({
      code: 'transient',
    });
    expect(calls).toHaveLength(0);
  });

  it('follows a same-origin HTTPS redirect for GET and keeps the Authorization header', async () => {
    const key = freshKey();
    const { deps, calls } = harness((call, index) => {
      if (index === 0) {
        return new Response(null, { status: 302, headers: { location: '/ghost/api/admin/site/?redirected=1' } });
      }
      expect(call.url).toBe('https://blog.example.com/ghost/api/admin/site/?redirected=1');
      return jsonResponse(SITE);
    });
    const site = await fetchGhostSite('https://blog.example.com/ghost', key, deps);
    expect(site.title).toBe('My Blog');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.options.headers?.Authorization).toBe(calls[0]?.options.headers?.Authorization);
  });

  it('blocks cross-origin, non-HTTPS, missing-location and excessive redirects without forwarding credentials', async () => {
    const key = freshKey();
    const crossOrigin = harness(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/ghost' } }));
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, crossOrigin.deps)).rejects.toMatchObject({
      code: 'url_not_allowed',
    });
    expect(crossOrigin.calls).toHaveLength(1);

    const downgrade = harness(() => new Response(null, { status: 302, headers: { location: 'http://blog.example.com/ghost' } }));
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, downgrade.deps)).rejects.toMatchObject({
      code: 'url_not_allowed',
    });
    expect(downgrade.calls).toHaveLength(1);

    const missing = harness(() => new Response(null, { status: 302 }));
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, missing.deps)).rejects.toMatchObject({
      code: 'invalid_response',
    });

    const loop = harness(() => new Response(null, { status: 302, headers: { location: '/ghost/api/admin/site/' } }));
    await expect(fetchGhostSite('https://blog.example.com/ghost', key, loop.deps)).rejects.toMatchObject({
      code: 'invalid_response',
    });
    expect(loop.calls.length).toBeLessThanOrEqual(4);
  });
});

describe('uploadGhostImage', () => {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

  it('POSTs a multipart image to images/upload/ and resolves the returned relative URL', async () => {
    const key = freshKey();
    const { deps, calls } = harness(() =>
      jsonResponse({ images: [{ url: '/content/images/2026/12/photo.jpg' }] }),
    );
    const url = await uploadGhostImage(
      'https://blog.example.com/ghost',
      key,
      { data: JPEG, filename: 'photo "x".jpg', contentType: 'image/jpeg' },
      deps,
    );
    expect(url).toBe('https://blog.example.com/content/images/2026/12/photo.jpg');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://blog.example.com/ghost/api/admin/images/upload/');
    expect(calls[0]?.options.method).toBe('POST');
    expect(calls[0]?.options.headers?.['Accept-Version']).toBe(GHOST_ACCEPT_VERSION);
    const contentType = calls[0]?.options.headers?.['Content-Type'] ?? '';
    expect(contentType.startsWith('multipart/form-data; boundary=')).toBe(true);
    const boundary = contentType.slice('multipart/form-data; boundary='.length);
    const body = Buffer.from(calls[0]?.options.body as Uint8Array).toString('utf8');
    expect(body).toContain(`--${boundary}`);
    expect(body).toContain('name="file"; filename="photo _x_.jpg"');
    expect(body).toContain('Content-Type: image/jpeg');
    expect(body).toContain('name="purpose"');
    expect(body).toContain('\r\n\r\nimage\r\n');
    expect(body).toContain(`--${boundary}--`);
  });

  it('accepts the flat { url } response shape and subdirectory sites', async () => {
    const key = freshKey();
    const { deps } = harness(() => jsonResponse({ url: 'content/images/a.png' }));
    const url = await uploadGhostImage(
      'https://example.com/blog/ghost',
      key,
      { data: JPEG, filename: 'a.png', contentType: 'image/png' },
      deps,
    );
    expect(url).toBe('https://example.com/blog/content/images/a.png');
  });

  it('rejects empty and oversized images before any network call', async () => {
    const key = freshKey();
    const empty = harness(() => jsonResponse({}));
    await expect(
      uploadGhostImage('https://blog.example.com/ghost', key, { data: new Uint8Array(), filename: 'a.jpg', contentType: 'image/jpeg' }, empty.deps),
    ).rejects.toMatchObject({ code: 'content_rejected' });
    expect(empty.calls).toHaveLength(0);

    const big = harness(() => jsonResponse({}));
    await expect(
      uploadGhostImage(
        'https://blog.example.com/ghost',
        key,
        { data: new Uint8Array(8 * 1024 * 1024 + 1), filename: 'a.jpg', contentType: 'image/jpeg' },
        big.deps,
      ),
    ).rejects.toMatchObject({ code: 'too_large' });
    expect(big.calls).toHaveLength(0);
  });

  it('rejects a response without a usable image URL', async () => {
    const key = freshKey();
    for (const body of [{}, { images: [] }, { images: [{}] }, { images: [{ url: '' }] }, { images: [{ url: 'javascript:alert(1)' }] }, { url: 42 }, []]) {
      const { deps } = harness(() => jsonResponse(body));
      await expect(
        uploadGhostImage('https://blog.example.com/ghost', key, { data: JPEG, filename: 'a.jpg', contentType: 'image/jpeg' }, deps),
      ).rejects.toMatchObject({ code: 'invalid_response' });
    }
  });
});

describe('buildGhostPostHtml', () => {
  it('turns blank-line-separated blocks into paragraphs and single newlines into <br>', () => {
    expect(buildGhostPostHtml('First line\nsecond line\n\nSecond paragraph')).toBe(
      '<p>First line<br>second line</p>\n<p>Second paragraph</p>',
    );
  });

  it('escapes HTML characters and strips control characters', () => {
    expect(buildGhostPostHtml('Use <script> & "quotes" \'here\'\r\nnext\u0001 line')).toBe(
      '<p>Use &lt;script&gt; &amp; &quot;quotes&quot; &#39;here&#39;<br>next line</p>',
    );
  });

  it('trims lines and ignores whitespace-only blocks', () => {
    expect(buildGhostPostHtml('  \n\n  A  \n\n   \n\n\tB\t')).toBe('<p>A</p>\n<p>B</p>');
  });

  it('returns an empty string for blank or control-only descriptions', () => {
    expect(buildGhostPostHtml('   \n\t ')).toBe('');
    expect(buildGhostPostHtml('\u0000\u0001')).toBe('');
  });
});

describe('publishGhostPost', () => {
  const key = freshKey();
  const base = 'https://example.com/blog/ghost';

  it('POSTs the documented HTML post payload with a feature image and returns the resolved URL', async () => {
    const { deps, calls } = harness(() =>
      jsonResponse({ posts: [{ id: 'post-1', url: 'https://example.com/blog/my-post/' }] }, 201),
    );
    const post = await publishGhostPost(
      base,
      key,
      { title: '  My title  ', html: '<p>Hello</p>', featureImage: 'https://example.com/blog/content/images/a.jpg' },
      deps,
    );
    expect(post).toEqual({ id: 'post-1', url: 'https://example.com/blog/my-post/' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://example.com/blog/ghost/api/admin/posts/?source=html');
    expect(calls[0]?.options.method).toBe('POST');
    expect(calls[0]?.options.headers).toMatchObject({
      Accept: 'application/json',
      'Accept-Version': 'v6.0',
      'Content-Type': 'application/json',
    });
    expect(calls[0]?.options.headers?.Authorization?.startsWith('Ghost ')).toBe(true);
    expect(JSON.parse(String(calls[0]?.options.body))).toEqual({
      posts: [
        {
          title: 'My title',
          html: '<p>Hello</p>',
          status: 'published',
          visibility: 'public',
          feature_image: 'https://example.com/blog/content/images/a.jpg',
        },
      ],
    });
  });

  it('omits feature_image when no image is supplied and resolves a relative post URL', async () => {
    const { deps, calls } = harness(() => jsonResponse({ posts: [{ id: 'p2', url: 'my-post/' }] }, 201));
    const post = await publishGhostPost(base, key, { title: 'T', html: '<p>B</p>' }, deps);
    expect(post.url).toBe('https://example.com/blog/my-post/');
    expect(JSON.parse(String(calls[0]?.options.body)).posts[0]).not.toHaveProperty('feature_image');
  });

  it('accepts a custom-domain HTTPS post URL and rejects a plain-HTTP one as publish_unknown', async () => {
    const customDomain = harness(() =>
      jsonResponse({ posts: [{ id: 'p3', url: 'https://blog.example.com/my-post/' }] }, 201),
    );
    const post = await publishGhostPost('https://site.ghost.io/ghost', key, { title: 'T', html: '<p>B</p>' }, customDomain.deps);
    expect(post).toEqual({ id: 'p3', url: 'https://blog.example.com/my-post/' });

    const plainHttp = harness(() =>
      jsonResponse({ posts: [{ id: 'p4', url: 'http://example.com/blog/my-post/' }] }, 201),
    );
    await expect(publishGhostPost(base, key, { title: 'T', html: '<p>B</p>' }, plainHttp.deps)).rejects.toMatchObject({
      code: 'publish_unknown',
    });
  });

  it('rejects missing title or html before any network call', async () => {
    const { deps, calls } = harness(() => jsonResponse({ posts: [{ id: 'p', url: 'https://example.com/blog/p/' }] }));
    await expect(publishGhostPost(base, key, { title: '  ', html: '<p>x</p>' }, deps)).rejects.toMatchObject({
      code: 'content_rejected',
    });
    await expect(publishGhostPost(base, key, { title: 'T', html: '  ' }, deps)).rejects.toMatchObject({
      code: 'content_rejected',
    });
    expect(calls).toHaveLength(0);
  });

  it('marks timeouts and 2xx invalid responses as publish_unknown without retrying blindly', async () => {
    const timedOut = harness(() => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    });
    await expect(publishGhostPost(base, key, { title: 'T', html: '<p>x</p>' }, timedOut.deps)).rejects.toMatchObject({
      code: 'publish_unknown',
    });
    expect(timedOut.calls).toHaveLength(1);

    const failedAfterSend = harness(() => {
      throw new Error('socket hang up');
    });
    await expect(publishGhostPost(base, key, { title: 'T', html: '<p>x</p>' }, failedAfterSend.deps)).rejects.toMatchObject({
      code: 'publish_unknown',
    });

    const overflow = harness(() => {
      throw new PinnedResponseTooLargeError(32);
    });
    await expect(publishGhostPost(base, key, { title: 'T', html: '<p>x</p>' }, overflow.deps)).rejects.toMatchObject({
      code: 'publish_unknown',
    });

    for (const response of [
      () => new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } }),
      () => new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      () => jsonResponse({ posts: [] }, 201),
      () => jsonResponse({ posts: [{}] }, 201),
      () => jsonResponse({ posts: [{ id: 'p' }] }, 201),
      () => jsonResponse({ posts: [{ id: 'p', url: 'javascript:alert(1)' }] }, 201),
    ]) {
      const { deps, calls } = harness(response);
      await expect(publishGhostPost(base, key, { title: 'T', html: '<p>x</p>' }, deps)).rejects.toMatchObject({
        code: 'publish_unknown',
      });
      expect(calls).toHaveLength(1);
    }
  });

  it('keeps explicit pre-send provider failures distinct from publish_unknown', async () => {
    const key2 = freshKey();
    const cases: Array<{ status: number; code: string }> = [
      { status: 400, code: 'content_rejected' },
      { status: 422, code: 'content_rejected' },
      { status: 403, code: 'forbidden' },
      { status: 404, code: 'not_found' },
      { status: 429, code: 'rate_limited' },
    ];
    for (const testCase of cases) {
      const { deps } = harness(() => jsonResponse({ error: 'provider detail' }, testCase.status));
      await expect(publishGhostPost(base, key2, { title: 'T', html: '<p>x</p>' }, deps)).rejects.toMatchObject({
        code: testCase.code,
      });
    }

    const rateLimited = harness(() => jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '30' }));
    await expect(publishGhostPost(base, key2, { title: 'T', html: '<p>x</p>' }, rateLimited.deps)).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 30,
    });
  });

  it('keeps definitely-unsent connection failures distinct from publish_unknown', async () => {
    const key2 = freshKey();
    for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'CERT_HAS_EXPIRED']) {
      const { deps, calls } = harness(() => {
        throw Object.assign(new Error(code), { code });
      });
      await expect(publishGhostPost(base, key2, { title: 'T', html: '<p>x</p>' }, deps)).rejects.toMatchObject({
        code: 'transient',
        requestSent: false,
      });
      expect(calls).toHaveLength(1);
    }

    const reset = harness(() => {
      throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    });
    await expect(publishGhostPost(base, key2, { title: 'T', html: '<p>x</p>' }, reset.deps)).rejects.toMatchObject({
      code: 'publish_unknown',
    });
  });

  it('marks 5xx responses on post creation as publish_unknown because Ghost may have created the post', async () => {
    const key2 = freshKey();
    for (const status of [500, 502, 503, 504]) {
      const { deps } = harness(() => jsonResponse({ error: 'provider detail' }, status));
      await expect(publishGhostPost(base, key2, { title: 'T', html: '<p>x</p>' }, deps)).rejects.toMatchObject({
        code: 'publish_unknown',
        statusCode: status,
      });
    }
  });

  it('never puts the Admin API key secret in an error message', async () => {
    const secretKey = freshKey();
    const failures: Responder[] = [
      () => jsonResponse({ error: `bad secret ${secretKey.secretHex}` }, 401),
      () => {
        throw new Error(`timeout with ${secretKey.secretHex}`);
      },
      () => new Response('<!doctype html><html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    ];
    for (const failure of failures) {
      const { deps } = harness(failure);
      const error = await publishGhostPost(base, secretKey, { title: 'T', html: '<p>x</p>' }, deps).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(GhostError);
      expect((error as Error).message).not.toContain(secretKey.secretHex);
      expect((error as Error).message).not.toContain(secretKey.id);
    }
  });
});
