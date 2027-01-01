import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const h = vi.hoisted(() => ({
  applyRateLimit: vi.fn(async (): Promise<Response | null> => null),
  sessionUser: vi.fn(),
  requireSupabaseSession: vi.fn(),
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })),
  buildBloggerAuthorizationUrl: vi.fn(() => 'https://accounts.google.com/o/oauth2/v2/auth?state=s'),
  exchangeBloggerCode: vi.fn(),
  fetchBloggerUserBlogs: vi.fn(),
  fetchBloggerBlogInfo: vi.fn(),
  fetchBloggerAvatarUrl: vi.fn(),
  storeBloggerPendingSelection: vi.fn(async (_client: unknown, _pending: { blogs: unknown[] }) => undefined),
  readBloggerPendingBlogs: vi.fn(),
  readBloggerPendingSelection: vi.fn(),
  consumeBloggerPendingState: vi.fn(async () => true),
  createBloggerPendingState: vi.fn(() => ({ state: 'pending-state', nonce: 'pending-nonce' })),
  readSocialCallback: vi.fn(),
  upsertSocialAccount: vi.fn(),
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: h.applyRateLimit,
  RATE_LIMITS: { bloggerOAuthStart: {}, bloggerBlogs: {}, bloggerSelect: {} },
}));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(), attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/oauth/session-user', () => ({ sessionUserId: h.sessionUser }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: h.createSupabaseServiceClient }));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: vi.fn(() => 'log-1'), logOAuthError: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: h.reportProfileFetched,
  reportProfileFetchFailed: h.reportProfileFetchFailed,
}));
vi.mock('@/lib/oauth/social-callback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/oauth/social-callback')>()),
  readSocialCallback: h.readSocialCallback,
}));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: h.requireSupabaseSession }));
vi.mock('@/lib/blogger', () => ({
  buildBloggerAuthorizationUrl: h.buildBloggerAuthorizationUrl,
  exchangeBloggerCode: h.exchangeBloggerCode,
  fetchBloggerUserBlogs: h.fetchBloggerUserBlogs,
  fetchBloggerBlogInfo: h.fetchBloggerBlogInfo,
  fetchBloggerAvatarUrl: h.fetchBloggerAvatarUrl,
}));
vi.mock('@/lib/blogger-pending', () => ({
  createBloggerPendingState: h.createBloggerPendingState,
  storeBloggerPendingSelection: h.storeBloggerPendingSelection,
  readBloggerPendingBlogs: h.readBloggerPendingBlogs,
  readBloggerPendingSelection: h.readBloggerPendingSelection,
  consumeBloggerPendingState: h.consumeBloggerPendingState,
}));
vi.mock('@/lib/oauth-connect', () => ({
  hashOAuthState: (state: string) => `hash-${state}`,
}));
vi.mock('@/lib/social-accounts', () => ({ upsertSocialAccount: h.upsertSocialAccount }));
vi.mock('@/lib/oauth-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/oauth-utils')>();
  return {
    ...actual,
    oauthRedirectEnvName: vi.fn(() => 'REDIRECT_URI'),
    resolveOAuthRedirectUri: vi.fn(() => 'https://app.example/api/blogger-connect/callback'),
    setOAuthNonceCookie: vi.fn(),
    clearOAuthNonceCookie: vi.fn(),
    oauthPopupResponse: (type: string, data: unknown) => Response.json({ type, data }),
  };
});

