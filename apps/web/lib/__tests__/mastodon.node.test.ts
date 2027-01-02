import { describe, it, expect, vi } from 'vitest';

import { RESPONSE_OVERFLOW_HEADER, type PinnedRequestOptions } from '@/lib/ssrf/pinned-request';
import {
  MASTODON_SCOPES,
  MastodonError,
  buildMastodonAuthorizeUrl,
  createMastodonStatus,
  exchangeMastodonCode,
  fetchMastodonInstance,
  inspectMastodonInstance,
  mastodonAccountMetadata,
  mastodonAccountProviderId,
  mastodonIdempotencyKey,
  multipartFileBody,
  normalizeMastodonHost,
  registerMastodonApp,
  uploadMastodonMedia,
  validateMastodonMedia,
  verifyMastodonCredentials,
  type MastodonDeps,
} from '@/lib/mastodon';
import {
  MASTODON_DEFAULT_MAX_CHARACTERS,
  MASTODON_DEFAULT_URL_RESERVED,
  defaultMastodonLimits,
  mastodonEffectiveLength,
  mastodonHandle,
  mastodonLimitsFromMetadata,
  mastodonMediaKind,
  mastodonMediaProblem,
  mastodonTextFits,
  parseSupportedMimeTypes,
} from '@/lib/mastodon-text';
import { fetchMastodonStatus } from '@/lib/mastodon-media';
import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';

async function bodyBytes(body: Blob): Promise<Buffer> {
  return Buffer.from(await body.arrayBuffer());
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function htmlResponse(status = 200): Response {
  return new Response('<!doctype html><html><body><form>Sign in</form></body></html>', {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function textResponse(body: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

interface Call {
  url: string;
  addresses: readonly string[];
  options: PinnedRequestOptions;
}

type Responder = (call: Call, index: number) => Response | Promise<Response>;

function harness(responder: Responder, lookupAddresses: readonly string[] = ['93.184.216.34']) {
  const clock = { now: 0 };
  const calls: Call[] = [];
  const request = vi.fn(
    async (url: string, addresses: readonly string[], options: PinnedRequestOptions): Promise<Response> => {
      const call = { url, addresses, options };
      calls.push(call);
      return responder(call, calls.length - 1);
    },
  );
  const lookup = vi.fn(async (_hostname: string, _options: { all: true }) =>
    lookupAddresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
  );
  const sleep = vi.fn(async (ms: number) => {
    clock.now += ms;
  });
  const deps: MastodonDeps = {
    lookup,
    request: request as unknown as typeof import('@/lib/ssrf/pinned-request').requestPinned,
    sleep,
    now: () => clock.now,
  };
  return { deps, calls, request, lookup, sleep, clock };
}

const INSTANCE_DOCUMENT = {
  domain: 'mastodon.example',
  title: 'Example Mastodon',
  version: '4.3.0',
  configuration: {
    statuses: {
      max_characters: 500,
      max_media_attachments: 6,
      characters_reserved_per_url: 23,
    },
    media_attachments: {
      image_size_limit: 8 * 1024 * 1024,
      video_size_limit: 40 * 1024 * 1024,
      description_limit: 1500,
      supported_mime_types: ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'],
    },
  },
};

async function expectMastodonError(promise: Promise<unknown>, code: string): Promise<MastodonError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MastodonError);
    const mastodonError = error as MastodonError;
    expect(mastodonError.code).toBe(code);
    return mastodonError;
  }
  throw new Error(`Expected MastodonError ${code}`);
}

describe('normalizeMastodonHost', () => {
  it.each([
    ['mastodon.social', 'mastodon.social'],
    ['  Mastodon.Social  ', 'mastodon.social'],
    ['https://mastodon.social', 'mastodon.social'],
    ['https://mastodon.social/', 'mastodon.social'],
    ['https://MASTODON.social/', 'mastodon.social'],
  ])('normalizes %s to %s', (raw, expected) => {
    expect(normalizeMastodonHost(raw)).toBe(expected);
  });

  it.each([
    ['', 'empty'],
    ['   ', 'blank'],
    ['http://mastodon.social', 'http'],
    ['ftp://mastodon.social', 'other scheme'],
    ['https://user:pass@mastodon.social', 'credentials'],
    ['https://mastodon.social:8443', 'explicit port'],
    ['https://mastodon.social/path', 'path'],
    ['https://mastodon.social/?q=1', 'query'],
    ['https://mastodon.social/#frag', 'fragment'],
    ['mastodon social', 'space'],
    ['bad..host', 'double dot'],
  ])('rejects %s (%s)', async (raw) => {
    await expectMastodonError(Promise.resolve().then(() => normalizeMastodonHost(raw)), 'invalid_host');
  });
});

describe('Mastodon SSRF and redirect handling', () => {
  it.each([
    ['loopback', ['127.0.0.1']],
    ['metadata', ['169.254.169.254']],
    ['private 10/8', ['10.0.0.5']],
    ['private 192.168', ['192.168.1.10']],
    ['ipv6 loopback', ['::1']],
    ['mixed public and private', ['93.184.216.34', '127.0.0.1']],
  ])('rejects %s resolution before calling the network', async (_name, addresses) => {
    const { deps, request } = harness(() => jsonResponse({}), addresses);
    await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'private_host');
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects unresolved hosts', async () => {
    const { deps, lookup } = harness(() => jsonResponse({}));
    lookup.mockRejectedValueOnce(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }));
    await expectMastodonError(fetchMastodonInstance('missing.example', deps), 'unresolved_host');
  });

  it('revalidates DNS on every redirect hop and pins the resolved public address', async () => {
    let hop = 0;
    const { deps, calls, lookup } = harness(() => {
      hop += 1;
      if (hop === 1) {
        return new Response(null, { status: 302, headers: { location: '/api/v2/instance' } });
      }
      return jsonResponse(INSTANCE_DOCUMENT);
    });
    const firstLookup = lookup.getMockImplementation();
    expect(firstLookup).toBeDefined();
    let callsToLookup = 0;
    lookup.mockImplementation(async (_hostname, _options) => {
      callsToLookup += 1;
      if (callsToLookup === 1) return [{ address: '93.184.216.34', family: 4 }];
      throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
    });
    await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'unresolved_host');
    expect(calls).toHaveLength(1);
  });

  it('blocks redirects to a different host', async () => {
    const { deps } = harness(
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example/api/v2/instance' } }),
    );
    const error = await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'redirect_blocked');
    expect(error.message).toContain('another host');
  });

  it('blocks non-HTTPS redirects', async () => {
    const { deps } = harness(
      () => new Response(null, { status: 302, headers: { location: 'http://mastodon.example/api/v2/instance' } }),
    );
    await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'redirect_blocked');
  });

  it('blocks redirects for non-GET requests so credentials are never replayed', async () => {
    const { deps, calls } = harness(
      () => new Response(null, { status: 307, headers: { location: '/api/v1/apps' } }),
    );
    await expectMastodonError(registerMastodonApp('mastodon.example', 'https://app.example/cb', deps), 'redirect_blocked');
    expect(calls).toHaveLength(1);
  });

  it('blocks redirects without a location or with too many hops', async () => {
    const noLocation = harness(() => new Response(null, { status: 302 }));
    await expectMastodonError(fetchMastodonInstance('mastodon.example', noLocation.deps), 'redirect_blocked');
    const loop = harness(
      () => new Response(null, { status: 302, headers: { location: '/api/v2/instance' } }),
    );
    await expectMastodonError(fetchMastodonInstance('mastodon.example', loop.deps), 'redirect_blocked');
  });

  it('treats request timeouts as transient with the timeout flag and network errors as transient', async () => {
    const timeout = harness(() => {
      throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    });
    const rejected = await expectMastodonError(fetchMastodonInstance('mastodon.example', timeout.deps), 'transient');
    expect(rejected.timedOut).toBe(true);
    const offline = harness(() => {
      throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
    });
    const down = await expectMastodonError(fetchMastodonInstance('mastodon.example', offline.deps), 'transient');
    expect(down.timedOut).toBe(false);
  });
});

