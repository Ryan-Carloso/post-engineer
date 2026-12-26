import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  BLOGGER_AUTHORIZE_URL,
  BLOGGER_SCOPE,
  BLOGGER_TOKEN_URL,
  assertBloggerTitle,
  buildBloggerAuthorizationUrl,
  buildBloggerPostContent,
  buildBloggerPostPayload,
  createBloggerPost,
  exchangeBloggerCode,
  fetchBloggerAvatarUrl,
  fetchBloggerBlogInfo,
  fetchBloggerUserBlogs,
  refreshBloggerToken,
  refreshBloggerTokenFromPayload,
} from '@/lib/blogger';
import { fixedBloggerUrl, parseTokenResponse } from '@/lib/blogger-http';
import { BloggerError } from '@/lib/errors';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function call(index: number): { url: URL; init: RequestInit } {
  const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
  return { url: new URL(url), init };
}

function tokenBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    access_token: 'bg-access',
    refresh_token: 'bg-refresh',
    expires_in: 3600,
    token_type: 'Bearer',
    scope: BLOGGER_SCOPE,
    ...overrides,
  };
}

function blog(id = '101', name = 'My Blog', url = 'https://myblog.blogspot.com', extra: Record<string, unknown> = {}) {
  return {
    id,
    name,
    url,
    customDomain: 'blog.example.com',
    image: { url: 'https://blogger.googleusercontent.com/img/avatar.png' },
    ...extra,
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubEnv('BLOGGER_CLIENT_ID', 'bg-client');
  vi.stubEnv('BLOGGER_CLIENT_SECRET', 'bg-secret');
});

describe('buildBloggerAuthorizationUrl', () => {
  it('requests only the Blogger scope with offline access, consent and state', () => {
    const url = new URL(buildBloggerAuthorizationUrl('state-1', 'https://app.example/api/blogger-connect/callback'));
    expect(`${url.origin}${url.pathname}`).toBe(BLOGGER_AUTHORIZE_URL);
    expect(url.searchParams.get('client_id')).toBe('bg-client');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe(BLOGGER_SCOPE);
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('include_granted_scopes')).toBe('true');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example/api/blogger-connect/callback');
  });

  it('fails fast when the client id is missing', () => {
    vi.stubEnv('BLOGGER_CLIENT_ID', '');
    expect(() => buildBloggerAuthorizationUrl('state-1')).toThrow('BLOGGER_ENV_MISSING: BLOGGER_CLIENT_ID');
  });
});