import { BloggerError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { GET as startGET } from '@/app/api/blogger-connect/start/route';
import { GET as callbackGET } from '@/app/api/blogger-connect/callback/route';
import { GET as blogsGET } from '@/app/api/blogger-connect/blogs/route';
import { POST as selectPOST } from '@/app/api/blogger-connect/select/route';
import { clearOAuthNonceCookie, setOAuthNonceCookie } from '@/lib/oauth-utils';

const AUTH = { auth: { userId: 'user-1' }, error: null };
const UNAUTH = { auth: null, error: NextResponse.json({ error: 'Authentication required.' }, { status: 401 }) };

const BLOG = {
  id: '101',
  name: 'My Blog',
  url: 'https://myblog.blogspot.com/',
  customDomain: 'blog.example.com',
  avatarUrl: 'https://blogger.googleusercontent.com/a.png',
};
const BLOG_WITHOUT_AVATAR = { ...BLOG, avatarUrl: null };
const TOKEN = {
  accessToken: 'secret-access-token',
  refreshToken: 'secret-refresh-token',
  expiresInSeconds: 3600,
  tokenType: 'Bearer',
  scope: 'https://www.googleapis.com/auth/blogger',
  expiresAt: new Date('2026-12-21T13:00:00Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
  h.applyRateLimit.mockResolvedValue(null);
  h.sessionUser.mockResolvedValue('user-1');
  h.requireSupabaseSession.mockResolvedValue(AUTH);
  h.readSocialCallback.mockResolvedValue({
    ok: true,
    code: 'auth-code',
    userId: 'user-1',
    redirectUri: 'https://app.example/api/blogger-connect/callback',
  });
  h.exchangeBloggerCode.mockResolvedValue(TOKEN);
  h.fetchBloggerUserBlogs.mockResolvedValue([BLOG]);
  h.fetchBloggerBlogInfo.mockResolvedValue(BLOG);
  h.readBloggerPendingBlogs.mockResolvedValue([BLOG]);
  h.readBloggerPendingSelection.mockResolvedValue({
    tokens: {
      access_token: 'secret-access-token',
      refresh_token: 'secret-refresh-token',
      token_type: 'Bearer',
      scope: 'https://www.googleapis.com/auth/blogger',
      expiry_date: TOKEN.expiresAt.getTime(),
    },
    blogs: [BLOG],
  });
  h.upsertSocialAccount.mockResolvedValue({
    id: 'row-1',
    provider: 'blogger',
    providerAccountId: '101',
    accountName: 'My Blog',
  });
});

describe('GET /api/blogger-connect/start', () => {
  const START = 'https://app.example/api/blogger-connect/start';

  it('returns the Google authorization URL and sets the OAuth nonce cookie', async () => {
    vi.stubEnv('BLOGGER_CLIENT_ID', 'bg-id');
    vi.stubEnv('BLOGGER_CLIENT_SECRET', 'bg-secret');
    const res = await startGET(new NextRequest(START));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      success: true,
      auth_url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s',
    });
    expect(h.buildBloggerAuthorizationUrl).toHaveBeenCalledWith(expect.any(String), 'https://app.example/api/blogger-connect/callback');
    expect(setOAuthNonceCookie).toHaveBeenCalledWith(expect.anything(), expect.any(String), 'user-1');
    vi.unstubAllEnvs();
  });

  it('requires a session and warns when Blogger is not configured', async () => {
    vi.stubEnv('BLOGGER_CLIENT_ID', 'bg-id');
    vi.stubEnv('BLOGGER_CLIENT_SECRET', 'bg-secret');
    h.sessionUser.mockResolvedValueOnce(null);
    expect((await startGET(new NextRequest(START))).status).toBe(401);
    vi.stubEnv('BLOGGER_CLIENT_ID', undefined);
    const res = await startGET(new NextRequest(START));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; code: string; provider: string };
    expect(body.error).toBe('Blogger is not configured on this server yet.');
    expect(body.code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(body.provider).toBe('blogger');
    vi.unstubAllEnvs();
  });

  it('honors rate limiting', async () => {
    h.applyRateLimit.mockResolvedValueOnce(NextResponse.json({ error: 'rate' }, { status: 429 }));
    expect((await startGET(new NextRequest(START))).status).toBe(429);
  });
});