describe('Mastodon instance inspection', () => {
  it('reads limits from the v2 instance document and sends only Accept', async () => {
    const { deps, calls } = harness(() => jsonResponse(INSTANCE_DOCUMENT));
    const info = await inspectMastodonInstance('https://Mastodon.Example/', deps);
    expect(info).toEqual({
      host: 'mastodon.example',
      title: 'Example Mastodon',
      version: '4.3.0',
      limits: {
        maxCharacters: 500,
        charactersReservedPerUrl: 23,
        maxMediaAttachments: 6,
        imageSizeLimit: 8 * 1024 * 1024,
        videoSizeLimit: 40 * 1024 * 1024,
        descriptionLimit: 1500,
        supportedMimeTypes: ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'],
      },
    });
    expect(calls[0].url).toBe('https://mastodon.example/api/v2/instance');
    expect(calls[0].options.method).toBe('GET');
    expect(calls[0].options.headers).toEqual({ Accept: 'application/json' });
    expect(calls[0].options.timeoutMs).toBeGreaterThan(0);
  });

  it('falls back to defaults for missing or invalid limit fields', async () => {
    const { deps } = harness(() =>
      jsonResponse({
        domain: 'mastodon.example',
        version: '4.3.0',
        configuration: {
          statuses: { max_characters: 0, characters_reserved_per_url: -1 },
          media_attachments: { supported_mime_types: [] },
        },
      }),
    );
    const info = await fetchMastodonInstance('mastodon.example', deps);
    expect(info.limits).toEqual(defaultMastodonLimits());
  });

  it('preserves an instance media attachment limit of zero', async () => {
    const { deps } = harness(() =>
      jsonResponse({
        domain: 'mastodon.example',
        version: '4.3.0',
        configuration: {
          statuses: { max_characters: 500, max_media_attachments: 0, characters_reserved_per_url: 23 },
          media_attachments: {
            image_size_limit: 0,
            video_size_limit: 0,
            description_limit: 0,
            supported_mime_types: ['image/png'],
          },
        },
      }),
    );
    const info = await fetchMastodonInstance('mastodon.example', deps);
    expect(info.limits.maxMediaAttachments).toBe(0);
    expect(info.limits.imageSizeLimit).toBe(0);
    expect(info.limits.videoSizeLimit).toBe(0);
    expect(info.limits.descriptionLimit).toBe(0);
  });

  it('prefers statuses max_media_attachments and falls back to media_attachments', async () => {
    const both = harness(() =>
      jsonResponse({
        domain: 'mastodon.example',
        version: '4.3.0',
        configuration: {
          statuses: { max_characters: 500, max_media_attachments: 2, characters_reserved_per_url: 23 },
          media_attachments: { max_media_attachments: 9 },
        },
      }),
    );
    expect((await fetchMastodonInstance('mastodon.example', both.deps)).limits.maxMediaAttachments).toBe(2);
    const legacyOnly = harness(() =>
      jsonResponse({
        domain: 'mastodon.example',
        version: '4.3.0',
        configuration: {
          statuses: { max_characters: 500, characters_reserved_per_url: 23 },
          media_attachments: { max_media_attachments: 9 },
        },
      }),
    );
    expect((await fetchMastodonInstance('mastodon.example', legacyOnly.deps)).limits.maxMediaAttachments).toBe(9);
  });

  it('rejects non-Mastodon documents with not_mastodon', async () => {
    const { deps } = harness(() => jsonResponse({ hello: 'world' }));
    await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'not_mastodon');
    const noConfig = harness(() => jsonResponse({ domain: 'x', version: '4' }));
    await expectMastodonError(fetchMastodonInstance('mastodon.example', noConfig.deps), 'not_mastodon');
    const nonObject = harness(() => jsonResponse(['array']));
    await expectMastodonError(fetchMastodonInstance('mastodon.example', nonObject.deps), 'not_mastodon');
  });

  it.each([
    [404, {}, 'endpoint_unavailable'],
    [405, {}, 'endpoint_unavailable'],
    [429, { 'retry-after': '30' }, 'rate_limited'],
    [500, {}, 'transient'],
    [503, {}, 'transient'],
  ] as const)('maps instance HTTP %i to %s', async (status, headers, code) => {
    const { deps } = harness(() => jsonResponse({ error: 'nope' }, status, headers));
    await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), code);
  });

  it('reports an over-cap instance document as too large, not endpoint unavailable', async () => {
    const { deps } = harness(
      () => new Response(null, { status: 413, headers: { [RESPONSE_OVERFLOW_HEADER]: '1' } }),
    );
    const error = await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'invalid_response');
    expect(error.message).toBe(
      'This Mastodon instance returned a response larger than 1000000 bytes for /api/v2/instance.',
    );
    expect(error.statusCode).toBe(502);
  });

  it('treats a 400/422 instance check as not_mastodon', async () => {
    const { deps } = harness(() => jsonResponse({ error: 'bad' }, 422));
    await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'not_mastodon');
  });

  it('maps an HTML login or WAF page returned with 200 to endpoint_unavailable', async () => {
    const { deps } = harness(() => htmlResponse(200));
    const error = await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'endpoint_unavailable');
    expect(error.message).toContain('/api/v2/instance');
    expect(error.message).not.toContain('<html');
    expect(error.detail).toBe('/api/v2/instance: HTTP 200, text/html');
  });

  it.each([
    ['a JSON 404', () => jsonResponse({ error: 'Not   <b>Found</b>' }, 404), 'HTTP 404, application/json: Not Found'],
    ['a plain text 405', () => textResponse('no such method', 405, { 'content-type': 'Text/Plain;charset=utf-8' }), 'HTTP 405, text/plain: no such method'],
    ['an empty 404', () => new Response(null, { status: 404 }), 'HTTP 404, no content type'],
    ['an HTML page with no content type', () => new Response(new TextEncoder().encode('<html>x</html>'), { status: 200 }), 'HTTP 200, no content type'],
  ])('says what the instance answered for %s', async (_label, answer, detail) => {
    const { deps } = harness(answer);
    const error = await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'endpoint_unavailable');
    expect(error.detail).toBe(`/api/v2/instance: ${detail}`);
  });

  it('never keeps a long content type whole', async () => {
    const { deps } = harness(() => textResponse('', 404, { 'content-type': `text/${'x'.repeat(500)}` }));
    const error = await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'endpoint_unavailable');
    expect(error.detail?.length).toBeLessThan(150);
  });

  it.each([502, 503])('maps an HTML maintenance page with %i to transient, not endpoint_unavailable', async (status) => {
    const { deps } = harness(() => htmlResponse(status));
    const error = await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'transient');
    expect(error.statusCode).toBe(502);
    expect(error.message).toContain(`(${status})`);
  });

  it('maps an HTML error page with 403 to endpoint_unavailable rather than parsing HTML', async () => {
    const { deps } = harness(() => htmlResponse(403));
    const error = await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'endpoint_unavailable');
    expect(error.detail).toBe('/api/v2/instance: HTTP 403, text/html');
  });

  it('returns endpoint_unavailable for an HTML error page with 404', async () => {
    const { deps } = harness(() => htmlResponse(404));
    await expectMastodonError(fetchMastodonInstance('mastodon.example', deps), 'endpoint_unavailable');
  });
});

