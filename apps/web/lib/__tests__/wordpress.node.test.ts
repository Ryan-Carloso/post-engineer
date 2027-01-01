import { describe, expect, it } from 'vitest';

import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/contracts/upload-types';
import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { WordpressError } from '@/lib/errors';
import { PinnedResponseTooLargeError, RESPONSE_OVERFLOW_HEADER, type PinnedRequestOptions } from '@/lib/ssrf/pinned-request';
import {
  checkWordpressCredential,
  createWordpressPost,
  discoverWordpressRestRoot,
  fetchWordpressSiteInfo,
  normalizeWordpressSiteUrl,
  parseLinkHeader,
  parseWordpressAccountLimits,
  productMediaLimitBytes,
  testWordpressConnection,
  uploadWordpressMedia,
  wordpressAuthHeader,
  wordpressErrorStatus,
  wordpressImageHtml,
  wordpressMediaIssue,
  wordpressParagraphsToHtml,
  wordpressPostContentHtml,
  wordpressProviderAccountId,
  wordpressRestEndpoint,
  wordpressVideoEmbedHtml,
  type WordpressDeps,
  type WordpressRestRoot,
} from '@/lib/wordpress';

const PUBLIC_IP = '93.184.216.34';

interface RecordedCall {
  url: string;
  addresses: readonly string[];
  options: PinnedRequestOptions;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function html(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
}

function mockDeps(
  handler: (call: RecordedCall) => Promise<Response>,
  lookup: NonNullable<WordpressDeps['lookup']> = async () => [{ address: PUBLIC_IP }],
): { deps: WordpressDeps; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const deps: WordpressDeps = {
    lookup,
    request: async (url, addresses, options) => {
      const call: RecordedCall = { url, addresses, options };
      calls.push(call);
      return handler(call);
    },
  };
  return { deps, calls };
}

function authHeaderFor(username: string, password: string): string {
  const raw = `${username}:${password}`;
  return `Basic ${Buffer.from(raw).toString('base64')}`;
}

describe('normalizeWordpressSiteUrl', () => {
  it('adds https:// to a bare host and drops the trailing slash', () => {
    expect(normalizeWordpressSiteUrl('example.com')).toBe('https://example.com');
    expect(normalizeWordpressSiteUrl('  Example.COM/  ')).toBe('https://example.com');
  });

  it('keeps a subdirectory path without trailing slashes', () => {
    expect(normalizeWordpressSiteUrl('https://example.com/blog/')).toBe('https://example.com/blog');
    expect(normalizeWordpressSiteUrl('https://example.com/blog/news///')).toBe('https://example.com/blog/news');
    expect(normalizeWordpressSiteUrl('https://example.com:443/blog')).toBe('https://example.com/blog');
  });

  it('rejects http, credentials, query strings, fragments, ports and malformed URLs', async () => {
    await expect(Promise.resolve().then(() => normalizeWordpressSiteUrl('http://example.com'))).rejects.toMatchObject({
      name: 'WordpressError',
      code: 'insecure_url',
    });
    for (const raw of [
      'https://user:pass@example.com',
      'https://example.com?foo=bar',
      'https://example.com#section',
      'ftp://example.com',
      'not a url with spaces',
      '',
      '   ',
    ]) {
      await expect(Promise.resolve().then(() => normalizeWordpressSiteUrl(raw))).rejects.toMatchObject({
        name: 'WordpressError',
        code: 'invalid_url',
      });
    }
    await expect(Promise.resolve().then(() => normalizeWordpressSiteUrl('https://example.com:8443'))).rejects.toMatchObject({
      code: 'port_blocked',
    });
  });

  it('refuses a site URL longer than 2048 characters (#1419)', async () => {
    const atLimit = `https://example.com/${'a'.repeat(2048 - 'https://example.com/'.length)}`;
    expect(atLimit).toHaveLength(2048);
    expect(normalizeWordpressSiteUrl(atLimit)).toBe(atLimit);
    await expect(Promise.resolve().then(() => normalizeWordpressSiteUrl(`${atLimit}a`))).rejects.toMatchObject({
      name: 'WordpressError',
      code: 'invalid_url',
    });
  });

  it('builds a provider account id from the normalized base and user id', () => {
    expect(wordpressProviderAccountId('Example.com/blog/', 42)).toBe('https://example.com/blog:42');
    expect(() => wordpressProviderAccountId('https://example.com', '  ')).toThrow(WordpressError);
  });
});

describe('WordPress auth and Link headers', () => {
  it('removes spaces from the application password in the Basic header', () => {
    expect(wordpressAuthHeader(' alice ', 'abcd efgh ijkl')).toBe(authHeaderFor('alice', 'abcdefghijkl'));
  });

  it('parses comma separated Link entries and quoted or unquoted rels', () => {
    expect(
      parseLinkHeader(
        '<https://example.com/wp-json/>; rel="https://api.w.org/", <https://example.com/?p=1>; rel="alternate"; title="x"',
      ),
    ).toEqual([
      { url: 'https://example.com/wp-json/', rel: 'https://api.w.org/' },
      { url: 'https://example.com/?p=1', rel: 'alternate' },
    ]);
    expect(parseLinkHeader('<https://example.com/wp-json/>; rel=https://api.w.org/')).toEqual([
      { url: 'https://example.com/wp-json/', rel: 'https://api.w.org/' },
    ]);
    expect(parseLinkHeader('garbage')).toEqual([]);
  });
});

describe('discoverWordpressRestRoot', () => {
  it('uses the same-origin WordPress Link header and never sends authorization to discovery', async () => {
    const { deps, calls } = mockDeps(async () =>
      html('<html></html>', 200, { link: '<https://example.com/blog/wp-json/>; rel="https://api.w.org/"' }),
    );
    const root = await discoverWordpressRestRoot('https://example.com/blog', deps);
    expect(root).toEqual({
      siteBase: 'https://example.com/blog',
      restUrl: 'https://example.com/blog/wp-json/',
      queryMode: false,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://example.com/blog/');
    expect(calls[0].addresses).toEqual([PUBLIC_IP]);
    expect(calls[0].options.headers?.authorization).toBeUndefined();
  });

  it('resolves a relative Link against the final response URL', async () => {
    const { deps } = mockDeps(async () =>
      html('<html></html>', 200, { link: '<wp-json/>; rel="https://api.w.org/"' }),
    );
    const root = await discoverWordpressRestRoot('https://example.com/blog', deps);
    expect(root.restUrl).toBe('https://example.com/blog/wp-json/');
    expect(root.queryMode).toBe(false);
  });

  it('falls back to ?rest_route=/ when the Link header is missing or advertises another link', async () => {
    const cases: Array<Record<string, string>> = [{}, { link: '<https://example.com/feed/>; rel="alternate"' }];
    for (const headers of cases) {
      const { deps } = mockDeps(async () => html('<html></html>', 200, headers));
      const root = await discoverWordpressRestRoot('https://example.com/blog', deps);
      expect(root).toEqual({
        siteBase: 'https://example.com/blog',
        restUrl: 'https://example.com/blog/',
        queryMode: true,
      });
      const endpoint = new URL(wordpressRestEndpoint(root, 'wp/v2/posts', { context: 'edit' }));
      expect(endpoint.origin + endpoint.pathname).toBe('https://example.com/blog/');
      expect(endpoint.searchParams.get('rest_route')).toBe('/wp/v2/posts');
      expect(endpoint.searchParams.get('context')).toBe('edit');
    }
  });

  it('builds pretty endpoints from the discovered root', () => {
    const root: WordpressRestRoot = {
      siteBase: 'https://example.com/blog',
      restUrl: 'https://example.com/blog/wp-json/',
      queryMode: false,
    };
    expect(wordpressRestEndpoint(root, 'wp/v2/media', { context: 'edit' })).toBe(
      'https://example.com/blog/wp-json/wp/v2/media?context=edit',
    );
  });

  it('rejects cross-origin, HTTP, credentialed, out-of-path and malformed REST links', async () => {
    const cases: Array<[string, string]> = [
      ['<https://evil.example/wp-json/>; rel="https://api.w.org/"', 'cross_origin_redirect'],
      ['<http://example.com/wp-json/>; rel="https://api.w.org/"', 'insecure_url'],
      ['<https://user:pass@example.com/wp-json/>; rel="https://api.w.org/"', 'invalid_rest_link'],
      ['<https://example.com/other/wp-json/>; rel="https://api.w.org/"', 'invalid_rest_link'],
      ['<http://[bad>; rel="https://api.w.org/"', 'invalid_rest_link'],
    ];
    for (const [link, code] of cases) {
      const { deps } = mockDeps(async () => html('<html></html>', 200, { link }));
      await expect(discoverWordpressRestRoot('https://example.com/blog', deps)).rejects.toMatchObject({
        name: 'WordpressError',
        code,
      });
    }
  });

  it('refuses an http:// site before making a request', async () => {
    const { deps, calls } = mockDeps(async () => html('<html></html>'));
    await expect(discoverWordpressRestRoot('http://example.com', deps)).rejects.toMatchObject({ code: 'insecure_url' });
    expect(calls).toHaveLength(0);
  });
});

describe('SSRF-safe requests and redirects', () => {
  const root: WordpressRestRoot = {
    siteBase: 'https://example.com',
    restUrl: 'https://example.com/wp-json/',
    queryMode: false,
  };
  const credentials = { username: 'alice', password: 'app password' };

  it('blocks private, link-local and unresolved hosts before contacting them', async () => {
    for (const address of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '::1', 'fc00::1']) {
      const { deps, calls } = mockDeps(async () => json({}), async () => [{ address }]);
      await expect(checkWordpressCredential(root, credentials, deps)).rejects.toMatchObject({
        code: 'unsafe_host',
      });
      expect(calls).toHaveLength(0);
    }
    const { deps, calls } = mockDeps(async () => json({}), async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    });
    await expect(checkWordpressCredential(root, credentials, deps)).rejects.toMatchObject({
      code: 'network_error',
    });
    expect(calls).toHaveLength(0);
  });

  it('refuses non-standard ports and URLs with embedded credentials', async () => {
    const { deps, calls } = mockDeps(async () => json({}));
    await expect(
      fetchWordpressSiteInfo({ siteBase: 'https://example.com:8443', restUrl: 'https://example.com:8443/wp-json/', queryMode: false }, undefined, deps),
    ).rejects.toMatchObject({ code: 'port_blocked' });
    await expect(
      fetchWordpressSiteInfo({ siteBase: 'https://example.com', restUrl: 'https://u:p@example.com/wp-json/', queryMode: false }, undefined, deps),
    ).rejects.toMatchObject({ code: 'invalid_url' });
    expect(calls).toHaveLength(0);
  });

  it('follows same-origin redirects and keeps the Basic credential', async () => {
    const { deps, calls } = mockDeps(async (call) => {
      if (call.url === 'https://example.com/wp-json/wp/v2/users/me?context=edit') {
        return new Response(null, {
          status: 302,
          headers: { location: '/wp-json/wp/v2/users/me?context=edit&redirected=1' },
        });
      }
      return json({ id: 7, slug: 'alice', name: 'Alice' });
    });
    const user = await checkWordpressCredential(root, credentials, deps);
    expect(user.id).toBe('7');
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe('https://example.com/wp-json/wp/v2/users/me?context=edit&redirected=1');
    expect(calls[0].options.headers?.authorization).toBe(authHeaderFor('alice', 'apppassword'));
    expect(calls[1].options.headers?.authorization).toBe(authHeaderFor('alice', 'apppassword'));
  });

  it('never forwards credentials across origins or to HTTP and rejects those redirects', async () => {
    for (const location of ['https://evil.example/wp-json/', 'http://example.com/wp-json/']) {
      const { deps, calls } = mockDeps(async () => new Response(null, { status: 302, headers: { location } }));
      await expect(checkWordpressCredential(root, credentials, deps)).rejects.toMatchObject({
        code: 'cross_origin_redirect',
      });
      expect(calls).toHaveLength(1);
    }
  });

  it('rejects method-changing redirects on POST, and follows 307/308 with the body and auth', async () => {
    const media = {
      restRoot: root,
      username: 'alice',
      applicationPassword: 'app password',
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/jpeg',
      kind: 'image' as const,
    };
    const { deps: rejectedDeps, calls: rejectedCalls } = mockDeps(
      async () => new Response(null, { status: 301, headers: { location: '/wp-json/wp/v2/posts' } }),
    );
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps: rejectedDeps })).rejects.toMatchObject({
      code: 'redirect_not_followed',
    });
    expect(rejectedCalls).toHaveLength(1);

    const { deps, calls } = mockDeps(async (call) => {
      if (call.url === 'https://example.com/wp-json/wp/v2/media') {
        return new Response(null, { status: 307, headers: { location: '/wp-json/wp/v2/media?redirected=1' } });
      }
      return json({ id: 10, source_url: 'https://example.com/wp-content/uploads/a.jpg' });
    });
    const uploaded = await uploadWordpressMedia({ ...media, deps });
    expect(uploaded.id).toBe('10');
    expect(calls).toHaveLength(2);
    expect(calls[1].options.method).toBe('POST');
    expect(calls[1].options.headers?.authorization).toBe(authHeaderFor('alice', 'apppassword'));
    expect(Buffer.from(calls[1].options.body as Uint8Array).equals(Buffer.from(calls[0].options.body as Uint8Array))).toBe(true);
  });

  it('cancels redirect response bodies instead of leaking the pinned connection', async () => {
    const cancelled: string[] = [];
    const redirectWithBody = (location: string): Response => {
      const body = new ReadableStream<Uint8Array>({
        cancel: () => {
          cancelled.push(location);
        },
      });
      return new Response(body, { status: 302, headers: { location } });
    };
    const { deps } = mockDeps(async (call) => {
      if (call.url === 'https://example.com/wp-json/wp/v2/users/me?context=edit') {
        return redirectWithBody('/wp-json/wp/v2/users/me?context=edit&redirected=1');
      }
      return json({ id: 7, slug: 'alice', name: 'Alice' });
    });
    await expect(checkWordpressCredential(root, credentials, deps)).resolves.toMatchObject({ id: '7' });
    expect(cancelled).toEqual(['/wp-json/wp/v2/users/me?context=edit&redirected=1']);

    const { deps: rejectedDeps } = mockDeps(async () => redirectWithBody('https://evil.example/wp-json/'));
    await expect(checkWordpressCredential(root, credentials, rejectedDeps)).rejects.toMatchObject({
      code: 'cross_origin_redirect',
    });
    expect(cancelled).toEqual([
      '/wp-json/wp/v2/users/me?context=edit&redirected=1',
      'https://evil.example/wp-json/',
    ]);
  });

  it('stops after the redirect cap and rejects empty redirects', async () => {
    const { deps, calls } = mockDeps(async () => new Response(null, { status: 302, headers: { location: '/loop' } }));
    await expect(checkWordpressCredential(root, credentials, deps)).rejects.toMatchObject({
      code: 'redirect_not_followed',
    });
    expect(calls).toHaveLength(6);

    const { deps: emptyDeps, calls: emptyCalls } = mockDeps(async () => new Response(null, { status: 302 }));
    await expect(checkWordpressCredential(root, credentials, emptyDeps)).rejects.toMatchObject({
      code: 'redirect_not_followed',
    });
    expect(emptyCalls).toHaveLength(1);
  });
});

