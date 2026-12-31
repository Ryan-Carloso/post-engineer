import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  FACEBOOK_SCOPES,
  MAX_PAGE_LIST_PAGES,
  buildFacebookAuthorizationUrl,
  exchangeFacebookCodeForToken,
  fetchFacebookPageProfile,
  fetchFacebookPages,
  getFacebookVideoInsights,
  publishFacebookMedia,
  refreshFacebookTokenFromPayload,
} from '@/lib/facebook';
import { FacebookError } from '@/lib/errors';
import { isUnsupportedFacebookAiLabelError } from '@/lib/meta-error-code';
import { logger } from '@/lib/logger';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function call(index: number): { url: URL; init: RequestInit } {
  const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
  return { url: new URL(url), init };
}

function authHeader(init: RequestInit): string | undefined {
  const headers = init.headers as Record<string, string> | undefined;
  return headers?.Authorization;
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.mocked(logger.warn).mockClear();
  vi.stubEnv('FACEBOOK_CLIENT_ID', 'fb-cid');
  vi.stubEnv('FACEBOOK_CLIENT_SECRET', 'fb-secret');
  vi.stubEnv('FACEBOOK_REDIRECT_URI', 'https://app.example/fb/cb');
});

describe('buildFacebookAuthorizationUrl', () => {
  it('requests the Pages scopes with the Facebook app id and the state', () => {
    const url = new URL(buildFacebookAuthorizationUrl('st-1'));
    expect(`${url.origin}${url.pathname}`).toBe('https://www.facebook.com/v23.0/dialog/oauth');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('fb-cid');
    expect(url.searchParams.get('state')).toBe('st-1');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example/fb/cb');
    expect(url.searchParams.get('scope')).toBe('public_profile,pages_show_list,pages_read_engagement,pages_manage_posts,read_insights');
    expect(FACEBOOK_SCOPES).toContain('pages_manage_posts');
  });

  it('uses the redirect override when given', () => {
    const url = new URL(buildFacebookAuthorizationUrl('st-1', 'http://localhost:3434/api/facebook-auth/callback'));
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3434/api/facebook-auth/callback');
  });

  it('fails explicitly when the client id is missing or empty', () => {
    vi.stubEnv('FACEBOOK_CLIENT_ID', undefined);
    expect(() => buildFacebookAuthorizationUrl('st-1')).toThrow('FACEBOOK_ENV_MISSING: FACEBOOK_CLIENT_ID');
    vi.stubEnv('FACEBOOK_CLIENT_ID', '');
    expect(() => buildFacebookAuthorizationUrl('st-1')).toThrow(FacebookError);
  });
});