describe('Mastodon dynamic app registration and OAuth', () => {
  it('registers the app on the instance with exactly the required scopes and no preconfigured credentials', async () => {
    const { deps, calls } = harness(() =>
      jsonResponse({ client_id: 'cid-1', client_secret: 'csec-1' }, 200),
    );
    const app = await registerMastodonApp('mastodon.example', 'https://app.example/api/mastodon-connect/callback', deps);
    expect(app).toEqual({ instance: 'mastodon.example', clientId: 'cid-1', clientSecret: 'csec-1' });
    expect(calls[0].url).toBe('https://mastodon.example/api/v1/apps');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers).toMatchObject({
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    const params = new URLSearchParams(String(calls[0].options.body));
    expect(params.get('client_name')).toBe('Post Engineer');
    expect(params.get('redirect_uris')).toBe('https://app.example/api/mastodon-connect/callback');
    expect(params.get('scopes')).toBe(MASTODON_SCOPES);
    expect(params.get('scopes')).toBe('read:accounts write:statuses write:media');
    expect(params.get('website')).toBe('https://app.example');
  });

  it('falls back to a website origin when the redirect URI is not parseable', async () => {
    const { deps, calls } = harness(() => jsonResponse({ client_id: 'cid', client_secret: 'sec' }));
    await registerMastodonApp('mastodon.example', 'not a url', deps);
    const params = new URLSearchParams(String(calls[0].options.body));
    expect(params.get('website')).toBe('https://post-engineer.com');
  });

  it.each([403, 404, 422, 500])('maps registration rejection %i', async (status) => {
    const { deps } = harness(() => jsonResponse({ error: 'registration_disabled' }, status));
    if (status === 500) {
      await expectMastodonError(registerMastodonApp('mastodon.example', 'https://app.example/cb', deps), 'transient');
    } else {
      const error = await expectMastodonError(
        registerMastodonApp('mastodon.example', 'https://app.example/cb', deps),
        'registration_disabled',
      );
      expect(error.message).toContain('registration');
    }
  });

  it('keeps rate limiting and network ambiguity distinct during registration', async () => {
    const limited = harness(() => jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '60' }));
    const error = await expectMastodonError(
      registerMastodonApp('mastodon.example', 'https://app.example/cb', limited.deps),
      'rate_limited',
    );
    expect(error.retryAfterSeconds).toBe(60);
    const html = harness(() => htmlResponse(200));
    await expectMastodonError(registerMastodonApp('mastodon.example', 'https://app.example/cb', html.deps), 'endpoint_unavailable');
  });

  it('rejects successful registration responses without app credentials', async () => {
    const { deps } = harness(() => jsonResponse({ client_id: 'cid' }));
    await expectMastodonError(registerMastodonApp('mastodon.example', 'https://app.example/cb', deps), 'registration_disabled');
    const notObject = harness(() => jsonResponse([]));
    await expectMastodonError(registerMastodonApp('mastodon.example', 'https://app.example/cb', notObject.deps), 'not_mastodon');
  });

  it('builds the authorize URL with the exact scope set', () => {
    const url = new URL(buildMastodonAuthorizeUrl('mastodon.example', 'cid 1', 'https://app.example/cb', 'state-1'));
    expect(`${url.origin}${url.pathname}`).toBe('https://mastodon.example/oauth/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('cid 1');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example/cb');
    expect(url.searchParams.get('scope')).toBe('read:accounts write:statuses write:media');
    expect(url.searchParams.get('state')).toBe('state-1');
  });

  it('exchanges the code with the stored client credentials', async () => {
    const { deps, calls } = harness(() => jsonResponse({ access_token: 'tok-1', token_type: 'bearer' }));
    const token = await exchangeMastodonCode(
      {
        host: 'mastodon.example',
        clientId: 'cid-1',
        clientSecret: 'csec-1',
        code: 'auth-code',
        redirectUri: 'https://app.example/cb',
      },
      deps,
    );
    expect(token).toEqual({ accessToken: 'tok-1', tokenType: 'bearer' });
    expect(calls[0].url).toBe('https://mastodon.example/oauth/token');
    expect(calls[0].options.method).toBe('POST');
    const params = new URLSearchParams(String(calls[0].options.body));
    expect(params.get('grant_type')).toBe('authorization_code');
    expect(params.get('code')).toBe('auth-code');
    expect(params.get('client_id')).toBe('cid-1');
    expect(params.get('client_secret')).toBe('csec-1');
    expect(params.get('redirect_uri')).toBe('https://app.example/cb');
  });

  it('defaults token type to Bearer and treats a rejected exchange as oauth_failed', async () => {
    const ok = harness(() => jsonResponse({ access_token: 'tok' }));
    expect(await exchangeMastodonCode(
      { host: 'mastodon.example', clientId: 'c', clientSecret: 's', code: 'x', redirectUri: 'https://app.example/cb' },
      ok.deps,
    )).toEqual({ accessToken: 'tok', tokenType: 'Bearer' });
    const rejected = harness(() => jsonResponse({ error: 'invalid_grant' }, 400));
    const error = await expectMastodonError(
      exchangeMastodonCode(
        { host: 'mastodon.example', clientId: 'c', clientSecret: 's', code: 'x', redirectUri: 'https://app.example/cb' },
        rejected.deps,
      ),
      'oauth_failed',
    );
    expect(error.detail).toBe('invalid_grant');
    const limited = harness(() => jsonResponse({ error: 'slow' }, 429, { 'retry-after': '10' }));
    await expectMastodonError(
      exchangeMastodonCode(
        { host: 'mastodon.example', clientId: 'c', clientSecret: 's', code: 'x', redirectUri: 'https://app.example/cb' },
        limited.deps,
      ),
      'rate_limited',
    );
    const down = harness(() => jsonResponse({}, 502));
    await expectMastodonError(
      exchangeMastodonCode(
        { host: 'mastodon.example', clientId: 'c', clientSecret: 's', code: 'x', redirectUri: 'https://app.example/cb' },
        down.deps,
      ),
      'transient',
    );
  });

  it('rejects an exchange response without a token or with HTML', async () => {
    const noToken = harness(() => jsonResponse({ token_type: 'bearer' }));
    await expectMastodonError(
      exchangeMastodonCode(
        { host: 'mastodon.example', clientId: 'c', clientSecret: 's', code: 'x', redirectUri: 'https://app.example/cb' },
        noToken.deps,
      ),
      'oauth_failed',
    );
    const html = harness(() => htmlResponse(200));
    await expectMastodonError(
      exchangeMastodonCode(
        { host: 'mastodon.example', clientId: 'c', clientSecret: 's', code: 'x', redirectUri: 'https://app.example/cb' },
        html.deps,
      ),
      'endpoint_unavailable',
    );
  });

  it('verifies credentials with the bearer token and builds the full acct handle', async () => {
    const { deps, calls } = harness(() =>
      jsonResponse({
        id: '42',
        username: 'alice',
        acct: 'alice',
        display_name: 'Alice',
        avatar: 'https://files.mastodon.example/alice.png',
      }),
    );
    const profile = await verifyMastodonCredentials('mastodon.example', 'secret-token', deps);
    expect(profile).toEqual({
      id: '42',
      username: 'alice',
      acct: 'alice@mastodon.example',
      displayName: 'Alice',
      avatar: 'https://files.mastodon.example/alice.png',
    });
    expect(calls[0].url).toBe('https://mastodon.example/api/v1/accounts/verify_credentials');
    expect(calls[0].options.headers).toEqual({
      Accept: 'application/json',
      Authorization: 'Bearer secret-token',
    });
  });

  it('keeps a remote acct that already includes a domain and falls back display name to username', async () => {
    const { deps } = harness(() =>
      jsonResponse({ id: '1', username: 'bob', acct: 'bob@other.example', display_name: '' }),
    );
    const profile = await verifyMastodonCredentials('mastodon.example', 'tok', deps);
    expect(profile.acct).toBe('bob@other.example');
    expect(profile.displayName).toBe('bob');
    expect(profile.avatar).toBeNull();
  });

  it('rejects incomplete profile payloads and maps HTTP errors', async () => {
    const incomplete = harness(() => jsonResponse({ id: '1', username: 'bob' }));
    await expectMastodonError(verifyMastodonCredentials('mastodon.example', 'tok', incomplete.deps), 'invalid_response');
    const html = harness(() => htmlResponse(200));
    await expectMastodonError(verifyMastodonCredentials('mastodon.example', 'tok', html.deps), 'endpoint_unavailable');
    const unauthorized = harness(() => jsonResponse({ error: 'invalid token' }, 401));
    await expectMastodonError(verifyMastodonCredentials('mastodon.example', 'tok', unauthorized.deps), 'unauthorized');
    const htmlAuth = harness(() => htmlResponse(200));
    await expectMastodonError(verifyMastodonCredentials('mastodon.example', 'tok', htmlAuth.deps), 'endpoint_unavailable');
  });

  it('refuses a profile whose id, username or acct exceeds its maximum (#1419)', async () => {
    const longId = harness(() =>
      jsonResponse({ id: '1'.repeat(65), username: 'alice', acct: 'alice' }),
    );
    await expectMastodonError(verifyMastodonCredentials('mastodon.example', 'tok', longId.deps), 'invalid_response');

    const longUsername = harness(() =>
      jsonResponse({ id: '42', username: 'u'.repeat(101), acct: 'alice' }),
    );
    await expectMastodonError(verifyMastodonCredentials('mastodon.example', 'tok', longUsername.deps), 'invalid_response');

    const longAcct = harness(() =>
      jsonResponse({ id: '42', username: 'alice', acct: `${'a'.repeat(300)}@${'b'.repeat(300)}` }),
    );
    await expectMastodonError(verifyMastodonCredentials('mastodon.example', 'tok', longAcct.deps), 'invalid_response');
  });

  it('accepts profile identity fields exactly at their maximum (#1419)', async () => {
    const { deps } = harness(() =>
      jsonResponse({ id: '1'.repeat(64), username: 'u'.repeat(100), acct: 'alice', display_name: 'Alice' }),
    );
    const profile = await verifyMastodonCredentials('mastodon.example', 'tok', deps);
    expect(profile.id).toBe('1'.repeat(64));
    expect(profile.username).toBe('u'.repeat(100));
  });

  it('truncates an over-long display name instead of storing it whole (#1419)', async () => {
    const { deps } = harness(() =>
      jsonResponse({ id: '42', username: 'alice', acct: 'alice', display_name: 'd'.repeat(500) }),
    );
    const profile = await verifyMastodonCredentials('mastodon.example', 'tok', deps);
    expect(profile.displayName).toBe('d'.repeat(200));
  });

  it('keeps only https avatars of at most 2048 characters (#1419)', async () => {
    const base = { id: '42', username: 'alice', acct: 'alice' };
    const httpAvatar = harness(() => jsonResponse({ ...base, avatar: 'http://files.example/alice.png' }));
    expect((await verifyMastodonCredentials('mastodon.example', 'tok', httpAvatar.deps)).avatar).toBeNull();

    const longAvatar = `https://files.example/${'a'.repeat(2100)}`;
    const overLong = harness(() => jsonResponse({ ...base, avatar: longAvatar }));
    expect((await verifyMastodonCredentials('mastodon.example', 'tok', overLong.deps)).avatar).toBeNull();

    const atLimit = `https://files.example/${'a'.repeat(2048 - 'https://files.example/'.length)}`;
    const kept = harness(() => jsonResponse({ ...base, avatar: atLimit }));
    expect((await verifyMastodonCredentials('mastodon.example', 'tok', kept.deps)).avatar).toBe(atLimit);
  });
});