function rootArgs(root: WordpressRestRoot) {
  return { restRoot: root, username: 'alice', applicationPassword: 'app password' };
}

describe('credential and site checks', () => {
  const root: WordpressRestRoot = {
    siteBase: 'https://example.com/blog',
    restUrl: 'https://example.com/blog/wp-json/',
    queryMode: false,
  };

  it('calls users/me with context=edit and maps the profile', async () => {
    const { deps, calls } = mockDeps(async () =>
      json({
        id: 12,
        slug: 'alice-slug',
        name: 'Alice A',
        avatar_urls: { '24': 'https://example.com/a-24.png', '96': 'https://example.com/a-96.png' },
      }),
    );
    const user = await checkWordpressCredential(root, { username: ' alice ', password: 'abcd efgh' }, deps);
    expect(user).toEqual({
      id: '12',
      username: 'alice',
      name: 'Alice A',
      avatar: 'https://example.com/a-96.png',
    });
    expect(calls[0].url).toBe('https://example.com/blog/wp-json/wp/v2/users/me?context=edit');
    expect(calls[0].options.headers?.authorization).toBe(authHeaderFor('alice', 'abcdefgh'));
  });

  it('uses rest_route for query-mode sites', async () => {
    const queryRoot: WordpressRestRoot = {
      siteBase: 'https://example.com/blog',
      restUrl: 'https://example.com/blog/',
      queryMode: true,
    };
    const { deps, calls } = mockDeps(async () => json({ id: 1, slug: 'a', name: 'A' }));
    await checkWordpressCredential(queryRoot, { username: 'a', password: 'b' }, deps);
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe('/blog/');
    expect(url.searchParams.get('rest_route')).toBe('/wp/v2/users/me');
    expect(url.searchParams.get('context')).toBe('edit');
  });

  it('rejects blank username or password and an invalid user profile', async () => {
    const { deps, calls } = mockDeps(async () => json({ id: 'not-a-number' }));
    await expect(checkWordpressCredential(root, { username: ' ', password: 'x' }, deps)).rejects.toMatchObject({
      code: 'invalid_url',
    });
    await expect(checkWordpressCredential(root, { username: 'a', password: '   ' }, deps)).rejects.toMatchObject({
      code: 'invalid_url',
    });
    await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, deps)).rejects.toMatchObject({
      code: 'invalid_response',
    });
    expect(calls).toHaveLength(1);
  });

  it('maps 401/403/404/405 and HTML responses to actionable credential errors', async () => {
    const cases: Array<[() => Response, string, number]> = [
      [
        () => json({ code: 'rest_cannot_use', message: 'Invalid password' }, 401),
        'invalid_credential',
        401,
      ],
      [
        () => json({ code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.' }, 403),
        'permission_denied',
        403,
      ],
      [() => json({ code: 'rest_no_route', message: 'No route was found.' }, 404), 'rest_disabled', 404],
      [() => json({ code: 'rest_no_route' }, 405), 'rest_disabled', 405],
    ];
    for (const [make, code, statusCode] of cases) {
      const { deps } = mockDeps(async () => make());
      await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, deps)).rejects.toMatchObject({
        code,
        statusCode,
      });
    }

    const { deps: htmlDeps } = mockDeps(async () =>
      html('<!doctype html><html><body><h1>Login required</h1></body></html>', 404),
    );
    await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, htmlDeps)).rejects.toMatchObject({
      code: 'rest_disabled',
      detail: undefined,
    });

    const { deps: html200Deps } = mockDeps(async () => html('<html><body>WAF blocked</body></html>', 200));
    await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, html200Deps)).rejects.toMatchObject({
      code: 'rest_disabled',
    });

    const { deps: invalidJsonDeps } = mockDeps(async () => new Response('not json', { status: 200 }));
    await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, invalidJsonDeps)).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('fails when the user capabilities disable publishing or uploads', async () => {
    for (const capabilities of [{ publish_posts: false, upload_files: true }, { publish_posts: true, upload_files: false }]) {
      const { deps } = mockDeps(async () => json({ id: 1, slug: 'a', name: 'A', capabilities }));
      await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, deps)).rejects.toMatchObject({
        code: 'permission_denied',
        statusCode: 403,
      });
    }
  });

  it('keeps credential errors typed when the site cannot be reached or times out', async () => {
    const { deps } = mockDeps(async () => {
      throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    });
    await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, deps)).rejects.toMatchObject({
      code: 'network_error',
      ambiguous: false,
    });
    const { deps: timeoutDeps } = mockDeps(async () => {
      const error = new Error('The operation timed out');
      error.name = 'TimeoutError';
      throw error;
    });
    await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, timeoutDeps)).rejects.toMatchObject({
      code: 'timeout',
      ambiguous: false,
    });
  });

  it('reads the site name and home from the REST index', async () => {
    const { deps, calls } = mockDeps(async () => json({ name: ' My Site ', home: 'https://example.com/', url: 'https://example.com' }));
    const info = await fetchWordpressSiteInfo(root, { username: 'a', password: 'b' }, deps);
    expect(info).toEqual({
      siteBase: 'https://example.com/blog',
      siteUrl: 'https://example.com/blog',
      home: 'https://example.com',
      siteName: 'My Site',
    });
    expect(calls[0].url).toBe('https://example.com/blog/wp-json/');
  });

  it('drops a non-HTTPS home URL from the REST index', async () => {
    const { deps } = mockDeps(async () => json({ name: 'Blog', home: 'http://example.com/', url: 'http://example.com' }));
    const info = await fetchWordpressSiteInfo(root, { username: 'a', password: 'b' }, deps);
    expect(info.home).toBe('https://example.com/blog');
  });

  it('truncates an over-long site name and falls back from an over-long home URL (#1419)', async () => {
    const longHome = `https://example.com/${'a'.repeat(2100)}`;
    const { deps } = mockDeps(async () => json({ name: ` ${'s'.repeat(500)} `, home: longHome }));
    const info = await fetchWordpressSiteInfo(root, { username: 'a', password: 'b' }, deps);
    expect(info.siteName).toBe('s'.repeat(200));
    expect(info.home).toBe('https://example.com/blog');
  });

  it('truncates over-long user name and slug and refuses an over-long user id (#1419)', async () => {
    const { deps } = mockDeps(async () =>
      json({ id: 7, slug: 'l'.repeat(500), name: 'n'.repeat(500) }),
    );
    const user = await checkWordpressCredential(root, { username: 'a', password: 'b' }, deps);
    expect(user.name).toBe('n'.repeat(200));

    const slugOnly = mockDeps(async () => json({ id: 7, slug: 'l'.repeat(500), name: '' }));
    const slugUser = await checkWordpressCredential(root, { username: 'a', password: 'b' }, slugOnly.deps);
    expect(slugUser.name).toBe('l'.repeat(200));

    const { deps: longIdDeps } = mockDeps(async () => json({ id: '1'.repeat(21), slug: 'a', name: 'A' }));
    await expect(checkWordpressCredential(root, { username: 'a', password: 'b' }, longIdDeps)).rejects.toMatchObject({
      code: 'invalid_response',
    });

    const { deps: atLimitDeps } = mockDeps(async () => json({ id: '1'.repeat(20), slug: 'a', name: 'A' }));
    const atLimitUser = await checkWordpressCredential(root, { username: 'a', password: 'b' }, atLimitDeps);
    expect(atLimitUser.id).toBe('1'.repeat(20));
  });

  it('keeps only https avatars of at most 2048 characters, falling through sizes (#1419)', async () => {
    const { deps } = mockDeps(async () =>
      json({
        id: 7,
        slug: 'a',
        name: 'A',
        avatar_urls: { '96': 'http://example.com/a-96.png', '24': 'https://example.com/a-24.png' },
      }),
    );
    const user = await checkWordpressCredential(root, { username: 'a', password: 'b' }, deps);
    expect(user.avatar).toBe('https://example.com/a-24.png');

    const longAvatar = `https://example.com/${'a'.repeat(2100)}`;
    const { deps: longDeps } = mockDeps(async () =>
      json({ id: 7, slug: 'a', name: 'A', avatar_urls: { '96': longAvatar } }),
    );
    const longUser = await checkWordpressCredential(root, { username: 'a', password: 'b' }, longDeps);
    expect(longUser.avatar).toBeUndefined();
  });

  it('tests a complete connection end to end using discovery, site info and users/me', async () => {
    const { deps, calls } = mockDeps(async (call) => {
      if (call.url === 'https://example.com/blog/') {
        return html('<html></html>', 200, {
          link: '<https://example.com/blog/wp-json/>; rel="https://api.w.org/"',
        });
      }
      if (call.url === 'https://example.com/blog/wp-json/') {
        return json({ name: 'Blog', home: 'https://example.com' });
      }
      if (call.url === 'https://example.com/blog/wp-json/wp/v2/users/me?context=edit') {
        return json({ id: 7, slug: 'alice', name: 'Alice', avatar_urls: { '96': 'https://example.com/a.png' } });
      }
      return json({}, 404);
    });
    const info = await testWordpressConnection(
      { siteUrl: 'Example.com/blog/', username: ' alice ', applicationPassword: 'abcd efgh ijkl' },
      deps,
    );
    expect(info).toEqual({
      restRoot: {
        siteBase: 'https://example.com/blog',
        restUrl: 'https://example.com/blog/wp-json/',
        queryMode: false,
      },
      siteUrl: 'https://example.com/blog',
      home: 'https://example.com',
      siteName: 'Blog',
      providerAccountId: 'https://example.com/blog:7',
      userId: '7',
      username: 'alice',
      name: 'Alice',
      avatar: 'https://example.com/a.png',
    });
    expect(calls).toHaveLength(3);
    expect(calls[0].options.headers?.authorization).toBeUndefined();
    expect(calls[1].options.headers?.authorization).toBe(authHeaderFor('alice', 'abcdefghijkl'));
    expect(calls[2].options.headers?.authorization).toBe(authHeaderFor('alice', 'abcdefghijkl'));
  });

  it('surfaces 401/403/404 from the site or users endpoint during connect', async () => {
    for (const [status, code] of [[401, 'invalid_credential'], [403, 'permission_denied'], [404, 'rest_disabled']] as const) {
      const { deps } = mockDeps(async (call) => {
        if (call.url === 'https://example.com/') {
          return html('<html></html>');
        }
        if (call.url.endsWith('/wp-json/')) return json({ name: 'Blog', home: 'https://example.com' });
        return json({ code: 'error', message: 'nope' }, status);
      });
      await expect(
        testWordpressConnection({ siteUrl: 'https://example.com', username: 'a', applicationPassword: 'b' }, deps),
      ).rejects.toMatchObject({ code });
    }
  });
});