describe('exchangeBloggerCode', () => {
  it('exchanges the code at oauth2.googleapis.com and parses the token with its scope', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(tokenBody()));
    const token = await exchangeBloggerCode('code-1', 'https://app.example/cb');
    expect(token.accessToken).toBe('bg-access');
    expect(token.refreshToken).toBe('bg-refresh');
    expect(token.expiresInSeconds).toBe(3600);
    expect(token.scope).toBe(BLOGGER_SCOPE);
    expect(token.expiresAt.getTime()).toBeGreaterThanOrEqual(Date.now() + 3590 * 1000);
    const first = call(0);
    expect(`${first.url.origin}${first.url.pathname}`).toBe(BLOGGER_TOKEN_URL);
    expect(first.init.method).toBe('POST');
    const form = new URLSearchParams(String(first.init.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('code-1');
    expect(form.get('client_id')).toBe('bg-client');
    expect(form.get('client_secret')).toBe('bg-secret');
    expect(form.get('redirect_uri')).toBe('https://app.example/cb');
  });

  it('fails when Google returns no refresh token or the wrong scope', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(tokenBody({ refresh_token: undefined })));
    await expect(exchangeBloggerCode('code-1')).rejects.toMatchObject({ code: 'token_error' });
    mockFetch.mockResolvedValueOnce(jsonResponse(tokenBody({ scope: 'https://www.googleapis.com/auth/userinfo.email' })));
    await expect(exchangeBloggerCode('code-1')).rejects.toMatchObject({
      code: 'insufficient_permissions',
      message: expect.stringContaining('tick the Blogger permission'),
      detail: 'granted_scopes=https://www.googleapis.com/auth/userinfo.email',
    });
  });

  it('fails fast when the client id or secret is missing', async () => {
    vi.stubEnv('BLOGGER_CLIENT_SECRET', '');
    await expect(exchangeBloggerCode('code-1')).rejects.toThrow('BLOGGER_ENV_MISSING: BLOGGER_CLIENT_SECRET');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('refreshBloggerToken', () => {
  it('sends the refresh_token grant and keeps a rotated refresh token when Google returns one', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(tokenBody({ access_token: 'bg-access-2', refresh_token: 'bg-refresh-2', scope: undefined })));
    const token = await refreshBloggerToken('bg-refresh');
    expect(token.accessToken).toBe('bg-access-2');
    expect(token.refreshToken).toBe('bg-refresh-2');
    const first = call(0);
    expect(`${first.url.origin}${first.url.pathname}`).toBe(BLOGGER_TOKEN_URL);
    const form = new URLSearchParams(String(first.init.body));
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('bg-refresh');
    expect(form.get('client_id')).toBe('bg-client');
    expect(form.get('client_secret')).toBe('bg-secret');
  });

  it('leaves the refresh token undefined when Google does not rotate it', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(tokenBody({ refresh_token: undefined, scope: undefined })));
    const token = await refreshBloggerToken('bg-refresh');
    expect(token.refreshToken).toBeUndefined();
  });

  it('classifies invalid_grant as unauthorized for reconnect and scrubs secrets from detail', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: 'invalid_grant', error_description: 'Token bg-refresh for bg-secret is bad' }, 400),
    );
    const failure = await refreshBloggerToken('bg-refresh').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BloggerError);
    expect((failure as BloggerError).code).toBe('invalid_grant');
    expect((failure as BloggerError).status).toBe(400);
    expect(JSON.stringify((failure as BloggerError).detail)).not.toContain('bg-refresh');
    expect(JSON.stringify((failure as BloggerError).detail)).not.toContain('bg-secret');
  });

  it('classifies invalid_client as a server misconfiguration, and 5xx/408/429 as retryable', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: 'invalid_client' }, 401));
    await expect(refreshBloggerToken('bg-refresh')).rejects.toMatchObject({ code: 'invalid_client', status: 502 });
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: 'invalid_scope' }, 400));
    await expect(refreshBloggerToken('bg-refresh')).rejects.toMatchObject({ code: 'token_error', status: 400 });
    mockFetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(refreshBloggerToken('bg-refresh')).rejects.toMatchObject({ code: 'transient', status: 503 });
    mockFetch.mockResolvedValueOnce(new Response('slow', { status: 408 }));
    await expect(refreshBloggerToken('bg-refresh')).rejects.toMatchObject({ code: 'transient', status: 408 });
    mockFetch.mockResolvedValueOnce(new Response('rate', { status: 429, headers: { 'retry-after': '30' } }));
    await expect(refreshBloggerToken('bg-refresh')).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
      retryAfterSeconds: 30,
    });
  });

  it('times out transiently (not publish_unknown) and rejects cross-origin redirects', async () => {
    mockFetch.mockRejectedValueOnce(new DOMException('signal timed out', 'TimeoutError'));
    await expect(refreshBloggerToken('bg-refresh')).rejects.toMatchObject({ code: 'transient', status: 0 });
    mockFetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
    );
    await expect(refreshBloggerToken('bg-refresh')).rejects.toMatchObject({ code: 'redirect_blocked', status: 502 });
    expect(mockFetch.mock.calls.at(-1)?.[1]).toMatchObject({ redirect: 'manual' });
  });
});