describe('exchangeFacebookCodeForToken', () => {
  it('swaps the code for a short-lived token, then a long-lived one, and returns it with its expiry', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', expires_in: 100 }));

    await expect(exchangeFacebookCodeForToken('code-1')).resolves.toEqual({ accessToken: 'long', expiresInSeconds: 100 });

    const first = call(0);
    expect(`${first.url.origin}${first.url.pathname}`).toBe('https://graph.facebook.com/v23.0/oauth/access_token');
    expect(first.url.search).toBe('');
    expect(first.init.method).toBe('POST');
    const firstBody = new URLSearchParams(String(first.init.body));
    expect(firstBody.get('client_id')).toBe('fb-cid');
    expect(firstBody.get('client_secret')).toBe('fb-secret');
    expect(firstBody.get('code')).toBe('code-1');
    expect(firstBody.get('redirect_uri')).toBe('https://app.example/fb/cb');

    const second = call(1);
    expect(second.url.search).toBe('');
    const secondBody = new URLSearchParams(String(second.init.body));
    expect(secondBody.get('grant_type')).toBe('fb_exchange_token');
    expect(secondBody.get('fb_exchange_token')).toBe('short');
    expect(secondBody.get('client_secret')).toBe('fb-secret');
  });

  it('sends the redirect override used on the consent screen', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', expires_in: 100 }));
    await exchangeFacebookCodeForToken('code-1', 'http://localhost/cb');
    expect(new URLSearchParams(String(call(0).init.body)).get('redirect_uri')).toBe('http://localhost/cb');
  });

  it("surfaces Meta's own error message with a stable code and the status", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: { message: 'Invalid verification code' } }, 400));
    const error = await exchangeFacebookCodeForToken('bad').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).message).toBe('FACEBOOK_TOKEN_FAILED: Invalid verification code');
    expect((error as FacebookError).statusCode).toBe(400);
  });

  it('fails when a 200 carries no access token', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ access_token: 'short' })).mockResolvedValueOnce(jsonResponse({}));
    await expect(exchangeFacebookCodeForToken('code-1')).rejects.toThrow('FACEBOOK_TOKEN_FAILED: missing access_token');
  });

  it('treats a non-JSON body as a failure, never as success', async () => {
    mockFetch.mockResolvedValueOnce(new Response('<html>proxy</html>', { status: 200 }));
    await expect(exchangeFacebookCodeForToken('code-1')).rejects.toThrow('FACEBOOK_TOKEN_FAILED: invalid response body');
    mockFetch.mockResolvedValueOnce(new Response('<html>bad gateway</html>', { status: 502 }));
    await expect(exchangeFacebookCodeForToken('code-1')).rejects.toThrow('FACEBOOK_TOKEN_FAILED: status 502');
  });

  it('accepts a numeric-string expires_in from the long-lived exchange without calling debug_token', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', expires_in: '5184000' }));

    await expect(exchangeFacebookCodeForToken('code-1')).resolves.toEqual({ accessToken: 'long', expiresInSeconds: 5184000 });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('makes no debug_token call on the numeric expires_in happy path', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', expires_in: 100 }));

    await expect(exchangeFacebookCodeForToken('code-1')).resolves.toEqual({ accessToken: 'long', expiresInSeconds: 100 });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(call(1).url.pathname).toContain('oauth/access_token');
  });

  it('falls back to debug_token when the long-lived exchange omits expires_in', async () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long' }))
      .mockResolvedValueOnce(jsonResponse({ data: { expires_at: expiresAt, type: 'USER' } }));

    const result = await exchangeFacebookCodeForToken('code-1');
    expect(result.accessToken).toBe('long');
    expect(result.expiresInSeconds).toBeGreaterThan(3500);
    expect(result.expiresInSeconds).toBeLessThanOrEqual(3600);

    const debugCall = call(2);
    expect(`${debugCall.url.origin}${debugCall.url.pathname}`).toBe('https://graph.facebook.com/v23.0/debug_token');
    expect(debugCall.url.searchParams.get('input_token')).toBe('long');
    expect(debugCall.url.searchParams.get('access_token')).toBe('fb-cid|fb-secret');
  });

  it('names both subcases when expires_in is absent and debug_token expires_at is absent', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'secret-user-token-value', token_type: 'bearer' }))
      .mockResolvedValueOnce(jsonResponse({ data: { type: 'USER', is_valid: true } }));

    const error = await exchangeFacebookCodeForToken('code-1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).message).toBe(
      'FACEBOOK_TOKEN_FAILED: expires_in unusable (absent); debug_token expires_at absent',
    );
    expect(logger.warn).toHaveBeenCalledWith(
      '[facebook] debug_token response shape',
      expect.objectContaining({
        debug_token_outcome: 'expires_at_absent',
        debug_token_data_keys: ['type', 'is_valid'],
        debug_token_expires_at_class: 'absent',
        debug_token_is_valid: true,
        debug_token_type: 'USER',
        debug_token_data_access_expires_at_class: 'absent',
      }),
    );
    const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(logged).not.toContain('secret-user-token-value');
    expect(logged).not.toContain('fb-secret');
  });

  it('treats debug_token expires_at zero as a token that never expires', async () => {
    const dataAccessExpiresAt = Math.floor(Date.now() / 1000) + 90 * 24 * 3600;
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'secret-user-token-value', token_type: 'bearer' }))
      .mockResolvedValueOnce(jsonResponse({
        data: { expires_at: 0, data_access_expires_at: dataAccessExpiresAt, is_valid: true, type: 'USER' },
      }));

    await expect(exchangeFacebookCodeForToken('code-1')).resolves.toEqual({
      accessToken: 'secret-user-token-value',
      expiresInSeconds: null,
    });
    expect(logger.warn).toHaveBeenCalledWith(
      '[facebook] debug_token response shape',
      expect.objectContaining({
        debug_token_outcome: 'never_expires',
        debug_token_expires_at_class: 'zero',
        debug_token_is_valid: true,
        debug_token_type: 'USER',
        debug_token_data_access_expires_at_class: 'future',
      }),
    );
    const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(logged).not.toContain('secret-user-token-value');
    expect(logged).not.toContain('fb-secret');
    expect(logged).not.toContain(String(dataAccessExpiresAt));
  });

  it.each([
    ['data missing', {}, 'debug_token data missing or invalid', 'data_missing_or_invalid', 'data_missing'],
    ['data invalid', { data: 'junk' }, 'debug_token data missing or invalid', 'data_missing_or_invalid', 'data_missing'],
    ['expires_at non-numeric', { data: { expires_at: 'soon', is_valid: true } }, 'debug_token expires_at non-numeric', 'expires_at_non_numeric', 'non-numeric'],
  ])('names the debug_token subcase when %s', async (_label, debugBody, phrase, outcome, expiresAtClass) => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', token_type: 'bearer' }))
      .mockResolvedValueOnce(jsonResponse(debugBody));

    const error = await exchangeFacebookCodeForToken('code-1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).message).toBe(
      `FACEBOOK_TOKEN_FAILED: expires_in unusable (absent); ${phrase}`,
    );
    expect(logger.warn).toHaveBeenCalledWith(
      '[facebook] debug_token response shape',
      expect.objectContaining({ debug_token_outcome: outcome, debug_token_expires_at_class: expiresAtClass }),
    );
  });

  it.each([
    ['a future expires_at', () => Math.floor(Date.now() / 1000) + 3600],
    ['a zero expires_at', () => 0],
  ])('fails when debug_token says is_valid false despite %s', async (_label, expiresAt) => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', token_type: 'bearer' }))
      .mockResolvedValueOnce(jsonResponse({ data: { expires_at: expiresAt(), is_valid: false, type: 'USER' } }));

    const error = await exchangeFacebookCodeForToken('code-1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).message).toBe(
      'FACEBOOK_TOKEN_FAILED: expires_in unusable (absent); debug_token is_valid false',
    );
  });

  it('names the string subcase and keeps upstream text on cause when debug_token itself fails', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', expires_in: 'not-a-number' }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'Invalid OAuth access token - debug upstream detail' } }, 400));

    const error = await exchangeFacebookCodeForToken('code-1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).message).toBe(
      'FACEBOOK_TOKEN_FAILED: expires_in unusable (string); debug_token request failed',
    );
    expect((error as FacebookError).message).not.toContain('debug upstream detail');
    expect(logger.warn).toHaveBeenCalledWith(
      '[facebook] debug_token response shape',
      expect.objectContaining({ debug_token_outcome: 'request_failed' }),
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('debug upstream detail');
    const cause = (error as FacebookError & { cause?: unknown }).cause;
    expect(cause).toBeInstanceOf(FacebookError);
    expect((cause as FacebookError).message).toContain('debug upstream detail');
  });

  it('names both subcases when debug_token expires_at is in the past', async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'short' }))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'long', expires_in: -5 }))
      .mockResolvedValueOnce(jsonResponse({ data: { expires_at: past, is_valid: true } }));

    const error = await exchangeFacebookCodeForToken('code-1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).message).toBe(
      'FACEBOOK_TOKEN_FAILED: expires_in unusable (non-positive); debug_token expires_at in the past',
    );
    expect(logger.warn).toHaveBeenCalledWith(
      '[facebook] debug_token response shape',
      expect.objectContaining({
        debug_token_outcome: 'expires_at_past',
        debug_token_expires_at_class: 'past',
      }),
    );
  });

  it('fails before any request when the secret is missing', async () => {
    vi.stubEnv('FACEBOOK_CLIENT_SECRET', undefined);
    await expect(exchangeFacebookCodeForToken('code-1')).rejects.toThrow('FACEBOOK_CLIENT_SECRET');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('refreshFacebookTokenFromPayload', () => {
  it('exchanges the stored user token, then returns the same Page token with the new user token', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'user-new', expires_in: 5184000 }))
      .mockResolvedValueOnce(jsonResponse({
        data: [
          { id: '999', name: 'Other', access_token: 'ptok-999' },
          { id: '111', name: 'Page One', access_token: 'ptok-111-new' },
        ],
      }));

    await expect(
      refreshFacebookTokenFromPayload({ access_token: 'ptok-111-old', refresh_token: 'user-old' }, '111'),
    ).resolves.toEqual({ accessToken: 'ptok-111-new', refreshToken: 'user-new', expiresInSeconds: 5184000 });

    const exchangeBody = new URLSearchParams(String(call(0).init.body));
    expect(exchangeBody.get('grant_type')).toBe('fb_exchange_token');
    expect(exchangeBody.get('fb_exchange_token')).toBe('user-old');
    expect(authHeader(call(1).init)).toBe('Bearer user-new');
  });

  it('returns a null expiry when the refreshed user token never expires', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'user-new', token_type: 'bearer' }))
      .mockResolvedValueOnce(jsonResponse({ data: { expires_at: 0, is_valid: true, type: 'USER' } }))
      .mockResolvedValueOnce(jsonResponse({
        data: [{ id: '111', name: 'Page One', access_token: 'ptok-111-new' }],
      }));

    await expect(
      refreshFacebookTokenFromPayload({ access_token: 'ptok-111-old', refresh_token: 'user-old' }, '111'),
    ).resolves.toEqual({ accessToken: 'ptok-111-new', refreshToken: 'user-new', expiresInSeconds: null });
  });

  it('fails loudly when the Page is no longer in the managed list', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ access_token: 'user-new', expires_in: 5184000 }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: '999', name: 'Other', access_token: 'ptok-999' }] }));

    const error = await refreshFacebookTokenFromPayload(
      { access_token: 'ptok-111-old', refresh_token: 'user-old' },
      '111',
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).statusCode).toBe(401);
    expect((error as FacebookError).message).toContain('111');
  });

  it('fails as unauthorized for a legacy row with no stored user token', async () => {
    const error = await refreshFacebookTokenFromPayload({ access_token: 'ptok-111-old' }, '111').catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('fetchFacebookPages', () => {
  const page = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    name: `Page ${id}`,
    category: 'Media',
    access_token: `ptok-${id}`,
    picture: { data: { url: `https://scontent.xx.fbcdn.net/${id}.jpg` } },
    fan_count: 12,
    ...extra,
  });

  it('lists every managed Page with its Page token, sending the user token in the header only', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [page('1'), page('2', { fan_count: 'n/a', picture: null })] }));

    await expect(fetchFacebookPages('user-tok')).resolves.toEqual([
      { id: '1', name: 'Page 1', category: 'Media', pictureUrl: 'https://scontent.xx.fbcdn.net/1.jpg', followersCount: 12, pageAccessToken: 'ptok-1' },
      { id: '2', name: 'Page 2', category: 'Media', pictureUrl: null, followersCount: null, pageAccessToken: 'ptok-2' },
    ]);
    const { url, init } = call(0);
    expect(url.pathname).toBe('/v23.0/me/accounts');
    expect(url.searchParams.get('fields')).toBe('id,name,category,picture{url},fan_count,access_token');
    expect(url.searchParams.has('access_token')).toBe(false);
    expect(authHeader(init)).toBe('Bearer user-tok');
  });

  it('skips entries without an id or a Page token instead of storing them half-formed', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [page('1', { access_token: '' }), { name: 'no id', access_token: 'x' }, 'junk', page('3')] }));
    const pages = await fetchFacebookPages('user-tok');
    expect(pages.map((entry) => entry.id)).toEqual(['3']);
  });

  it('follows Graph paging cursors on the Graph host', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ data: [page('1')], paging: { next: 'https://graph.facebook.com/v23.0/me/accounts?after=abc' } }))
      .mockResolvedValueOnce(jsonResponse({ data: [page('2')] }));
    const pages = await fetchFacebookPages('user-tok');
    expect(pages.map((entry) => entry.id)).toEqual(['1', '2']);
    expect(call(1).url.searchParams.get('after')).toBe('abc');
    expect(authHeader(call(1).init)).toBe('Bearer user-tok');
  });

  it('never follows a cursor that leaves the Graph host', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [page('1')], paging: { next: 'https://evil.example/steal' } }));
    await fetchFacebookPages('user-tok');
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [page('1')], paging: { next: 'not a url' } }));
    await fetchFacebookPages('user-tok');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('stops after MAX_PAGE_LIST_PAGES Graph pages', async () => {
    mockFetch.mockImplementation(async () =>
      jsonResponse({ data: [page('x')], paging: { next: 'https://graph.facebook.com/v23.0/me/accounts?after=more' } }),
    );
    const pages = await fetchFacebookPages('user-tok');
    expect(mockFetch).toHaveBeenCalledTimes(MAX_PAGE_LIST_PAGES);
    expect(pages).toHaveLength(MAX_PAGE_LIST_PAGES);
  });

  it('returns no Pages for an account that manages none', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));
    await expect(fetchFacebookPages('user-tok')).resolves.toEqual([]);
  });

  it('throws a coded error when listing fails', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: { message: 'expired' } }, 401));
    await expect(fetchFacebookPages('user-tok')).rejects.toThrow('FACEBOOK_PAGES_FAILED: expired');
  });
});