describe('post HTML helpers escape every user value', () => {
  it('turns description blocks into escaped paragraphs with line breaks', () => {
    const result = wordpressParagraphsToHtml('Hello <script>alert(1)</script> & "friends"\nnext line\n\nSecond & <b>block</b>');
    expect(result).toBe(
      '<p>Hello &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;friends&quot;<br />next line</p>\n' +
        '<p>Second &amp; &lt;b&gt;block&lt;/b&gt;</p>',
    );
    expect(wordpressParagraphsToHtml('   ')).toBe('');
  });

  it('escapes image and video embed attributes', () => {
    expect(wordpressImageHtml('https://example.com/a.jpg?x=1&y=2', 'A "quoted" <alt>')).toBe(
      '<figure class="wp-block-image"><img src="https://example.com/a.jpg?x=1&amp;y=2" alt="A &quot;quoted&quot; &lt;alt&gt;" /></figure>',
    );
    expect(wordpressImageHtml('https://example.com/a.jpg')).toBe(
      '<figure class="wp-block-image"><img src="https://example.com/a.jpg" /></figure>',
    );
    expect(wordpressVideoEmbedHtml('https://example.com/v.mp4?a=1&b="2"')).toBe(
      '<figure class="wp-block-video"><video controls src="https://example.com/v.mp4?a=1&amp;b=&quot;2&quot;"></video></figure>',
    );
  });

  it('composes the post content with the upload URL and module kind', () => {
    expect(
      wordpressPostContentHtml({
        description: 'A <post>',
        mediaKind: 'image',
        mediaUrl: 'https://example.com/i.jpg?a=1&b=2',
        imageAlt: 'Cover',
      }),
    ).toBe(
      '<p>A &lt;post&gt;</p>\n<figure class="wp-block-image"><img src="https://example.com/i.jpg?a=1&amp;b=2" alt="Cover" /></figure>',
    );
    expect(
      wordpressPostContentHtml({
        description: 'Video post',
        mediaKind: 'video',
        mediaUrl: 'https://example.com/v.mp4',
      }),
    ).toBe(
      '<p>Video post</p>\n<figure class="wp-block-video"><video controls src="https://example.com/v.mp4"></video></figure>',
    );
    expect(wordpressPostContentHtml({ description: 'Only text', mediaKind: 'image' })).toBe('<p>Only text</p>');
  });
});