describe('refreshBloggerTokenFromPayload', () => {
  it('requires a stored refresh token', async () => {
    await expect(refreshBloggerTokenFromPayload({ access_token: 'only' })).rejects.toMatchObject({
      code: 'invalid_grant',
      status: 401,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns access token, optional rotated refresh token and expiry seconds', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(tokenBody({ access_token: 'bg-new', refresh_token: 'bg-rotated', scope: undefined })));
    await expect(refreshBloggerTokenFromPayload({ access_token: 'old', refresh_token: 'bg-refresh' })).resolves.toEqual({
      accessToken: 'bg-new',
      refreshToken: 'bg-rotated',
      expiresInSeconds: 3600,
    });
  });

  it('omits refreshToken when Google keeps the same one', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(tokenBody({ access_token: 'bg-new', refresh_token: undefined, scope: undefined })));
    await expect(refreshBloggerTokenFromPayload({ access_token: 'old', refresh_token: 'bg-refresh' })).resolves.toEqual({
      accessToken: 'bg-new',
      expiresInSeconds: 3600,
    });
  });
});

describe('fetchBloggerUserBlogs', () => {
  it('paginates all pages with maxResults and pageToken, deduplicates and normalizes metadata', async () => {
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse({
          items: [blog('101', ' First '), { ...blog('202', 'Second'), image: undefined, avatarUrl: 'https://cdn.example/a.png' }],
          nextPageToken: 'page-2',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          items: [blog('101', 'duplicate'), blog('303', 'Third', 'https://third.example.com')],
        }),
      );
    const blogs = await fetchBloggerUserBlogs('bg-access');
    expect(blogs.map((entry) => entry.id)).toEqual(['101', '202', '303']);
    expect(blogs[0]).toEqual({
      id: '101',
      name: 'First',
      url: 'https://myblog.blogspot.com/',
      customDomain: 'blog.example.com',
      avatarUrl: 'https://blogger.googleusercontent.com/img/avatar.png',
    });
    expect(blogs[1]?.avatarUrl).toBe('https://cdn.example/a.png');
    const first = call(0);
    const second = call(1);
    expect(first.url.origin + first.url.pathname).toBe('https://www.googleapis.com/blogger/v3/users/self/blogs');
    expect(first.url.searchParams.get('maxResults')).toBe('100');
    expect(first.url.searchParams.get('pageToken')).toBeNull();
    expect(second.url.searchParams.get('pageToken')).toBe('page-2');
    expect((first.init.headers as Record<string, string>).Authorization).toBe('Bearer bg-access');
  });

  it('throws an actionable no_blogs error when the user has no blogs', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));
    await expect(fetchBloggerUserBlogs('bg-access')).rejects.toMatchObject({
      code: 'no_blogs',
      status: 404,
      message: expect.stringContaining('blogger.com'),
    });
  });

  it('rejects an invalid blog list response and a blog with a non-http url', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ items: 'not-an-array' }));
    await expect(fetchBloggerUserBlogs('bg-access')).rejects.toMatchObject({ code: 'api_error', status: 502 });
    mockFetch.mockResolvedValueOnce(jsonResponse({ items: [blog('1', 'Bad', 'ftp://insecure.example')] }));
    await expect(fetchBloggerUserBlogs('bg-access')).rejects.toMatchObject({ code: 'api_error', status: 502 });
  });

  it('accepts an http blog url from the API and stores it as https', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ items: [blog('1', 'Plain', 'http://plain.blogspot.com/')] }));
    await expect(fetchBloggerUserBlogs('bg-access')).resolves.toMatchObject([
      { id: '1', name: 'Plain', url: 'https://plain.blogspot.com/' },
    ]);
  });
});

describe('fetchBloggerBlogInfo and fetchBloggerAvatarUrl', () => {
  it('validates the selected blog by id and rejects a mismatched response', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(blog('101', 'My Blog')));
    await expect(fetchBloggerBlogInfo('101', 'bg-access')).resolves.toMatchObject({ id: '101', name: 'My Blog' });
    expect(call(0).url.toString()).toBe('https://www.googleapis.com/blogger/v3/blogs/101');
    mockFetch.mockResolvedValueOnce(jsonResponse(blog('999', 'Other')));
    await expect(fetchBloggerBlogInfo('101', 'bg-access')).rejects.toMatchObject({ code: 'api_error', status: 502 });
    await expect(fetchBloggerBlogInfo('   ', 'bg-access')).rejects.toMatchObject({ code: 'not_found', status: 400 });
  });

  it('reads the optional user avatar over https only', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ image: { url: 'https://blogger.googleusercontent.com/a.png' } }));
    await expect(fetchBloggerAvatarUrl('bg-access')).resolves.toBe('https://blogger.googleusercontent.com/a.png');
    expect(call(0).url.toString()).toBe('https://www.googleapis.com/blogger/v3/users/self');
    mockFetch.mockResolvedValueOnce(jsonResponse({ image: { url: 'http://insecure/a.png' } }));
    await expect(fetchBloggerAvatarUrl('bg-access')).resolves.toBeNull();
    mockFetch.mockResolvedValueOnce(jsonResponse({}));
    await expect(fetchBloggerAvatarUrl('bg-access')).resolves.toBeNull();
  });
});