describe('GET /api/blogger-connect/callback', () => {
  const CALLBACK = 'https://app.example/api/blogger-connect/callback';

  it('exchanges the code, lists all blogs, stores an encrypted pending selection and redirects to the picker with no tokens in the URL', async () => {
    const res = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=original-state`));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.pathname).toBe('/accounts/connect/blogger');
    expect(location.searchParams.get('state')).toBe('pending-state');
    expect(location.searchParams.get('flow')).toBe('hash-original-state');
    expect(res.headers.get('location')).not.toContain('secret-access-token');
    expect(res.headers.get('location')).not.toContain('secret-refresh-token');
    expect(h.exchangeBloggerCode).toHaveBeenCalledWith('auth-code', 'https://app.example/api/blogger-connect/callback');
    expect(h.fetchBloggerUserBlogs).toHaveBeenCalledWith('secret-access-token');
    expect(h.storeBloggerPendingSelection).toHaveBeenCalledWith(expect.anything(), {
      userId: 'user-1',
      state: 'pending-state',
      nonce: 'pending-nonce',
      redirectUri: 'https://app.example/api/blogger-connect/callback',
      token: TOKEN,
      blogs: [BLOG],
    });
    expect(clearOAuthNonceCookie).toHaveBeenCalledWith(expect.anything());
  });

  it('overlays the account avatar on blogs that lack one and tolerates an avatar lookup failure', async () => {
    h.fetchBloggerUserBlogs.mockResolvedValueOnce([BLOG_WITHOUT_AVATAR]);
    h.fetchBloggerAvatarUrl.mockResolvedValueOnce('https://blogger.googleusercontent.com/account.png');
    expect((await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).status).toBe(307);
    expect(h.storeBloggerPendingSelection.mock.calls[0]![1].blogs).toEqual([
      { ...BLOG_WITHOUT_AVATAR, avatarUrl: 'https://blogger.googleusercontent.com/account.png' },
    ]);

    vi.clearAllMocks();
    h.readSocialCallback.mockResolvedValue({
      ok: true,
      code: 'auth-code',
      userId: 'user-1',
      redirectUri: 'https://app.example/cb',
    });
    h.exchangeBloggerCode.mockResolvedValue(TOKEN);
    h.fetchBloggerUserBlogs.mockResolvedValue([BLOG_WITHOUT_AVATAR]);
    h.fetchBloggerAvatarUrl.mockRejectedValue(new Error('users/self down'));
    expect((await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).status).toBe(307);
    expect(h.storeBloggerPendingSelection.mock.calls[0]![1].blogs).toEqual([BLOG_WITHOUT_AVATAR]);
  });

  it('returns an actionable error popup for a user with zero blogs', async () => {
    h.fetchBloggerUserBlogs.mockRejectedValueOnce(
      new BloggerError('no_blogs', 'This Google account has no Blogger blogs. Create a blog at blogger.com first.', 404),
    );
    const res = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`));
    await expect(res.json()).resolves.toMatchObject({
      type: 'blogger-oauth-error',
      data: { code: 'BLOGGER_NO_BLOGS' },
    });
    expect(h.storeBloggerPendingSelection).not.toHaveBeenCalled();
  });

  it('returns error popups and reports failures for denied auth, token exchange and pending store failures', async () => {
    h.readSocialCallback.mockResolvedValueOnce({ ok: false, error: 'denied' });
    await expect((await callbackGET(new NextRequest(`${CALLBACK}?error=access_denied`))).json()).resolves.toMatchObject({
      type: 'blogger-oauth-error',
      data: { code: 'BLOGGER_AUTHORIZATION_FAILED' },
    });
    expect(h.exchangeBloggerCode).not.toHaveBeenCalled();

    h.exchangeBloggerCode.mockRejectedValueOnce(new BloggerError('invalid_client', 'misconfigured', 502));
    await expect((await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json()).resolves.toMatchObject({
      type: 'blogger-oauth-error',
      data: { code: 'BLOGGER_AUTHORIZATION_FAILED' },
    });
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith(
      'blogger',
      'connect',
      expect.any(BloggerError),
      'user-1',
    );

    h.fetchBloggerUserBlogs.mockRejectedValueOnce(new Error('listing down'));
    await expect((await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json()).resolves.toMatchObject({
      type: 'blogger-oauth-error',
      data: { code: 'BLOGGER_CONNECT_FAILED' },
    });

    h.storeBloggerPendingSelection.mockRejectedValueOnce(new Error('db down'));
    await expect((await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json()).resolves.toMatchObject({
      type: 'blogger-oauth-error',
      data: { code: 'BLOGGER_CONNECT_FAILED' },
    });
    expect(h.reportProfileFetchFailed).toHaveBeenCalledTimes(3);
  });

  it('warns with the permission to tick when consent omits the Blogger scope', async () => {
    const failure = new BloggerError(
      'insufficient_permissions',
      'Google did not grant the Blogger permission. Connect again and tick the Blogger permission box.',
      403,
      { detail: 'granted_scopes=https://www.googleapis.com/auth/userinfo.email' },
    );
    h.exchangeBloggerCode.mockRejectedValueOnce(failure);
    const res = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`));
    await expect(res.json()).resolves.toMatchObject({
      type: 'blogger-oauth-error',
      data: {
        code: 'BLOGGER_SCOPE_NOT_GRANTED',
        error: expect.stringContaining('tick the Blogger permission'),
      },
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[blogger-connect/callback] Blogger permission not granted', {
      user_id: 'user-1',
      grantedScopes: ['https://www.googleapis.com/auth/userinfo.email'],
    });
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith('blogger', 'connect', failure, 'user-1');
    expect(h.storeBloggerPendingSelection).not.toHaveBeenCalled();
  });

  it('fails before exchanging the code or storing pending state when the flow has no redirect uri', async () => {
    h.readSocialCallback.mockResolvedValueOnce({ ok: true, code: 'auth-code', userId: 'user-1' });
    await expect((await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json()).resolves.toMatchObject({
      type: 'blogger-oauth-error',
      data: { code: 'BLOGGER_AUTHORIZATION_FAILED' },
    });
    expect(h.exchangeBloggerCode).not.toHaveBeenCalled();
    expect(h.fetchBloggerUserBlogs).not.toHaveBeenCalled();
    expect(h.reportProfileFetchFailed).not.toHaveBeenCalled();
    expect(h.storeBloggerPendingSelection).not.toHaveBeenCalled();
  });
});

describe('GET /api/blogger-connect/blogs', () => {
  const BLOGS = 'https://app.example/api/blogger-connect/blogs?state=pending-state';

  it('lists the pending blogs for the authenticated user', async () => {
    const res = await blogsGET(new NextRequest(BLOGS));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      success: true,
      blogs: [
        {
          blogId: '101',
          blogName: 'My Blog',
          blogUrl: 'https://myblog.blogspot.com/',
          customDomain: 'blog.example.com',
          profilePictureUrl: 'https://blogger.googleusercontent.com/a.png',
        },
      ],
    });
    expect(h.readBloggerPendingBlogs).toHaveBeenCalledWith({ __mock: 'service' }, 'pending-state', 'user-1');
  });

  it('requires authentication and a state, and reports an expired selection with 410', async () => {
    h.requireSupabaseSession.mockResolvedValueOnce(UNAUTH);
    expect((await blogsGET(new NextRequest(BLOGS))).status).toBe(401);
    expect((await blogsGET(new NextRequest('https://app.example/api/blogger-connect/blogs'))).status).toBe(400);
    h.readBloggerPendingBlogs.mockResolvedValueOnce(null);
    const expired = await blogsGET(new NextRequest(BLOGS));
    expect(expired.status).toBe(410);
    await expect(expired.json()).resolves.toMatchObject({ code: 'BLOGGER_BLOG_SELECTION_EXPIRED' });
  });

  it('honors rate limiting and returns 500 when the store throws', async () => {
    h.applyRateLimit.mockResolvedValueOnce(NextResponse.json({ error: 'rate' }, { status: 429 }));
    expect((await blogsGET(new NextRequest(BLOGS))).status).toBe(429);
    h.readBloggerPendingBlogs.mockRejectedValueOnce(new Error('db down'));
    expect((await blogsGET(new NextRequest(BLOGS))).status).toBe(500);
  });
});

describe('POST /api/blogger-connect/select', () => {
  const URL = 'https://app.example/api/blogger-connect/select';
  function request(body: unknown): NextRequest {
    return new NextRequest(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('validates the selected blog, consumes the pending state, stores the encrypted account and returns no tokens', async () => {
    const res = await selectPOST(request({ state: 'pending-state', blogId: '101' }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      success: true,
      account: {
        provider: 'blogger',
        recordId: 'row-1',
        providerAccountId: '101',
        accountName: 'My Blog',
        blogUrl: 'https://myblog.blogspot.com/',
        customDomain: 'blog.example.com',
        profilePictureUrl: 'https://blogger.googleusercontent.com/a.png',
        connectedAt: expect.any(Number),
        lastUsed: expect.any(Number),
      },
    });
    expect(JSON.stringify(body)).not.toContain('secret-access-token');
    expect(JSON.stringify(body)).not.toContain('secret-refresh-token');
    expect(h.fetchBloggerBlogInfo).toHaveBeenCalledWith('101', 'secret-access-token');
    expect(h.consumeBloggerPendingState).toHaveBeenCalledWith({ __mock: 'service' }, 'pending-state', 'user-1');
    expect(h.upsertSocialAccount).toHaveBeenCalledWith(expect.anything(), {
      userId: 'user-1',
      provider: 'blogger',
      providerAccountId: '101',
      accountName: 'My Blog',
      accountMetadata: {
        blogId: '101',
        blogName: 'My Blog',
        blogUrl: 'https://myblog.blogspot.com/',
        customDomain: 'blog.example.com',
        profilePictureUrl: 'https://blogger.googleusercontent.com/a.png',
        profileSyncedAt: expect.any(String),
      },
      tokens: {
        access_token: 'secret-access-token',
        refresh_token: 'secret-refresh-token',
        token_type: 'Bearer',
        scope: 'https://www.googleapis.com/auth/blogger',
        expiry_date: TOKEN.expiresAt.getTime(),
      },
      tokenExpiresAt: TOKEN.expiresAt,
    });
    expect(h.reportProfileFetched).toHaveBeenCalledWith('blogger', 'connect', {
      accountName: 'My Blog',
      pictureUrl: 'https://blogger.googleusercontent.com/a.png',
    });
  });

  it('rejects malformed bodies with zod field errors and requires auth', async () => {
    const missing = await selectPOST(request({ state: 's' }));
    expect(missing.status).toBe(400);
    await expect(missing.json()).resolves.toMatchObject({ code: 'VALIDATION_FAILED', field: 'blogId' });
    const extra = await selectPOST(request({ state: 's', blogId: '101', extra: true }));
    expect(extra.status).toBe(400);
    const notJson = new NextRequest(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'nope{' });
    expect((await selectPOST(notJson)).status).toBe(400);

    h.requireSupabaseSession.mockResolvedValueOnce(UNAUTH);
    expect((await selectPOST(request({ state: 's', blogId: '101' }))).status).toBe(401);
  });

  it('returns 410 when the pending selection expired, 404 when the blog is not offered, and 410 when consumption races', async () => {
    h.readBloggerPendingSelection.mockResolvedValueOnce(null);
    const expired = await selectPOST(request({ state: 's', blogId: '101' }));
    expect(expired.status).toBe(410);
    await expect(expired.json()).resolves.toMatchObject({ code: 'BLOGGER_BLOG_SELECTION_EXPIRED' });

    const notOffered = await selectPOST(request({ state: 's', blogId: '999' }));
    expect(notOffered.status).toBe(404);
    await expect(notOffered.json()).resolves.toMatchObject({ code: 'BLOGGER_BLOG_NOT_AVAILABLE' });
    expect(h.fetchBloggerBlogInfo).not.toHaveBeenCalled();

    h.consumeBloggerPendingState.mockResolvedValueOnce(false);
    const raced = await selectPOST(request({ state: 's', blogId: '101' }));
    expect(raced.status).toBe(410);
    expect(h.upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('reports a 502 when Google rejects the blog validation, and 500 on unexpected failures without emailing on a server misconfig', async () => {
    h.fetchBloggerBlogInfo.mockRejectedValueOnce(new BloggerError('not_found', 'gone', 404));
    const validation = await selectPOST(request({ state: 's', blogId: '101' }));
    expect(validation.status).toBe(502);
    await expect(validation.json()).resolves.toMatchObject({ code: 'BLOGGER_BLOG_CONNECT_FAILED' });
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith(
      'blogger',
      'connect',
      expect.any(BloggerError),
      'user-1',
    );

    h.consumeBloggerPendingState.mockRejectedValueOnce(new Error('db down'));
    expect((await selectPOST(request({ state: 's', blogId: '101' }))).status).toBe(500);

    h.consumeBloggerPendingState.mockRejectedValueOnce(new BloggerError('invalid_client', 'misconfig', 502));
    expect((await selectPOST(request({ state: 's', blogId: '101' }))).status).toBe(500);
    expect(h.reportProfileFetchFailed).toHaveBeenCalledTimes(2);
  });

  it('honors rate limiting', async () => {
    h.applyRateLimit.mockResolvedValueOnce(NextResponse.json({ error: 'rate' }, { status: 429 }));
    expect((await selectPOST(request({ state: 's', blogId: '101' }))).status).toBe(429);
  });
});