describe('uploadWordpressMedia', () => {
  const root: WordpressRestRoot = {
    siteBase: 'https://example.com',
    restUrl: 'https://example.com/wp-json/',
    queryMode: false,
  };

  it('posts multipart content with attachment disposition and returns media id/source_url', async () => {
    const { deps, calls } = mockDeps(async () =>
      json({ id: 99, source_url: 'https://example.com/wp-content/uploads/photo.jpg' }),
    );
    const uploaded = await uploadWordpressMedia({
      restRoot: root,
      username: 'alice',
      applicationPassword: 'app password',
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2]),
      contentType: 'image/jpeg',
      kind: 'image',
      filename: 'my photo.jpg',
      altText: 'A cover',
      deps,
    });
    expect(uploaded).toEqual({
      id: '99',
      sourceUrl: 'https://example.com/wp-content/uploads/photo.jpg',
      mediaType: 'image',
    });
    expect(calls[0].url).toBe('https://example.com/wp-json/wp/v2/media');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers?.authorization).toBe(authHeaderFor('alice', 'apppassword'));
    const contentType = calls[0].options.headers?.['content-type'] ?? '';
    expect(contentType).toMatch(/^multipart\/form-data; boundary=----PostEngineerWordpress/);
    const boundary = contentType.slice('multipart/form-data; boundary='.length);
    expect(calls[0].options.headers?.['content-disposition']).toBe('attachment; filename="my photo.jpg"');
    expect(calls[0].options.headers?.['x-wp-alt-text']).toBeUndefined();
    const body = Buffer.from(calls[0].options.body as Uint8Array).toString('utf8');
    expect(body).toContain(`--${boundary}\r\n`);
    expect(body).toContain('Content-Disposition: form-data; name="alt_text"\r\n\r\nA cover\r\n');
    expect(body).toContain('Content-Disposition: form-data; name="file"; filename="my photo.jpg"');
    expect(body).toContain('Content-Type: image/jpeg');
    expect(body).toContain('\r\n--' + boundary + '--\r\n');
  });

  it('does not send alt_text for videos even when altText is provided', async () => {
    const { deps, calls } = mockDeps(async () => json({ id: 1, source_url: 'https://example.com/a.mp4' }));
    await uploadWordpressMedia({
      restRoot: root,
      username: 'a',
      applicationPassword: 'b',
      bytes: new Uint8Array([1]),
      contentType: 'video/mp4',
      kind: 'video',
      altText: 'Video cover',
      deps,
    });
    const body = Buffer.from(calls[0].options.body as Uint8Array).toString('utf8');
    expect(body).not.toContain('name="alt_text"');
    expect(body).not.toContain('Video cover');
    expect(calls[0].options.headers?.['x-wp-alt-text']).toBeUndefined();
  });

  it('derives a safe filename when none is sent', async () => {
    const { deps, calls } = mockDeps(async () => json({ id: 1, source_url: 'https://example.com/a.png' }));
    await uploadWordpressMedia({
      restRoot: root,
      username: 'a',
      applicationPassword: 'b',
      bytes: new Uint8Array([1]),
      contentType: 'image/png',
      kind: 'image',
      filename: 'C:\\tmp\\evil"\r\n.png',
      deps,
    });
    expect(calls[0].options.headers?.['content-disposition']).toBe('attachment; filename="evil.png"');

    const { deps: deps2, calls: calls2 } = mockDeps(async () => json({ id: 1, source_url: 'https://example.com/a.mp4' }));
    await uploadWordpressMedia({
      restRoot: root,
      username: 'a',
      applicationPassword: 'b',
      bytes: new Uint8Array([1]),
      contentType: 'video/mp4',
      kind: 'video',
      deps: deps2,
    });
    expect(calls2[0].options.headers?.['content-disposition']).toBe('attachment; filename="media.mp4"');
    expect(calls2[0].options.timeoutMs).toBe(5 * 60_000);
  });

  it('rejects a response without id or source_url', async () => {
    for (const body of [{ id: 1 }, { source_url: 'https://example.com/a.jpg' }]) {
      const { deps } = mockDeps(async () => json(body));
      await expect(
        uploadWordpressMedia({
          restRoot: root,
          username: 'a',
          applicationPassword: 'b',
          bytes: new Uint8Array([1]),
          contentType: 'image/jpeg',
          kind: 'image',
          deps,
        }),
      ).rejects.toMatchObject({ code: 'invalid_response', statusCode: 200 });
    }
  });

  it('maps media upload failures to actionable sizes, types, credentials and rate limits', async () => {
    const base = {
      restRoot: root,
      username: 'a',
      applicationPassword: 'b',
      bytes: new Uint8Array([1]),
      contentType: 'image/jpeg',
      kind: 'image' as const,
    };
    const { deps: tooLarge } = mockDeps(async () => json({ code: 'rest_upload_too_large', message: 'File is too large' }, 413));
    await expect(uploadWordpressMedia({ ...base, deps: tooLarge })).rejects.toMatchObject({
      code: 'media_rejected',
      statusCode: 413,
    });

    const { deps: phpLimit } = mockDeps(async () =>
      html(
        '<!doctype html><html><body><p>POST Content-Length exceeds the limit of 8388608 bytes. The uploaded file exceeds the upload_max_filesize directive.</p></body></html>',
        500,
      ),
    );
    await expect(uploadWordpressMedia({ ...base, deps: phpLimit })).rejects.toMatchObject({
      code: 'media_rejected',
      statusCode: 500,
      detail: undefined,
    });

    const { deps: serverError } = mockDeps(async () =>
      json({ code: 'rest_upload_failed', message: 'Internal server error' }, 500),
    );
    await expect(uploadWordpressMedia({ ...base, deps: serverError })).rejects.toMatchObject({
      code: 'server_error',
      statusCode: 500,
      providerCode: 'rest_upload_failed',
      detail: 'Internal server error',
      ambiguous: true,
    });

    const { deps: rateLimited } = mockDeps(async () =>
      json({ code: 'rest_rate_limited', message: 'Too many requests' }, 429, { 'retry-after': '120' }),
    );
    await expect(uploadWordpressMedia({ ...base, deps: rateLimited })).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 120,
    });

    const { deps: badRequest } = mockDeps(async () => json({ code: 'rest_invalid_file', message: 'Unsupported type' }, 400));
    await expect(uploadWordpressMedia({ ...base, deps: badRequest })).rejects.toMatchObject({
      code: 'media_rejected',
      detail: 'Unsupported type',
    });

    const { deps: unauthorized } = mockDeps(async () => json({ code: 'rest_not_logged_in', message: 'Not logged in' }, 401));
    await expect(uploadWordpressMedia({ ...base, deps: unauthorized })).rejects.toMatchObject({
      code: 'invalid_credential',
    });

    const { deps: forbidden } = mockDeps(async () => json({ code: 'rest_forbidden', message: 'No upload' }, 403));
    await expect(uploadWordpressMedia({ ...base, deps: forbidden })).rejects.toMatchObject({
      code: 'permission_denied',
      ambiguous: false,
    });
  });

  it('marks media upload timeouts and network errors as ambiguous so a retry cannot duplicate the attachment', async () => {
    const base = {
      restRoot: root,
      username: 'a',
      applicationPassword: 'b',
      bytes: new Uint8Array([1]),
      contentType: 'video/mp4',
      kind: 'video' as const,
    };
    const { deps: timeoutDeps } = mockDeps(async () => {
      throw new Error('timeout');
    });
    await expect(uploadWordpressMedia({ ...base, deps: timeoutDeps })).rejects.toMatchObject({
      code: 'timeout',
      ambiguous: true,
    });

    const { deps: networkDeps } = mockDeps(async () => {
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    });
    await expect(uploadWordpressMedia({ ...base, deps: networkDeps })).rejects.toMatchObject({
      code: 'network_error',
      ambiguous: true,
    });

    const { deps: malformedDeps } = mockDeps(async () => new Response('not json', { status: 200 }));
    await expect(uploadWordpressMedia({ ...base, deps: malformedDeps })).rejects.toMatchObject({
      code: 'invalid_response',
      ambiguous: true,
    });
  });
});