describe('Mastodon account identity, metadata and media contract', () => {
  it('scopes provider account ids by instance so colliding account ids never collide', () => {
    const first = mastodonAccountProviderId('mastodon.example', '42');
    const second = mastodonAccountProviderId('other.example', '42');
    expect(first).toBe('mastodon.example:42');
    expect(second).toBe('other.example:42');
    expect(first).not.toBe(second);
  });

  it('stores the required metadata fields', () => {
    const metadata = mastodonAccountMetadata(
      {
        host: 'mastodon.example',
        title: 'Example',
        version: '4.3.0',
        limits: defaultMastodonLimits(),
      },
      {
        id: '42',
        username: 'alice',
        acct: 'alice@mastodon.example',
        displayName: 'Alice',
        avatar: null,
      },
    );
    expect(metadata).toEqual({
      instance: 'mastodon.example',
      acct: 'alice@mastodon.example',
      display_name: 'Alice',
      avatar: null,
      max_characters: MASTODON_DEFAULT_MAX_CHARACTERS,
      characters_reserved_per_url: MASTODON_DEFAULT_URL_RESERVED,
      max_media_attachments: 4,
      image_size_limit: MAX_IMAGE_UPLOAD_BYTES,
      video_size_limit: MAX_VIDEO_UPLOAD_BYTES,
      description_limit: 1500,
      supported_mime_types: ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'],
    });
  });

  it('builds @user@instance handles and never doubles the instance', () => {
    expect(mastodonHandle('alice', 'mastodon.example')).toBe('@alice@mastodon.example');
    expect(mastodonHandle('alice@mastodon.example', 'mastodon.example')).toBe('@alice@mastodon.example');
    expect(mastodonHandle('@alice', 'mastodon.example')).toBe('@alice@mastodon.example');
    expect(mastodonHandle('@alice@other.example', 'mastodon.example')).toBe('@alice@other.example');
    expect(mastodonHandle('', 'mastodon.example')).toBe('@mastodon.example');
  });

  it('parses limits from stored metadata with safe defaults', () => {
    expect(mastodonLimitsFromMetadata({})).toEqual(defaultMastodonLimits());
    const parsed = mastodonLimitsFromMetadata({
      max_characters: 1000,
      characters_reserved_per_url: 0,
      max_media_attachments: 2,
      image_size_limit: 1024,
      video_size_limit: 2048,
      description_limit: 500,
      supported_mime_types: [' IMAGE/PNG ', 'image/png', ''],
    });
    expect(parsed).toEqual({
      maxCharacters: 1000,
      charactersReservedPerUrl: 0,
      maxMediaAttachments: 2,
      imageSizeLimit: 1024,
      videoSizeLimit: 2048,
      descriptionLimit: 500,
      supportedMimeTypes: ['image/png'],
    });
    expect(mastodonLimitsFromMetadata({ max_media_attachments: 0 }).maxMediaAttachments).toBe(0);
    expect(mastodonLimitsFromMetadata({ max_media_attachments: -1 }).maxMediaAttachments).toBe(4);
    const zeroed = mastodonLimitsFromMetadata({
      image_size_limit: 0,
      video_size_limit: 0,
      description_limit: 0,
    });
    expect(zeroed.imageSizeLimit).toBe(0);
    expect(zeroed.videoSizeLimit).toBe(0);
    expect(zeroed.descriptionLimit).toBe(0);
  });

  it('caps the number and length of instance media types (#1419)', () => {
    const many = Array.from({ length: 65 }, (_, index) => `image/type-${index}`);
    expect(parseSupportedMimeTypes(many)).toHaveLength(64);
    expect(parseSupportedMimeTypes(Array.from({ length: 64 }, (_, index) => `image/type-${index}`))).toHaveLength(64);

    expect(parseSupportedMimeTypes(['image/png', 'x'.repeat(101)])).toEqual(['image/png']);
    expect(parseSupportedMimeTypes(['x'.repeat(100)])).toEqual(['x'.repeat(100)]);
    expect(parseSupportedMimeTypes(['x'.repeat(500)])).toEqual(defaultMastodonLimits().supportedMimeTypes);
  });

  it('counts URLs with the instance reserved length and unicode code points', () => {
    const limits = { maxCharacters: 30, charactersReservedPerUrl: 23 };
    expect(mastodonEffectiveLength('see https://example.com/a/very/long/path', 23)).toBe(4 + 23);
    expect(mastodonEffectiveLength('see https://example.com/x and https://example.com/y', 23)).toBe(4 + 23 + 5 + 23);
    expect(mastodonEffectiveLength('😀😀', 23)).toBe(2);
    expect(mastodonEffectiveLength('plain text', 23)).toBe(10);
    expect(mastodonTextFits('a'.repeat(30), limits)).toBe(true);
    expect(mastodonTextFits('a'.repeat(31), limits)).toBe(false);
    expect(mastodonTextFits('https://example.com/' + 'a'.repeat(100), limits)).toBe(true);
  });

  it('accepts only JPEG/PNG images and MP4/MOV videos within product and instance caps', () => {
    expect(mastodonMediaKind('image/jpeg')).toBe('image');
    expect(mastodonMediaKind('image/png')).toBe('image');
    expect(mastodonMediaKind('video/mp4')).toBe('video');
    expect(mastodonMediaKind('video/quicktime')).toBe('video');
    expect(mastodonMediaKind('image/gif')).toBeNull();
    expect(mastodonMediaKind('video/webm')).toBeNull();

    const limits = defaultMastodonLimits();
    expect(mastodonMediaProblem('image/webp', 10, limits)).toContain('JPEG or PNG');
    expect(mastodonMediaProblem('image/png', MAX_IMAGE_UPLOAD_BYTES, limits)).toBeNull();
    expect(mastodonMediaProblem('image/png', MAX_IMAGE_UPLOAD_BYTES + 1, limits)).toContain(
      'Post Engineer accepts image files up to 8 MB.',
    );
    expect(mastodonMediaProblem('video/mp4', MAX_VIDEO_UPLOAD_BYTES, limits)).toBeNull();
    expect(mastodonMediaProblem('video/mp4', MAX_VIDEO_UPLOAD_BYTES + 1, limits)).toContain('MB');

    const restricted = { ...limits, imageSizeLimit: 1024, supportedMimeTypes: ['image/png', 'video/mp4'] };
    expect(mastodonMediaProblem('image/png', 1024, restricted)).toBeNull();
    expect(mastodonMediaProblem('image/png', 1025, restricted)).toContain('This Mastodon instance accepts image files up to 1024 bytes');
    expect(mastodonMediaProblem('image/jpeg', 10, restricted)).toContain('does not accept image/jpeg');
    expect(mastodonMediaProblem('video/mp4', 2048, { ...restricted, videoSizeLimit: 1024 })).toContain('video files');
  });

  it('validates media through validateMastodonMedia with the effective cap', () => {
    const limits = { ...defaultMastodonLimits(), imageSizeLimit: 4096 };
    expect(validateMastodonMedia('image/png', 4096, limits)).toEqual({
      kind: 'image',
      productCapBytes: MAX_IMAGE_UPLOAD_BYTES,
      effectiveLimitBytes: 4096,
    });
    expect(() => validateMastodonMedia('image/gif', 10, limits)).toThrow(MastodonError);
    try {
      validateMastodonMedia('image/png', 4097, limits);
    } catch (error) {
      expect((error as MastodonError).code).toBe('media_not_allowed');
    }
  });

  it('derives a deterministic idempotency key per slot and account', () => {
    const first = mastodonIdempotencyKey('slot-1', 'mastodon.example:42');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(mastodonIdempotencyKey('slot-1', 'mastodon.example:42')).toBe(first);
    expect(mastodonIdempotencyKey('slot-2', 'mastodon.example:42')).not.toBe(first);
    expect(mastodonIdempotencyKey('slot-1', 'other.example:42')).not.toBe(first);
  });

  it('builds a single-file multipart body safely', async () => {
    const body = await bodyBytes(multipartFileBody('boundary-1', {
      bytes: new Uint8Array([1, 2, 3]),
      filename: 'my photo?.png',
      contentType: 'image/png',
    }));
    const text = body.toString('latin1');
    expect(text).toContain('--boundary-1\r\n');
    expect(text).toContain('name="file"; filename="my_photo_.png"');
    expect(text).toContain('Content-Type: image/png');
    expect(body.includes(Buffer.from([1, 2, 3]))).toBe(true);
    expect(text).toContain('\r\n--boundary-1--\r\n');
  });

  it('falls back to application/octet-stream for unsafe multipart content types', async () => {
    const body = await bodyBytes(multipartFileBody('boundary-2', {
      bytes: new Uint8Array([1]),
      filename: 'photo.png',
      contentType: 'image/png\r\nX-Injected: yes',
    }));
    const text = body.toString('latin1');
    expect(text).toContain('Content-Type: application/octet-stream\r\n\r\n');
    expect(text).not.toContain('X-Injected');
  });

  it('accepts a valid MIME type with parameters excluded', async () => {
    const body = await bodyBytes(multipartFileBody('boundary-3', {
      bytes: new Uint8Array([1]),
      filename: 'photo.png',
      contentType: '  image/png  ',
    }));
    expect(body.toString('latin1')).toContain('Content-Type: image/png\r\n\r\n');
  });
});