describe('buildBloggerPostContent', () => {
  it('turns blank-line separated paragraphs into escaped deterministic HTML', () => {
    expect(buildBloggerPostContent('Hello world')).toBe('<p>Hello world</p>');
    expect(buildBloggerPostContent('One line\nsame paragraph')).toBe('<p>One line<br />same paragraph</p>');
    expect(buildBloggerPostContent('First\r\n\r\nSecond\n\n\nThird')).toBe(
      '<p>First</p>\n<p>Second</p>\n<p>Third</p>',
    );
    expect(buildBloggerPostContent('  padded  ')).toBe('<p>padded</p>');
    expect(buildBloggerPostContent('   \n\n  ')).toBe('');
  });

  it('escapes raw user HTML so script, tags, quotes and ampersands are inert', () => {
    const injected = '<script>alert("x")</script> & <img src=x onerror=\'boom\'>\n\n<b>bold?</b>';
    const content = buildBloggerPostContent(injected);
    expect(content).toBe(
      '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x onerror=&#39;boom&#39;&gt;</p>\n' +
        '<p>&lt;b&gt;bold?&lt;/b&gt;</p>',
    );
    expect(content).not.toContain('<script>');
    expect(content).not.toContain('<img');
    expect(content).not.toContain('<b>');
  });

  it('requires a non-empty trimmed title', () => {
    expect(assertBloggerTitle('  My title  ')).toBe('My title');
    expect(() => assertBloggerTitle('   ')).toThrow('Blogger post title is required.');
    expect(() => assertBloggerTitle('')).toThrow();
  });

  it('builds a payload with only title and content (no labels in the MVP)', () => {
    expect(buildBloggerPostPayload(' Title ', 'Body <raw>')).toEqual({
      title: 'Title',
      content: '<p>Body &lt;raw&gt;</p>',
    });
    expect(Object.keys(buildBloggerPostPayload('T', 'B'))).toEqual(['title', 'content']);
  });
});