describe('fetchFacebookPageProfile', () => {
  it('reads the Page profile with the Page token in the header', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: '111', name: 'My Page', category: 'Brand', picture: { data: { url: 'https://scontent.xx.fbcdn.net/p.jpg' } }, fan_count: 7 }));
    await expect(fetchFacebookPageProfile('111', 'ptok')).resolves.toEqual({
      id: '111',
      name: 'My Page',
      category: 'Brand',
      pictureUrl: 'https://scontent.xx.fbcdn.net/p.jpg',
      followersCount: 7,
    });
    const { url, init } = call(0);
    expect(url.pathname).toBe('/v23.0/111');
    expect(url.searchParams.has('access_token')).toBe(false);
    expect(authHeader(init)).toBe('Bearer ptok');
  });

  it('fails when the profile has no id', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ name: 'x' }));
    await expect(fetchFacebookPageProfile('111', 'ptok')).rejects.toThrow('FACEBOOK_PROFILE_FAILED: missing id');
  });

  it('encodes the Page id into the path', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: 'a/b' }));
    await fetchFacebookPageProfile('a/b', 'ptok');
    expect(String(mockFetch.mock.calls[0][0])).toContain('/v23.0/a%2Fb?');
  });
});

describe('publishFacebookMedia', () => {
  const input = { pageAccessToken: 'ptok', pageId: '111', media: { kind: 'video' as const, url: 'https://s.example/v.mp4' }, description: 'hello', onPermalinkError: vi.fn() };

  beforeEach(() => {
    input.onPermalinkError.mockClear();
  });

  it('posts an image to /photos on the Graph host with url and message', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1', post_id: '111_9' }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/photo/?fbid=1' }));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' } };
    await expect(publishFacebookMedia(image)).resolves.toEqual({ postId: 'photo-1', permalink: 'https://www.facebook.com/photo/?fbid=1', aiLabelApplied: false });
    const publish = call(0);
    expect(publish.url.toString()).toBe('https://graph.facebook.com/v23.0/111/photos');
    expect(authHeader(publish.init)).toBe('Bearer ptok');
    const body = new URLSearchParams(String(publish.init.body));
    expect(body.get('url')).toBe('https://s.example/i.png');
    expect(body.get('message')).toBe('hello');
    expect(body.has('file_url')).toBe(false);
    const permalinkRead = call(1);
    expect(permalinkRead.url.pathname).toBe('/v23.0/111_9');
    expect(permalinkRead.url.searchParams.get('fields')).toBe('permalink_url');
    expect(input.onPermalinkError).not.toHaveBeenCalled();
  });

  it('publishes multiple photos as one feed post with attached media', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-2' }))
      .mockResolvedValueOnce(jsonResponse({ id: '111_42' }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/post/42' }));
    const album = {
      ...input,
      media: { kind: 'image' as const, url: 'https://s.example/1.png' },
      mediaUrls: ['https://s.example/1.png', 'https://s.example/2.png'],
    };
    await expect(publishFacebookMedia(album)).resolves.toEqual({
      postId: '111_42',
      permalink: 'https://www.facebook.com/post/42',
      aiLabelApplied: false,
    });
    const first = new URLSearchParams(String(call(0).init.body));
    expect(call(0).url.toString()).toBe('https://graph.facebook.com/v23.0/111/photos');
    expect(first.get('published')).toBe('false');
    expect(first.get('url')).toBe('https://s.example/1.png');
    const feed = new URLSearchParams(String(call(2).init.body));
    expect(call(2).url.toString()).toBe('https://graph.facebook.com/v23.0/111/feed');
    expect(feed.get('message')).toBe('hello');
    expect(JSON.parse(feed.get('attached_media[0]') ?? '{}')).toEqual({ media_fbid: 'photo-1' });
    expect(JSON.parse(feed.get('attached_media[1]') ?? '{}')).toEqual({ media_fbid: 'photo-2' });
    expect(call(3).url.pathname).toBe('/v23.0/111_42');
    expect(call(3).url.searchParams.get('fields')).toBe('permalink_url');
    expect(input.onPermalinkError).not.toHaveBeenCalled();
  });

  it('posts the video by URL to the Page and returns the id and permalink', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'vid-1' }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: '/111/videos/vid-1/' }));

    await expect(publishFacebookMedia(input)).resolves.toEqual({
      postId: 'vid-1',
      permalink: 'https://www.facebook.com/111/videos/vid-1/',
      aiLabelApplied: false,
    });
    const publish = call(0);
    expect(publish.url.toString()).toBe('https://graph-video.facebook.com/v23.0/111/videos');
    expect(publish.init.method).toBe('POST');
    expect(authHeader(publish.init)).toBe('Bearer ptok');
    const body = new URLSearchParams(String(publish.init.body));
    expect(body.get('file_url')).toBe('https://s.example/v.mp4');
    expect(body.get('description')).toBe('hello');
    expect(body.has('access_token')).toBe(false);
    expect(call(1).url.searchParams.get('fields')).toBe('permalink_url');
    expect(input.onPermalinkError).not.toHaveBeenCalled();
  });

  it('keeps an absolute permalink and prefixes a relative one without a slash', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: 'v' })).mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/reel/1' }));
    expect((await publishFacebookMedia(input)).permalink).toBe('https://www.facebook.com/reel/1');
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: 'v' })).mockResolvedValueOnce(jsonResponse({ permalink_url: 'watch/?v=1' }));
    expect((await publishFacebookMedia(input)).permalink).toBe('https://www.facebook.com/watch/?v=1');
  });

  it('applies the AI disclosure on Graph v27 to the Page post id resolved from the video', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'vid-1' }))
      .mockResolvedValueOnce(jsonResponse({ post_id: '111_99' }))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: '/111/videos/vid-1/' }));
    await expect(publishFacebookMedia({ ...input, aiLabel: true, onAiLabelError })).resolves.toEqual({
      postId: 'vid-1',
      permalink: 'https://www.facebook.com/111/videos/vid-1/',
      aiLabelApplied: true,
    });
    const lookup = call(1);
    expect(lookup.url.searchParams.get('fields')).toBe('post_id');
    const edit = call(2);
    expect(edit.url.toString()).toBe('https://graph.facebook.com/v27.0/111_99');
    expect(new URLSearchParams(String(edit.init.body)).get('is_ai_generated')).toBe('true');
    expect(onAiLabelError).not.toHaveBeenCalled();
  });

  it('applies the AI disclosure to the post_id returned by the photo publish without a lookup', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1', post_id: '111_9' }))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/photo/?fbid=1' }));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' }, aiLabel: true, onAiLabelError };
    await expect(publishFacebookMedia(image)).resolves.toEqual({
      postId: 'photo-1',
      permalink: 'https://www.facebook.com/photo/?fbid=1',
      aiLabelApplied: true,
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    const edit = call(1);
    expect(edit.url.toString()).toBe('https://graph.facebook.com/v27.0/111_9');
    expect(new URLSearchParams(String(edit.init.body)).get('is_ai_generated')).toBe('true');
    expect(onAiLabelError).not.toHaveBeenCalled();
    const permalinkRead = call(2);
    expect(permalinkRead.url.pathname).toBe('/v23.0/111_9');
    expect(permalinkRead.url.searchParams.get('fields')).toBe('permalink_url');
  });

  it('reports an unsupported AI label failure instead of editing the media id when no Page post id exists', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'vid-1' }))
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: '/111/videos/vid-1/' }));
    await expect(publishFacebookMedia({ ...input, aiLabel: true, onAiLabelError })).resolves.toEqual({
      postId: 'vid-1',
      permalink: 'https://www.facebook.com/111/videos/vid-1/',
      aiLabelApplied: false,
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(onAiLabelError).toHaveBeenCalledTimes(1);
    expect(isUnsupportedFacebookAiLabelError(onAiLabelError.mock.calls[0][0])).toBe(true);
  });

  it('reports a failed Page post id lookup as a plain label error, not as unsupported', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'vid-1' }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'lookup exploded' } }, 500))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: '/111/videos/vid-1/' }));
    await expect(publishFacebookMedia({ ...input, aiLabel: true, onAiLabelError })).resolves.toEqual({
      postId: 'vid-1',
      permalink: 'https://www.facebook.com/111/videos/vid-1/',
      aiLabelApplied: false,
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(onAiLabelError).toHaveBeenCalledTimes(1);
    expect(onAiLabelError.mock.calls[0][0]).toMatchObject({ message: 'FACEBOOK_AI_LABEL_LOOKUP_FAILED: lookup exploded' });
    expect(isUnsupportedFacebookAiLabelError(onAiLabelError.mock.calls[0][0])).toBe(false);
  });

  it('never classifies a failed Page post id lookup as unsupported, even on a capability code', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'vid-1' }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: '(#3) Application does not have the capability to make this API call.', code: 3 } }, 400))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: '/111/videos/vid-1/' }));
    await expect(publishFacebookMedia({ ...input, aiLabel: true, onAiLabelError })).resolves.toMatchObject({ aiLabelApplied: false });
    expect(onAiLabelError).toHaveBeenCalledTimes(1);
    expect(onAiLabelError.mock.calls[0][0]).toMatchObject({ providerCode: 3 });
    expect(isUnsupportedFacebookAiLabelError(onAiLabelError.mock.calls[0][0])).toBe(false);
  });

  it('classifies the Meta capability rejection of the AI label edit as unsupported', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1', post_id: '111_9' }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: '(#3) Application does not have the capability to make this API call.', code: 3 } }, 400))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/photo/?fbid=1' }));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' }, aiLabel: true, onAiLabelError };
    await expect(publishFacebookMedia(image)).resolves.toMatchObject({ aiLabelApplied: false });
    expect(onAiLabelError).toHaveBeenCalledTimes(1);
    expect(isUnsupportedFacebookAiLabelError(onAiLabelError.mock.calls[0][0])).toBe(true);
    expect(call(2).url.pathname).toBe('/v23.0/111_9');
    expect(call(2).url.searchParams.get('fields')).toBe('permalink_url');
  });

  it('keeps the post live and reports the error when the AI disclosure edit fails', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1', post_id: '111_9' }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'no edit' } }, 400))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/photo/?fbid=1' }));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' }, aiLabel: true, onAiLabelError };
    await expect(publishFacebookMedia(image)).resolves.toEqual({
      postId: 'photo-1',
      permalink: 'https://www.facebook.com/photo/?fbid=1',
      aiLabelApplied: false,
    });
    expect(onAiLabelError).toHaveBeenCalledTimes(1);
    expect(isUnsupportedFacebookAiLabelError(onAiLabelError.mock.calls[0][0])).toBe(false);
    expect(call(2).url.pathname).toBe('/v23.0/111_9');
    expect(call(2).url.searchParams.get('fields')).toBe('permalink_url');
  });

  it('reads a single-photo permalink from the Page post resolved by lookup when the publish omits post_id', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1' }))
      .mockResolvedValueOnce(jsonResponse({ post_id: '111_9' }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/page/posts/9' }));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' } };
    await expect(publishFacebookMedia(image)).resolves.toEqual({
      postId: 'photo-1',
      permalink: 'https://www.facebook.com/page/posts/9',
      aiLabelApplied: false,
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    const lookup = call(1);
    expect(lookup.url.pathname).toBe('/v23.0/photo-1');
    expect(lookup.url.searchParams.get('fields')).toBe('post_id');
    const permalinkRead = call(2);
    expect(permalinkRead.url.pathname).toBe('/v23.0/111_9');
    expect(permalinkRead.url.searchParams.get('fields')).toBe('permalink_url');
    expect(input.onPermalinkError).not.toHaveBeenCalled();
  });

  it('skips the permalink read and reports when no Page post id resolves for a photo', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1' }))
      .mockResolvedValueOnce(jsonResponse({}));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' } };
    await expect(publishFacebookMedia(image)).resolves.toEqual({ postId: 'photo-1', permalink: null, aiLabelApplied: false });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    for (const [url] of mockFetch.mock.calls) {
      expect(new URL(String(url)).searchParams.get('fields')).not.toBe('permalink_url');
    }
    expect(input.onPermalinkError).toHaveBeenCalledTimes(1);
    expect(input.onPermalinkError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'FACEBOOK_PERMALINK_FAILED: Meta returned no Page post id for this photo' }),
    );
  });

  it('reports the lookup failure and skips the permalink read when the photo post id lookup fails', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1' }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'lookup exploded' } }, 500));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' } };
    await expect(publishFacebookMedia(image)).resolves.toEqual({ postId: 'photo-1', permalink: null, aiLabelApplied: false });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(call(1).url.searchParams.get('fields')).toBe('post_id');
    expect(input.onPermalinkError).toHaveBeenCalledTimes(1);
    expect(input.onPermalinkError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'FACEBOOK_PERMALINK_FAILED: lookup exploded' }),
    );
  });

  it('resolves the photo Page post id once for the AI label and the permalink', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1' }))
      .mockResolvedValueOnce(jsonResponse({ post_id: '111_9' }))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: 'https://www.facebook.com/page/posts/9' }));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' }, aiLabel: true, onAiLabelError };
    await expect(publishFacebookMedia(image)).resolves.toEqual({
      postId: 'photo-1',
      permalink: 'https://www.facebook.com/page/posts/9',
      aiLabelApplied: true,
    });
    expect(mockFetch).toHaveBeenCalledTimes(4);
    const lookups = mockFetch.mock.calls.filter(([url]) => new URL(String(url)).searchParams.get('fields') === 'post_id');
    expect(lookups).toHaveLength(1);
    expect(call(2).url.toString()).toBe('https://graph.facebook.com/v27.0/111_9');
    expect(call(3).url.pathname).toBe('/v23.0/111_9');
    expect(call(3).url.searchParams.get('fields')).toBe('permalink_url');
    expect(onAiLabelError).not.toHaveBeenCalled();
    expect(input.onPermalinkError).not.toHaveBeenCalled();
  });

  it('shares a failed photo post id lookup between the AI label and permalink reports without classifying it unsupported', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1' }))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'lookup exploded' } }, 500));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' }, aiLabel: true, onAiLabelError };
    await expect(publishFacebookMedia(image)).resolves.toEqual({ postId: 'photo-1', permalink: null, aiLabelApplied: false });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(onAiLabelError).toHaveBeenCalledTimes(1);
    expect(onAiLabelError.mock.calls[0][0]).toMatchObject({ message: 'FACEBOOK_AI_LABEL_LOOKUP_FAILED: lookup exploded' });
    expect(isUnsupportedFacebookAiLabelError(onAiLabelError.mock.calls[0][0])).toBe(false);
    expect(input.onPermalinkError).toHaveBeenCalledTimes(1);
    expect(input.onPermalinkError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'FACEBOOK_AI_LABEL_LOOKUP_FAILED: lookup exploded' }),
    );
  });

  it('reports both channels and issues no edit or permalink read when a photo has no Page post id', async () => {
    const onAiLabelError = vi.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'photo-1' }))
      .mockResolvedValueOnce(jsonResponse({}));
    const image = { ...input, media: { kind: 'image' as const, url: 'https://s.example/i.png' }, aiLabel: true, onAiLabelError };
    await expect(publishFacebookMedia(image)).resolves.toEqual({ postId: 'photo-1', permalink: null, aiLabelApplied: false });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(onAiLabelError).toHaveBeenCalledTimes(1);
    expect(isUnsupportedFacebookAiLabelError(onAiLabelError.mock.calls[0][0])).toBe(true);
    expect(input.onPermalinkError).toHaveBeenCalledTimes(1);
    expect(input.onPermalinkError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'FACEBOOK_PERMALINK_FAILED: Meta returned no Page post id for this photo' }),
    );
  });

  it('still reads a video permalink from the video id when the publish carries a post_id', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'vid-1', post_id: '111_99' }))
      .mockResolvedValueOnce(jsonResponse({ permalink_url: '/111/videos/vid-1/' }));
    await expect(publishFacebookMedia(input)).resolves.toEqual({
      postId: 'vid-1',
      permalink: 'https://www.facebook.com/111/videos/vid-1/',
      aiLabelApplied: false,
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(call(1).url.pathname).toBe('/v23.0/vid-1');
    expect(call(1).url.searchParams.get('fields')).toBe('permalink_url');
    expect(input.onPermalinkError).not.toHaveBeenCalled();
  });

  it('keeps a published video successful when the permalink read fails', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: 'vid-1' })).mockResolvedValueOnce(jsonResponse({ error: { message: 'nope' } }, 500));
    await expect(publishFacebookMedia(input)).resolves.toEqual({ postId: 'vid-1', permalink: null, aiLabelApplied: false });
    expect(input.onPermalinkError).toHaveBeenCalledWith(expect.objectContaining({ message: 'FACEBOOK_PERMALINK_FAILED: nope' }));
  });

  it('returns a null permalink when Graph has none', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: 'vid-1' })).mockResolvedValueOnce(jsonResponse({}));
    await expect(publishFacebookMedia(input)).resolves.toEqual({ postId: 'vid-1', permalink: null, aiLabelApplied: false });
  });

  it('throws when the publish is rejected or returns no id', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: { message: 'no permission' } }, 403));
    await expect(publishFacebookMedia(input)).rejects.toThrow('FACEBOOK_PUBLISH_FAILED: no permission');
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true }));
    await expect(publishFacebookMedia(input)).rejects.toThrow('FACEBOOK_PUBLISH_FAILED: missing id');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('keeps the Meta provider code when a dead token answers 400 + code 190', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: 190,
            message: 'Error validating access token: The session has been invalidated.',
            type: 'OAuthException',
          },
        },
        400,
      ),
    );
    const error = await publishFacebookMedia(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FacebookError);
    expect((error as FacebookError).statusCode).toBe(400);
    expect((error as FacebookError).providerCode).toBe(190);
    expect((error as FacebookError).message).toContain('Error validating access token');
  });
});