describe('Mastodon media upload, polling and status publishing', () => {
  it('uploads a single media file and returns immediately on 200', async () => {
    const { deps, calls } = harness(() => jsonResponse({ id: 'media-1' }, 200));
    const result = await uploadMastodonMedia(
      {
        host: 'mastodon.example',
        accessToken: 'secret-token',
        bytes: new Uint8Array([1, 2, 3]),
        filename: 'clip.mp4',
        contentType: 'video/mp4',
      },
      deps,
    );
    expect(result).toEqual({ id: 'media-1' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://mastodon.example/api/v2/media');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers).toMatchObject({
      Accept: 'application/json',
      Authorization: 'Bearer secret-token',
    });
    expect(String(calls[0].options.headers?.['Content-Type'])).toMatch(/^multipart\/form-data; boundary=/);
    const body = (await bodyBytes(calls[0].options.body as Blob)).toString('latin1');
    expect(body).toContain('filename="clip.mp4"');
    expect(body).toContain('Content-Type: video/mp4');
  });

  it('polls 202/206 media processing with backoff until ready', async () => {
    const responses: Response[] = [
      jsonResponse({ id: 'media-2' }, 202),
      jsonResponse({ id: 'media-2' }, 206),
      jsonResponse({ id: 'media-2', url: 'https://files.mastodon.example/media-2.mp4' }, 200),
    ];
    const { deps, calls, sleep } = harness((_call, index) => responses[index]);
    const result = await uploadMastodonMedia(
      {
        host: 'mastodon.example',
        accessToken: 'tok',
        bytes: new Uint8Array([1]),
        filename: 'clip.mp4',
        contentType: 'video/mp4',
      },
      deps,
    );
    expect(result).toEqual({ id: 'media-2' });
    expect(calls.map((call) => call.url)).toEqual([
      'https://mastodon.example/api/v2/media',
      'https://mastodon.example/api/v1/media/media-2',
      'https://mastodon.example/api/v1/media/media-2',
    ]);
    expect(calls[1].options.headers).toEqual({ Accept: 'application/json', Authorization: 'Bearer tok' });
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1000]);
  });

  it('accepts a non-standard ready response carrying a url after polling', async () => {
    const responses: Response[] = [
      jsonResponse({ id: 'media-3' }, 206),
      jsonResponse({ id: 'media-3', url: 'https://files.mastodon.example/3.png' }, 201),
    ];
    const { deps } = harness((_call, index) => responses[index]);
    const result = await uploadMastodonMedia(
      { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'image.png', contentType: 'image/png' },
      deps,
    );
    expect(result).toEqual({ id: 'media-3' });
  });

  it('fails with media_processing_timeout when polling times out', async () => {
    const { deps, sleep } = harness((_call, index) => {
      if (index === 0) return jsonResponse({ id: 'media-4' }, 202);
      return jsonResponse({ id: 'media-4' }, 206);
    });
    const depsWithTimeout: MastodonDeps = { ...deps, mediaPollIntervalMs: 1000, mediaPollTimeoutMs: 5000 };
    const error = await expectMastodonError(
      uploadMastodonMedia(
        { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
        depsWithTimeout,
      ),
      'media_processing_timeout',
    );
    expect(error.message).toContain('processing');
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1000, 2000, 2000]);
  });

  it('maps upload HTTP errors and malformed success bodies', async () => {
    const rejected = harness(() => jsonResponse({ error: '<b>video too long</b>' }, 422));
    const error = await expectMastodonError(
      uploadMastodonMedia(
        { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
        rejected.deps,
      ),
      'content_rejected',
    );
    expect(error.detail).toBe('video too long');
    expect(error.message).not.toContain('<b>');

    const unauth = harness(() => jsonResponse({ error: 'unauthorized' }, 401));
    await expectMastodonError(
      uploadMastodonMedia(
        { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
        unauth.deps,
      ),
      'unauthorized',
    );
    const noId = harness(() => jsonResponse({ no: 'id' }));
    await expectMastodonError(
      uploadMastodonMedia(
        { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
        noId.deps,
      ),
      'invalid_response',
    );
    const html = harness(() => htmlResponse(200));
    const unavailable = await expectMastodonError(
      uploadMastodonMedia(
        { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
        html.deps,
      ),
      'endpoint_unavailable',
    );
    expect(unavailable.message).toContain('/api/v2/media');
    expect(unavailable.detail).toBe('/api/v2/media: HTTP 200, text/html');
  });

  it('retries a 404 during media polling until the media is ready', async () => {
    const responses: Response[] = [
      jsonResponse({ id: 'media-5' }, 202),
      jsonResponse({ error: 'not found' }, 404),
      jsonResponse({ id: 'media-5', url: 'https://files.mastodon.example/media-5.mp4' }, 200),
    ];
    const { deps, calls, sleep } = harness((_call, index) => responses[index]);
    const result = await uploadMastodonMedia(
      { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
      deps,
    );
    expect(result).toEqual({ id: 'media-5' });
    expect(calls.map((call) => call.url)).toEqual([
      'https://mastodon.example/api/v2/media',
      'https://mastodon.example/api/v1/media/media-5',
      'https://mastodon.example/api/v1/media/media-5',
    ]);
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1000]);
  });

  it('stops polling and rejects with the abort reason when the caller aborts', async () => {
    const controller = new AbortController();
    const responses: Response[] = [jsonResponse({ id: 'media-7' }, 202), jsonResponse({ id: 'media-7' }, 206)];
    const { deps, calls, request } = harness((_call, index) => responses[index]);
    const sleep = vi.fn(async () => {
      controller.abort(new Error('client cancelled'));
    });
    await expect(
      uploadMastodonMedia(
        { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
        { ...deps, sleep, signal: controller.signal },
      ),
    ).rejects.toThrow('client cancelled');
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(calls.map((call) => call.url)).toEqual([
      'https://mastodon.example/api/v2/media',
      'https://mastodon.example/api/v1/media/media-7',
    ]);
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('/api/v2/media'),
      expect.any(Array),
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('maps an HTML polling page to endpoint_unavailable', async () => {
    const responses: Response[] = [jsonResponse({ id: 'media-6' }, 202), htmlResponse(200)];
    const { deps } = harness((_call, index) => responses[index]);
    const error = await expectMastodonError(
      uploadMastodonMedia(
        { host: 'mastodon.example', accessToken: 'tok', bytes: new Uint8Array([1]), filename: 'clip.mp4', contentType: 'video/mp4' },
        deps,
      ),
      'endpoint_unavailable',
    );
    expect(error.message).toContain('/api/v1/media/media-6');
  });

  it('publishes a public status with media ids, no language field and the idempotency key header', async () => {
    const { deps, calls } = harness(() =>
      jsonResponse({ id: 'status-1', url: 'https://mastodon.example/@alice/status-1', uri: 'tag:mastodon.example,2026:status-1' }, 200),
    );
    const result = await createMastodonStatus(
      {
        host: 'mastodon.example',
        accessToken: 'secret-token',
        status: 'Hello Mastodon',
        mediaIds: ['media-1'],
        idempotencyKey: 'idem-key-1',
      },
      deps,
    );
    expect(result).toEqual({
      id: 'status-1',
      url: 'https://mastodon.example/@alice/status-1',
      uri: 'tag:mastodon.example,2026:status-1',
    });
    expect(calls[0].url).toBe('https://mastodon.example/api/v1/statuses');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers).toMatchObject({
      Accept: 'application/json',
      Authorization: 'Bearer secret-token',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idem-key-1',
    });
    const payload = JSON.parse(String(calls[0].options.body)) as Record<string, unknown>;
    expect(payload).toEqual({
      status: 'Hello Mastodon',
      visibility: 'public',
      media_ids: ['media-1'],
    });
    expect('language' in payload).toBe(false);
  });

  it('omits media_ids when there is no media and allows a null URL', async () => {
    const { deps, calls } = harness(() => jsonResponse({ id: 'status-2', url: null, uri: 'tag:status-2' }));
    const result = await createMastodonStatus(
      { host: 'mastodon.example', accessToken: 'tok', status: 'Text only', idempotencyKey: 'idem-2' },
      deps,
    );
    expect(result).toEqual({ id: 'status-2', url: null, uri: 'tag:status-2' });
    const payload = JSON.parse(String(calls[0].options.body)) as Record<string, unknown>;
    expect(payload).toEqual({ status: 'Text only', visibility: 'public' });
  });

  it('reads a public status without the account token, which lacks read:statuses and would be refused', async () => {
    const { deps, calls } = harness(() => jsonResponse({ id: '1', favourites_count: 8, replies_count: 2 }));
    await expect(fetchMastodonStatus('mastodon.example', '1', deps)).resolves.toMatchObject({ favourites_count: 8 });
    expect(calls[0].url).toBe('https://mastodon.example/api/v1/statuses/1');
    expect(calls[0].options.headers).toEqual({ Accept: 'application/json' });
    const gone = harness(() => jsonResponse({ error: 'Record not found' }, 404));
    await expect(fetchMastodonStatus('mastodon.example', '1', gone.deps)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('maps 401 to unauthorized and 422/400 to content_rejected with sanitized detail', async () => {
    const unauth = harness(() => jsonResponse({ error: 'The access token is invalid' }, 401));
    await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, unauth.deps),
      'unauthorized',
    );
    const forbidden = harness(() => jsonResponse({ error: 'Insufficient scope' }, 403));
    await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, forbidden.deps),
      'unauthorized',
    );
    const rejected = harness(() => jsonResponse({ error: '<script>alert(1)</script> status text is too long' }, 422));
    const error = await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, rejected.deps),
      'content_rejected',
    );
    expect(error.detail).toBe('alert(1) status text is too long');
    expect(error.message).not.toContain('alert');
  });

  it('maps 429 with Retry-After and 5xx/network errors', async () => {
    const limited = harness(() => jsonResponse({ error: 'rate limit' }, 429, { 'retry-after': '120' }));
    const error = await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, limited.deps),
      'rate_limited',
    );
    expect(error.retryAfterSeconds).toBe(120);
    expect(error.detail).toBe('rate limit');
    const dateLimited = harness(() =>
      jsonResponse({}, 429, { 'retry-after': new Date(Date.now() + 90_000).toUTCString() }),
    );
    const dated = await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, dateLimited.deps),
      'rate_limited',
    );
    expect(dated.retryAfterSeconds).toBeGreaterThanOrEqual(80);
    expect(dated.retryAfterSeconds).toBeLessThanOrEqual(100);
    const busy = harness(() => jsonResponse({ error: 'db down' }, 503));
    await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, busy.deps),
      'transient',
    );
    const offline = harness(() => {
      throw Object.assign(new Error('network down'), { code: 'ECONNRESET' });
    });
    const ambiguous = await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, offline.deps),
      'publish_unknown',
    );
    expect(ambiguous.statusCode).toBe(502);
  });

  it('treats every status POST network failure as publish_unknown', async () => {
    const timeout = harness(() => {
      throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    });
    const error = await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'same-key' }, timeout.deps),
      'publish_unknown',
    );
    expect(error.message).toContain('same idempotency key');
    expect(error.statusCode).toBe(504);
    const offline = harness(() => {
      throw Object.assign(new Error('offline'), { code: 'ENOTFOUND' });
    });
    const network = await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'same-key' }, offline.deps),
      'publish_unknown',
    );
    expect(network.statusCode).toBe(502);
  });

  it('propagates a caller abort during a status POST without mapping it to publish_unknown', async () => {
    const controller = new AbortController();
    controller.abort(new Error('client cancelled'));
    const { deps, request } = harness(() => jsonResponse({ id: 'unused' }));
    await expect(
      createMastodonStatus(
        { host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'same-key' },
        { ...deps, signal: controller.signal },
      ),
    ).rejects.toThrow('client cancelled');
    expect(request).not.toHaveBeenCalled();
  });

  it('maps HTML pages and unreadable/missing status ids appropriately', async () => {
    const html = harness(() => htmlResponse(200));
    const unavailable = await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, html.deps),
      'endpoint_unavailable',
    );
    expect(unavailable.message).toContain('/api/v1/statuses');
    const notJson = harness(() => textResponse('not json', 200, { 'content-type': 'text/plain' }));
    await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, notJson.deps),
      'publish_unknown',
    );
    const noId = harness(() => jsonResponse({ url: 'https://mastodon.example/status' }));
    await expectMastodonError(
      createMastodonStatus({ host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: 'k' }, noId.deps),
      'publish_unknown',
    );
  });

  it('retries a timed-out status POST only when the deterministic idempotency key is reused', async () => {
    const calls: PinnedRequestOptions[] = [];
    let attempt = 0;
    const { deps } = harness((call) => {
      calls.push(call.options);
      attempt += 1;
      if (attempt === 1) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
      return jsonResponse({ id: 'status-after-timeout', url: 'https://mastodon.example/@alice/1' });
    });
    const key = mastodonIdempotencyKey('slot-7', 'mastodon.example:42');
    await expectMastodonError(
      createMastodonStatus(
        { host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: key },
        deps,
      ),
      'publish_unknown',
    );
    const retried = await createMastodonStatus(
      { host: 'mastodon.example', accessToken: 'tok', status: 'hi', idempotencyKey: key },
      deps,
    );
    expect(retried.id).toBe('status-after-timeout');
    expect(calls).toHaveLength(2);
    expect(calls[0].headers?.['Idempotency-Key']).toBe(key);
    expect(calls[1].headers?.['Idempotency-Key']).toBe(key);
  });
});