describe('createBloggerPost', () => {
  const post = {
    kind: 'blogger#post',
    id: 'post-123',
    blog: { id: '101' },
    published: '2026-12-21T12:00:00Z',
    updated: '2026-12-21T12:00:00Z',
    url: 'https://myblog.blogspot.com/2026/12/title.html',
    selfLink: 'https://www.googleapis.com/blogger/v3/blogs/101/posts/post-123',
    title: 'Title',
    content: '<p>Body</p>',
  };

  it('POSTs the Post contract {title, content} to /v3/blogs/{id}/posts with a Bearer token', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(post, 201));
    const created = await createBloggerPost({
      blogId: '101',
      accessToken: 'bg-access',
      title: ' Title ',
      content: 'Body\n\nSecond <paragraph>',
    });
    expect(created).toEqual({
      id: 'post-123',
      url: post.url,
      selfLink: post.selfLink,
    });
    const first = call(0);
    expect(first.url.toString()).toBe('https://www.googleapis.com/blogger/v3/blogs/101/posts');
    expect(first.init.method).toBe('POST');
    expect(first.init.redirect).toBe('manual');
    expect(first.init.headers).toMatchObject({
      Authorization: 'Bearer bg-access',
      'Content-Type': 'application/json',
      Accept: 'application/json',
    });
    expect(JSON.parse(String(first.init.body))).toEqual({
      title: 'Title',
      content: '<p>Body</p>\n<p>Second &lt;paragraph&gt;</p>',
    });
    expect(JSON.parse(String(first.init.body))).not.toHaveProperty('labels');
  });

  it('rejects a missing title before any network call', async () => {
    await expect(createBloggerPost({ blogId: '101', accessToken: 'bg-access', title: ' ', content: 'Body' })).rejects.toMatchObject({
      code: 'content_rejected',
      status: 400,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects a missing blog id as unauthorized reconnect', async () => {
    await expect(createBloggerPost({ blogId: ' ', accessToken: 'bg-access', title: 'T', content: 'B' })).rejects.toMatchObject({
      code: 'unauthorized',
      status: 401,
    });
  });

  it('classifies a 201 response with no id or no https url as publish_unknown', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ ...post, id: undefined }, 201));
    await expect(
      createBloggerPost({ blogId: '101', accessToken: 'bg-access', title: 'T', content: 'B' }),
    ).rejects.toMatchObject({ code: 'publish_unknown' });
    mockFetch.mockResolvedValueOnce(jsonResponse({ ...post, url: 'http://insecure.example/post' }, 201));
    await expect(
      createBloggerPost({ blogId: '101', accessToken: 'bg-access', title: 'T', content: 'B' }),
    ).rejects.toMatchObject({ code: 'publish_unknown' });
  });

  it('classifies a timeout after sending POST as publish_unknown, not transient', async () => {
    mockFetch.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    const failure = await createBloggerPost({
      blogId: '101',
      accessToken: 'bg-access',
      title: 'T',
      content: 'B',
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BloggerError);
    expect((failure as BloggerError).code).toBe('publish_unknown');
  });

  it('classifies a network failure after sending POST as publish_unknown', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(
      createBloggerPost({ blogId: '101', accessToken: 'bg-access', title: 'T', content: 'B' }),
    ).rejects.toMatchObject({ code: 'publish_unknown', status: 0 });
  });

  it('classifies an unreadable, HTML or invalid 2xx response after sending POST as publish_unknown', async () => {
    mockFetch.mockResolvedValueOnce(new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    await expect(
      createBloggerPost({ blogId: '101', accessToken: 'bg-access', title: 'T', content: 'B' }),
    ).rejects.toMatchObject({ code: 'publish_unknown' });
    mockFetch.mockResolvedValueOnce(new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } }));
    await expect(
      createBloggerPost({ blogId: '101', accessToken: 'bg-access', title: 'T', content: 'B' }),
    ).rejects.toMatchObject({ code: 'publish_unknown' });
  });

  it.each([
    ['401', { status: 401, body: { error: { code: 401, message: 'Invalid Credentials' } } }, 'unauthorized', 401],
    [
      '403 insufficientPermissions',
      { status: 403, body: { error: { code: 403, message: 'denied', errors: [{ reason: 'insufficientPermissions' }] } } },
      'insufficient_permissions',
      403,
    ],
    [
      '403 suspended',
      { status: 403, body: { error: { code: 403, message: 'denied', errors: [{ reason: 'accountSuspended' }] } } },
      'account_suspended',
      403,
    ],
    [
      '403 rateLimitExceeded',
      { status: 403, body: { error: { code: 403, message: 'slow down', errors: [{ reason: 'rateLimitExceeded' }] } } },
      'rate_limited',
      403,
    ],
    [
      '403 userRateLimitExceeded',
      { status: 403, body: { error: { code: 403, message: 'slow down', errors: [{ reason: 'userRateLimitExceeded' }] } } },
      'rate_limited',
      403,
    ],
    [
      '403 quotaExceeded',
      { status: 403, body: { error: { code: 403, message: 'quota', errors: [{ reason: 'quotaExceeded' }] } } },
      'quota_exceeded',
      403,
    ],
    [
      '403 dailyLimitExceeded',
      { status: 403, body: { error: { code: 403, message: 'daily quota', errors: [{ reason: 'dailyLimitExceeded' }] } } },
      'quota_exceeded',
      403,
    ],
    ['404 not found', { status: 404, body: { error: { code: 404, message: 'Not Found' } } }, 'not_found', 404],
    ['429 rate asserted', { status: 429, body: { error: { message: 'too many' } }, headers: { 'retry-after': '120' } }, 'rate_limited', 429],
    ['400 invalid', { status: 400, body: { error: { code: 400, message: 'bad', errors: [{ reason: 'invalid' }] } } }, 'content_rejected', 400],
    ['422 invalid argument', { status: 422, body: { error: { code: 400, message: 'bad', errors: [{ reason: 'INVALID_ARGUMENT' }] } } }, 'content_rejected', 422],
    ['500', { status: 500, body: { error: { code: 500, message: 'backend' } } }, 'publish_unknown', 500],
    ['408', { status: 408, body: { error: { message: 'timeout' } } }, 'publish_unknown', 408],
  ] as const)(
    'classifies API error %s as %s',
    async (_label, response, code, status) => {
      mockFetch.mockResolvedValueOnce(jsonResponse(response.body, response.status, 'headers' in response ? response.headers : undefined));
      const failure = await createBloggerPost({
        blogId: '101',
        accessToken: 'bg-access',
        title: 'T',
        content: 'B',
      }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(BloggerError);
      expect((failure as BloggerError).code).toBe(code);
      expect((failure as BloggerError).status).toBe(status);
      if (response.status === 429) expect((failure as BloggerError).retryAfterSeconds).toBe(120);
    },
  );

  it('classifies a 403 HTML page and redirects without leaking tokens or raw Google HTML', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('<html><body>Google blocked bg-access with bg-secret</body></html>', {
        status: 403,
        headers: { 'content-type': 'text/html' },
      }),
    );
    const failure = await createBloggerPost({
      blogId: '101',
      accessToken: 'bg-access',
      title: 'T',
      content: 'B',
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BloggerError);
    expect((failure as BloggerError).code).toBe('publish_unknown');
    expect(String((failure as Error).message)).not.toContain('bg-access');
    expect(String((failure as Error).message)).not.toContain('<html>');
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://evil.example' } }));
    await expect(
      createBloggerPost({ blogId: '101', accessToken: 'bg-access', title: 'T', content: 'B' }),
    ).rejects.toMatchObject({ code: 'redirect_blocked' });
  });

  it('scrubs the access token from remote error detail', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        { error: { code: 400, message: 'bad token bg-access and secret bg-secret' } },
        400,
      ),
    );
    const failure = await createBloggerPost({
      blogId: '101',
      accessToken: 'bg-access',
      title: 'T',
      content: 'B',
    }).catch((error: unknown) => error);
    expect((failure as BloggerError).detail).not.toContain('bg-access');
  });
});