describe('getFacebookVideoInsights', () => {
  it('reads views from video_insights and like/comment totals from the summaries', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ data: [{ name: 'total_video_views', values: [{ value: 120 }] }, { name: 'bad', values: [] }, 'junk'] }))
      .mockResolvedValueOnce(jsonResponse({ likes: { summary: { total_count: 9 } }, comments: { summary: { total_count: 2 } } }));

    await expect(getFacebookVideoInsights('ptok', 'vid-1')).resolves.toEqual({ total_video_views: 120, likes: 9, comments: 2 });
    expect(call(0).url.pathname).toBe('/v23.0/vid-1/video_insights');
    expect(call(0).url.searchParams.has('metric')).toBe(false);
    expect(authHeader(call(0).init)).toBe('Bearer ptok');
    expect(call(1).url.searchParams.get('fields')).toBe('likes.summary(true).limit(0),comments.summary(true).limit(0)');
  });

  it('reads the plays of a Reel and skips its non-numeric metrics', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ data: [
        { name: 'blue_reels_play_count', values: [{ value: 500 }] },
        { name: 'fb_reels_total_plays', values: [{ value: 527 }] },
        { name: 'post_video_likes_by_reaction_type', values: [{ value: { REACTION_LIKE: 2 } }] },
      ] }))
      .mockResolvedValueOnce(jsonResponse({ likes: { summary: { total_count: 2 } } }));
    await expect(getFacebookVideoInsights('ptok', 'reel-1')).resolves.toEqual({
      blue_reels_play_count: 500, fb_reels_total_plays: 527, likes: 2,
    });
  });

  it('leaves out counters Graph does not report', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] })).mockResolvedValueOnce(jsonResponse({ likes: { summary: {} } }));
    await expect(getFacebookVideoInsights('ptok', 'vid-1')).resolves.toEqual({});
  });

  it('throws on an HTTP error so the collector retries on the next run', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: { message: 'rate limited' } }, 429));
    await expect(getFacebookVideoInsights('ptok', 'vid-1')).rejects.toThrow('FACEBOOK_INSIGHTS_FAILED: rate limited');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('still returns likes and comments when video_insights does not exist for the post', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ error: { message: '(#100) Tried accessing nonexisting field (video_insights) on node type (Video)', code: 100 } }, 400))
      .mockResolvedValueOnce(jsonResponse({ likes: { summary: { total_count: 9 } }, comments: { summary: { total_count: 2 } } }));
    await expect(getFacebookVideoInsights('ptok', 'vid-1')).resolves.toEqual({ likes: 9, comments: 2 });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('still returns likes and comments when read_insights permission is missing', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ error: { message: '(#200) read_insights permission missing', code: 200 } }, 400))
      .mockResolvedValueOnce(jsonResponse({ likes: { summary: { total_count: 4 } }, comments: { summary: { total_count: 1 } } }));
    await expect(getFacebookVideoInsights('ptok', 'vid-1')).resolves.toEqual({ likes: 4, comments: 1 });
  });

  it('throws the summary failure when views are permanently unavailable and summaries fail transiently', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ error: { message: '(#200) read_insights permission missing', code: 200 } }, 400))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'rate limited' } }, 429));
    await expect(getFacebookVideoInsights('ptok', 'vid-1')).rejects.toThrow('FACEBOOK_INSIGHTS_FAILED: rate limited');
  });
});