describe('createWordpressPost', () => {
  const root: WordpressRestRoot = {
    siteBase: 'https://example.com',
    restUrl: 'https://example.com/wp-json/',
    queryMode: false,
  };

  it('posts title, escaped content and status publish with featured_media only for images', async () => {
    const { deps, calls } = mockDeps(async () => json({ id: 55, link: 'https://example.com/hello-world/' }));
    const created = await createWordpressPost({
      ...rootArgs(root),
      title: '  Hello World  ',
      content: '<p>Body</p>',
      featuredMediaId: '99',
      deps,
    });
    expect(created).toEqual({ id: '55', link: 'https://example.com/hello-world/' });
    expect(calls[0].url).toBe('https://example.com/wp-json/wp/v2/posts');
    expect(calls[0].options.method).toBe('POST');
    expect(calls[0].options.headers?.['authorization']).toBe(authHeaderFor('alice', 'apppassword'));
    const payload = JSON.parse(String(calls[0].options.body)) as Record<string, unknown>;
    expect(payload).toEqual({
      title: 'Hello World',
      content: '<p>Body</p>',
      status: 'publish',
      featured_media: 99,
    });
    expect(payload).not.toHaveProperty('categories');
    expect(payload).not.toHaveProperty('tags');
    expect(payload).not.toHaveProperty('date');
    expect(payload).not.toHaveProperty('excerpt');
  });

  it('omits featured_media for videos and never truncates the title', async () => {
    const { deps, calls } = mockDeps(async () => json({ id: 56, link: 'https://example.com/video/' }));
    const longTitle = 'T'.repeat(400);
    await createWordpressPost({
      ...rootArgs(root),
      title: longTitle,
      content: '<p>Body</p>',
      deps,
    });
    const payload = JSON.parse(String(calls[0].options.body)) as Record<string, unknown>;
    expect(payload).toEqual({ title: longTitle, content: '<p>Body</p>', status: 'publish' });
    expect(calls[0].options.body).toContain(longTitle);
  });

  it('requires a non-empty title before calling WordPress', async () => {
    const { deps, calls } = mockDeps(async () => json({ id: 1, link: 'https://example.com' }));
    await expect(createWordpressPost({ ...rootArgs(root), title: '   ', content: '<p>x</p>', deps })).rejects.toMatchObject({
      code: 'content_rejected',
    });
    expect(calls).toHaveLength(0);
  });

  it('rejects a successful response missing id or link as ambiguous', async () => {
    for (const body of [{ id: 1 }, { link: 'https://example.com/x/' }]) {
      const { deps } = mockDeps(async () => json(body));
      await expect(
        createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps }),
      ).rejects.toMatchObject({ code: 'invalid_response', ambiguous: true });
    }
  });

  it('maps post create failures and marks ambiguous POST timeouts/network errors', async () => {
    const base = { ...rootArgs(root), title: 'T', content: 'C' };
    const { deps: forbidden } = mockDeps(async () => json({ code: 'rest_cannot_create', message: 'Sorry, you are not allowed to create posts as this user.' }, 403));
    await expect(createWordpressPost({ ...base, deps: forbidden })).rejects.toMatchObject({
      code: 'permission_denied',
      statusCode: 403,
      providerCode: 'rest_cannot_create',
      detail: 'Sorry, you are not allowed to create posts as this user.',
      ambiguous: false,
    });

    const { deps: rejected } = mockDeps(async () => json({ code: 'rest_invalid_param', message: 'Invalid parameter(s): content' }, 422));
    await expect(createWordpressPost({ ...base, deps: rejected })).rejects.toMatchObject({
      code: 'content_rejected',
      statusCode: 422,
      ambiguous: false,
    });

    const { deps: wrongDomain } = mockDeps(async () => html('<html><body>Cloudflare challenge</body></html>', 200));
    await expect(createWordpressPost({ ...base, deps: wrongDomain })).rejects.toMatchObject({
      code: 'rest_disabled',
      ambiguous: true,
    });

    const { deps: timeoutDeps } = mockDeps(async () => {
      throw new Error('timeout');
    });
    await expect(createWordpressPost({ ...base, deps: timeoutDeps })).rejects.toMatchObject({
      code: 'timeout',
      ambiguous: true,
    });

    const { deps: networkDeps } = mockDeps(async () => {
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    });
    await expect(createWordpressPost({ ...base, deps: networkDeps })).rejects.toMatchObject({
      code: 'network_error',
      ambiguous: true,
    });
  });

  it.each([
    [408, 'server_error'],
    [500, 'server_error'],
    [503, 'server_error'],
  ] as const)('marks a post request that returned HTTP %i as ambiguous', async (status, code) => {
    const { deps } = mockDeps(async () => json({ code: 'rest_error', message: 'failed' }, status));
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps })).rejects.toMatchObject({
      code,
      statusCode: status,
      ambiguous: true,
    });
  });

  it('marks malformed, non-object and HTML 2xx post responses as ambiguous', async () => {
    for (const make of [
      () => new Response('not json', { status: 200 }),
      () => json([1, 2, 3], 200),
      () => json(null, 200),
    ]) {
      const { deps } = mockDeps(async () => make());
      await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps })).rejects.toMatchObject({
        code: 'invalid_response',
        ambiguous: true,
      });
    }
    const { deps: htmlDeps } = mockDeps(async () => html('<html><body>challenge</body></html>', 200));
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps: htmlDeps })).rejects.toMatchObject({
      code: 'rest_disabled',
      ambiguous: true,
    });
  });

  it('marks a synthetic response-overflow 413 as ambiguous but keeps a real 413 non-ambiguous', async () => {
    const { deps: overflow } = mockDeps(async () =>
      new Response(null, { status: 413, headers: { [RESPONSE_OVERFLOW_HEADER]: '1' } }),
    );
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps: overflow })).rejects.toMatchObject({
      code: 'invalid_response',
      statusCode: 413,
      ambiguous: true,
    });

    const { deps: typedOverflow } = mockDeps(async () => {
      throw new PinnedResponseTooLargeError(1_000_000);
    });
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps: typedOverflow })).rejects.toMatchObject({
      code: 'invalid_response',
      ambiguous: true,
      message: 'WordPress returned a response that was too large to read. The post may still have been created; check WordPress before retrying.',
    });

    const { deps: real413 } = mockDeps(async () => json({ code: 'rest_too_large' }, 413));
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps: real413 })).rejects.toMatchObject({
      code: 'content_rejected',
      statusCode: 413,
      ambiguous: false,
      message: 'WordPress rejected the post because it is too large for this site. Shorten the content or increase the site upload limit.',
    });
  });

  it('classifies response body read failures and keeps post writes ambiguous', async () => {
    const timeoutError = new Error('The operation timed out');
    timeoutError.name = 'TimeoutError';
    const { deps: timeoutDeps } = mockDeps(async () => {
      const response = json({ id: 1, link: 'https://example.com/x/' });
      Object.defineProperty(response, 'arrayBuffer', { value: async () => Promise.reject(timeoutError) });
      return response;
    });
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps: timeoutDeps })).rejects.toMatchObject({
      code: 'timeout',
      ambiguous: true,
      message: 'The WordPress site did not return a complete response.',
    });

    const { deps: networkDeps } = mockDeps(async () => {
      const response = json({ id: 1, link: 'https://example.com/x/' });
      Object.defineProperty(response, 'arrayBuffer', {
        value: async () => Promise.reject(Object.assign(new Error('socket reset'), { code: 'ECONNRESET' })),
      });
      return response;
    });
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps: networkDeps })).rejects.toMatchObject({
      code: 'network_error',
      ambiguous: true,
      message: 'The WordPress site did not return a complete response.',
    });

    const { deps: siteDeps } = mockDeps(async () => {
      const response = json({ name: 'Blog', home: 'https://example.com' });
      Object.defineProperty(response, 'arrayBuffer', {
        value: async () => Promise.reject(new Error('connection reset')),
      });
      return response;
    });
    await expect(fetchWordpressSiteInfo(root, undefined, siteDeps)).rejects.toMatchObject({
      code: 'network_error',
      ambiguous: false,
      message: 'The WordPress site did not return a complete response.',
    });
  });

  it('keeps retry-after from HTTP-date values too', async () => {
    const future = new Date(Date.now() + 60_000).toUTCString();
    const { deps } = mockDeps(async () => json({ message: 'slow down' }, 429, { 'retry-after': future }));
    await expect(createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps })).rejects.toMatchObject({
      code: 'rate_limited',
    });
    try {
      await createWordpressPost({ ...rootArgs(root), title: 'T', content: 'C', deps });
    } catch (error) {
      expect(error).toBeInstanceOf(WordpressError);
      const seconds = (error as WordpressError).retryAfterSeconds ?? 0;
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(61);
    }
  });
});