describe('blogger-http helpers', () => {
  it('fixedBloggerUrl only allows the fixed Google origins over https', () => {
    expect(fixedBloggerUrl('https://www.googleapis.com', '/blogger/v3/blogs/1')).toBe(
      'https://www.googleapis.com/blogger/v3/blogs/1',
    );
    expect(fixedBloggerUrl('https://oauth2.googleapis.com', '/token')).toBe('https://oauth2.googleapis.com/token');
    expect(() => fixedBloggerUrl('https://evil.example', '/token')).toThrow(BloggerError);
    expect(() => fixedBloggerUrl('https://www.googleapis.com.evil.example', '/x')).toThrow(BloggerError);
    expect(() => fixedBloggerUrl('https://www.googleapis.com', 'https://evil.example/x')).toThrow(BloggerError);
  });

  it('parseTokenResponse validates access_token, expires_in and optional scope', () => {
    expect(() => parseTokenResponse({ expires_in: 3600 }, 'refresh')).toThrow('no access token');
    expect(() => parseTokenResponse({ access_token: 'a', expires_in: 0 }, 'refresh')).toThrow('invalid expires_in');
    expect(() => parseTokenResponse({ access_token: 'a', expires_in: 10 }, 'refresh', { requiredScope: BLOGGER_SCOPE })).toThrow(
      'tick the Blogger permission',
    );
  });
});