describe('WordPress media capabilities and account limits', () => {
  it('parses camelCase and snake_case limits nested or at the top level', () => {
    expect(parseWordpressAccountLimits({ limits: { maxUploadBytes: 123, allowedMediaKinds: ['image'] } })).toEqual({
      maxUploadBytes: 123,
      allowedMediaKinds: ['image'],
    });
    expect(parseWordpressAccountLimits({ limits: { max_upload_bytes: 456, allowed_media_kinds: ['video', 'video'] } })).toEqual({
      maxUploadBytes: 456,
      allowedMediaKinds: ['video'],
    });
    expect(parseWordpressAccountLimits({ maxUploadBytes: 789, allowedMediaKinds: ['image', 'video'] })).toEqual({
      maxUploadBytes: 789,
      allowedMediaKinds: ['image', 'video'],
    });
    expect(parseWordpressAccountLimits({ max_upload_bytes: 10, allowed_media_kinds: ['video'] })).toEqual({
      maxUploadBytes: 10,
      allowedMediaKinds: ['video'],
    });
    expect(parseWordpressAccountLimits({ limits: { maxUploadBytes: -5, allowedMediaKinds: ['audio'] } })).toEqual({});
    expect(parseWordpressAccountLimits({ maxUploadBytes: '10', limits: { maxUploadBytes: 0 } })).toEqual({});
    expect(parseWordpressAccountLimits(null)).toEqual({});
    expect(parseWordpressAccountLimits('nope')).toEqual({});
  });

  it('enforces JPEG/PNG images up to 8 MB and MP4/MOV videos up to 200 MB', () => {
    expect(productMediaLimitBytes('image')).toBe(MAX_IMAGE_UPLOAD_BYTES);
    expect(productMediaLimitBytes('video')).toBe(MAX_VIDEO_UPLOAD_BYTES);
    expect(MAX_IMAGE_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_VIDEO_UPLOAD_BYTES).toBe(200 * 1024 * 1024);

    expect(wordpressMediaIssue({ kind: 'image', contentType: 'image/jpeg', sizeBytes: 1000 })).toBeNull();
    expect(wordpressMediaIssue({ kind: 'image', contentType: 'image/png', sizeBytes: MAX_IMAGE_UPLOAD_BYTES })).toBeNull();
    expect(wordpressMediaIssue({ kind: 'image', contentType: 'image/gif', sizeBytes: 1000 })).toContain('JPEG or PNG');
    expect(wordpressMediaIssue({ kind: 'image', contentType: 'image/jpeg', sizeBytes: MAX_IMAGE_UPLOAD_BYTES + 1 })).toContain('8 MB');
    for (const sizeBytes of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(wordpressMediaIssue({ kind: 'image', contentType: 'image/jpeg', sizeBytes })).toContain(
        'size could not be determined',
      );
      expect(wordpressMediaIssue({ kind: 'video', contentType: 'video/mp4', sizeBytes })).toContain(
        'size could not be determined',
      );
    }

    expect(wordpressMediaIssue({ kind: 'video', contentType: 'video/mp4', sizeBytes: 1000 })).toBeNull();
    expect(wordpressMediaIssue({ kind: 'video', contentType: 'video/quicktime', sizeBytes: MAX_VIDEO_UPLOAD_BYTES })).toBeNull();
    expect(wordpressMediaIssue({ kind: 'video', contentType: 'video/webm', sizeBytes: 1000 })).toContain('MP4 or MOV');
    expect(wordpressMediaIssue({ kind: 'video', contentType: 'video/mp4', sizeBytes: MAX_VIDEO_UPLOAD_BYTES + 1 })).toContain('200 MB');
  });

  it('lets account metadata lower the limits or restrict kinds, never raise the product ceiling', () => {
    const small = { limits: { maxUploadBytes: 1024 * 1024 } };
    expect(
      wordpressMediaIssue({ kind: 'image', contentType: 'image/jpeg', sizeBytes: 2 * 1024 * 1024, accountMetadata: small }),
    ).toContain('1 MB');
    expect(
      wordpressMediaIssue({ kind: 'image', contentType: 'image/jpeg', sizeBytes: 1024 * 1024, accountMetadata: small }),
    ).toBeNull();
    expect(
      wordpressMediaIssue({
        kind: 'video',
        contentType: 'video/mp4',
        sizeBytes: 1.5 * 1024 * 1024,
        accountMetadata: { limits: { max_upload_bytes: 1024 * 1024 } },
      }),
    ).toContain('1 MB');
    expect(
      wordpressMediaIssue({
        kind: 'video',
        contentType: 'video/mp4',
        sizeBytes: 2 * 1024 * 1024,
        accountMetadata: { max_upload_bytes: 512 * 1024 },
      }),
    ).toContain('0.5 MB');

    expect(
      wordpressMediaIssue({
        kind: 'image',
        contentType: 'image/jpeg',
        sizeBytes: MAX_IMAGE_UPLOAD_BYTES + 1,
        accountMetadata: { maxUploadBytes: 1024 * 1024 * 1024 },
      }),
    ).toContain('8 MB');
    expect(
      wordpressMediaIssue({
        kind: 'video',
        contentType: 'video/mp4',
        sizeBytes: MAX_VIDEO_UPLOAD_BYTES + 1,
        accountMetadata: { limits: { maxUploadBytes: 1024 * 1024 * 1024 } },
      }),
    ).toContain('200 MB');

    expect(
      wordpressMediaIssue({
        kind: 'video',
        contentType: 'video/mp4',
        sizeBytes: 1000,
        accountMetadata: { allowedMediaKinds: ['image'] },
      }),
    ).toContain('only accepts image');
    expect(
      wordpressMediaIssue({
        kind: 'image',
        contentType: 'image/jpeg',
        sizeBytes: 1000,
        accountMetadata: { limits: { allowed_media_kinds: ['video'] } },
      }),
    ).toContain('only accepts video');
  });

  it('maps WordpressError codes to HTTP statuses for connect responses', () => {
    const status = (code: Parameters<typeof wordpressErrorStatus>[0]['code'], extra: { statusCode?: number } = {}) =>
      wordpressErrorStatus(new WordpressError(code, 'x', extra));
    expect(status('invalid_credential', { statusCode: 401 })).toBe(401);
    expect(status('permission_denied')).toBe(403);
    expect(status('rest_disabled')).toBe(404);
    expect(status('rate_limited')).toBe(429);
    expect(status('timeout')).toBe(504);
    expect(status('network_error')).toBe(502);
    expect(status('invalid_url')).toBe(400);
    expect(status('insecure_url')).toBe(400);
    expect(status('unsafe_host')).toBe(400);
    expect(status('port_blocked')).toBe(400);
    expect(status('server_error', { statusCode: 503 })).toBe(503);
  });
});
