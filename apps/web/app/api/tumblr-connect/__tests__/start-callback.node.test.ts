import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const h = vi.hoisted(() => ({
  sessionUserId: vi.fn(),
  readSocialCallback: vi.fn(),
  applyRateLimit: vi.fn(),
  exchangeTumblrCode: vi.fn(),
  fetchTumblrUserBlogs: vi.fn(),
  createTumblrPendingState: vi.fn(),
  storeTumblrPendingSelection: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
  createSupabaseServiceClient: vi.fn(() => ({ __service: 'tumblr' })),
  logger: {
    generateLogId: vi.fn(() => 'log-1'),
    logOAuthError: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/lib/oauth/session-user', () => ({ sessionUserId: h.sessionUserId }));
vi.mock('@/lib/oauth/social-callback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/oauth/social-callback')>()),
  readSocialCallback: h.readSocialCallback,
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: h.applyRateLimit };
});
vi.mock('@/lib/oauth-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/oauth-utils')>();
  return {
    ...actual,
    oauthPopupResponse: (type: string, data: Record<string, unknown>) =>
      NextResponse.json({ popup: type, ...data }),
  };
});
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
  attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: h.logger }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: h.createSupabaseServiceClient,
}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetchFailed: h.reportProfileFetchFailed,
}));
vi.mock('@/lib/tumblr', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tumblr')>();
  return {
    ...actual,
    exchangeTumblrCode: h.exchangeTumblrCode,
    fetchTumblrUserBlogs: h.fetchTumblrUserBlogs,
  };
});
vi.mock('@/lib/tumblr-pending', () => ({
  createTumblrPendingState: h.createTumblrPendingState,
  storeTumblrPendingSelection: h.storeTumblrPendingSelection,
}));

import { GET as startGET } from '@/app/api/tumblr-connect/start/route';
import { GET as callbackGET } from '@/app/api/tumblr-connect/callback/route';
import { hashOAuthState } from '@/lib/oauth-connect';
import { decodeOAuthState } from '@/lib/oauth-utils';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { RATE_LIMITS } from '@/lib/rate-limit';

const USER_ID = 'user-uuid-1';
const REDIRECT = 'https://post-engineer.com/api/tumblr-connect/callback';
const LOCAL_REDIRECT = 'http://localhost:3434/api/tumblr-connect/callback';

const TOKEN = {
  accessToken: 'tumblr-access',
  refreshToken: 'tumblr-refresh',
  expiresInSeconds: 2520,
  tokenType: 'bearer',
  scope: 'basic write offline_access',
  expiresAt: new Date('2026-12-20T12:42:00.000Z'),
};

const BLOGS = [
  {
    identifier: 'blog-uuid-1',
    uuid: 'blog-uuid-1',
    name: 'alpha',
    title: 'Alpha Blog',
    url: 'https://alpha.tumblr.com',
    avatarUrl: 'https://64.media.tumblr.com/avatar.jpg',
  },
];

function popupError(code: string): Record<string, unknown> {
  return { popup: 'tumblr-oauth-error', error: errorMessage(code as never), code };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('TUMBLR_CLIENT_ID', 'tumblr-client-id');
  vi.stubEnv('TUMBLR_CLIENT_SECRET', 'tumblr-client-secret');
  vi.stubEnv('TUMBLR_REDIRECT_URI', REDIRECT);
  vi.stubEnv('TUMBLR_REDIRECT_URI_LOCAL', LOCAL_REDIRECT);
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
  h.applyRateLimit.mockResolvedValue(null);
  h.sessionUserId.mockResolvedValue(USER_ID);
  h.createTumblrPendingState.mockReturnValue({ state: 'pending-state-1', nonce: 'pending-nonce-1' });
  h.storeTumblrPendingSelection.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/tumblr-connect/start', () => {
  it('returns 429 when the Tumblr start rate limit is exhausted', async () => {
    h.applyRateLimit.mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests' }, { status: 429 }),
    );
    const res = await startGET(new NextRequest('http://localhost/api/tumblr-connect/start'));
    expect(res.status).toBe(429);
    expect(h.applyRateLimit).toHaveBeenCalledWith(expect.anything(), RATE_LIMITS.tumblrOAuthStart);
    expect(h.sessionUserId).not.toHaveBeenCalled();
  });

  it('returns 409 warning when Tumblr is not configured', async () => {
    vi.stubEnv('TUMBLR_CLIENT_ID', '');
    const res = await startGET(new NextRequest('http://localhost/api/tumblr-connect/start'));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { success: boolean; error: string; code: string; provider: string };
    expect(body.success).toBe(false);
    expect(body.error).toBe('Tumblr is not configured on this server yet.');
    expect(body.code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(body.provider).toBe('tumblr');
    expect(h.logger.logOAuthError).not.toHaveBeenCalled();
    expect(h.sessionUserId).toHaveBeenCalled();
  });

  it('returns 401 without a session', async () => {
    h.sessionUserId.mockResolvedValueOnce(null);
    const res = await startGET(new NextRequest('http://localhost/api/tumblr-connect/start'));
    expect(res.status).toBe(401);
    const body = (await res.json()) as { success: boolean; error: string };
    expect(body.success).toBe(false);
    expect(body.error).toContain('Authentication required');
  });

  it('returns the Tumblr authorize URL with scopes, state, local redirect and nonce cookie', async () => {
    const res = await startGET(new NextRequest('http://localhost/api/tumblr-connect/start'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; auth_url: string };
    expect(body.success).toBe(true);
    const url = new URL(body.auth_url);
    expect(url.origin + url.pathname).toBe('https://www.tumblr.com/oauth2/authorize');
    expect(url.searchParams.get('client_id')).toBe('tumblr-client-id');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('basic write offline_access');
    expect(url.searchParams.get('redirect_uri')).toBe(LOCAL_REDIRECT);
    const state = url.searchParams.get('state');
    expect(state).toBeTruthy();
    const decoded = decodeOAuthState(state);
    expect(decoded).toMatchObject({ provider: 'tumblr', redirectUri: LOCAL_REDIRECT });
    const cookieValue = (res as NextResponse).cookies.get('oauth_state_nonce')?.value ?? '';
    expect(cookieValue.split('.')).toHaveLength(3);
    expect(cookieValue.startsWith(`${USER_ID}.${decoded?.nonce}.`)).toBe(true);
  });
});

describe('GET /api/tumblr-connect/callback', () => {
  it('returns an authorization error popup when the callback is rejected', async () => {
    h.readSocialCallback.mockResolvedValueOnce({ ok: false, error: 'denied' });
    const res = await callbackGET(
      new NextRequest('http://localhost/api/tumblr-connect/callback?error=access_denied'),
    );
    expect(h.readSocialCallback).toHaveBeenCalledWith(
      expect.anything(),
      'tumblr',
      errorMessage(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED),
    );
    expect(await res.json()).toEqual(popupError(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED));
  });

  it('returns an authorization error popup and reports when token exchange fails', async () => {
    h.readSocialCallback.mockResolvedValueOnce({
      ok: true,
      code: 'code-1',
      userId: USER_ID,
      redirectUri: REDIRECT,
    });
    const failure = new Error('token exchange down');
    h.exchangeTumblrCode.mockRejectedValueOnce(failure);
    const res = await callbackGET(
      new NextRequest('http://localhost/api/tumblr-connect/callback?code=code-1&state=orig'),
    );
    expect(await res.json()).toEqual(popupError(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED));
    expect(h.exchangeTumblrCode).toHaveBeenCalledWith('code-1', REDIRECT);
    expect(h.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('token exchange failed'),
      failure,
    );
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith('tumblr', 'connect', failure, USER_ID);
    expect(h.storeTumblrPendingSelection).not.toHaveBeenCalled();
  });

  it('returns a connect error popup and reports when blog listing fails', async () => {
    h.readSocialCallback.mockResolvedValueOnce({
      ok: true,
      code: 'code-1',
      userId: USER_ID,
      redirectUri: REDIRECT,
    });
    h.exchangeTumblrCode.mockResolvedValueOnce(TOKEN);
    const failure = new Error('user info down');
    h.fetchTumblrUserBlogs.mockRejectedValueOnce(failure);
    const res = await callbackGET(
      new NextRequest('http://localhost/api/tumblr-connect/callback?code=code-1&state=orig'),
    );
    expect(await res.json()).toEqual(popupError(ERROR_CODES.TUMBLR_CONNECT_FAILED));
    expect(h.fetchTumblrUserBlogs).toHaveBeenCalledWith('tumblr-access');
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith('tumblr', 'connect', failure, USER_ID);
    expect(h.storeTumblrPendingSelection).not.toHaveBeenCalled();
  });

  it('returns an authorization error popup when the resolved redirect URI is empty', async () => {
    h.readSocialCallback.mockResolvedValueOnce({
      ok: true,
      code: 'code-1',
      userId: USER_ID,
      redirectUri: '',
    });
    const res = await callbackGET(
      new NextRequest('http://localhost/api/tumblr-connect/callback?code=code-1&state=orig'),
    );
    expect(await res.json()).toEqual(popupError(ERROR_CODES.TUMBLR_AUTHORIZATION_FAILED));
    expect(h.exchangeTumblrCode).not.toHaveBeenCalled();
    expect(h.fetchTumblrUserBlogs).not.toHaveBeenCalled();
    expect(h.storeTumblrPendingSelection).not.toHaveBeenCalled();
  });

  it('returns a connect error popup and reports when pending selection storage fails', async () => {
    h.readSocialCallback.mockResolvedValueOnce({
      ok: true,
      code: 'code-1',
      userId: USER_ID,
      redirectUri: REDIRECT,
    });
    h.exchangeTumblrCode.mockResolvedValueOnce(TOKEN);
    h.fetchTumblrUserBlogs.mockResolvedValueOnce(BLOGS);
    const failure = new Error('database down');
    h.storeTumblrPendingSelection.mockRejectedValueOnce(failure);
    const res = await callbackGET(
      new NextRequest('http://localhost/api/tumblr-connect/callback?code=code-1&state=orig'),
    );
    expect(await res.json()).toEqual(popupError(ERROR_CODES.TUMBLR_CONNECT_FAILED));
    expect(h.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('pending selection store failed'),
      failure,
    );
    expect(h.reportProfileFetchFailed).toHaveBeenCalledWith('tumblr', 'connect', failure, USER_ID);
  });

  it('stores the encrypted pending selection and redirects to blog selection with a hashed flow', async () => {
    h.readSocialCallback.mockResolvedValueOnce({
      ok: true,
      code: 'code-1',
      userId: USER_ID,
      redirectUri: REDIRECT,
    });
    h.exchangeTumblrCode.mockResolvedValueOnce(TOKEN);
    h.fetchTumblrUserBlogs.mockResolvedValueOnce(BLOGS);
    const res = await callbackGET(
      new NextRequest(
        'http://localhost/api/tumblr-connect/callback?code=code-1&state=original-oauth-state',
      ),
    );
    expect(h.storeTumblrPendingSelection).toHaveBeenCalledWith(
      { __service: 'tumblr' },
      {
        userId: USER_ID,
        state: 'pending-state-1',
        nonce: 'pending-nonce-1',
        redirectUri: REDIRECT,
        token: TOKEN,
        blogs: BLOGS,
      },
    );
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.pathname).toBe('/accounts/connect/tumblr');
    expect(location.searchParams.get('state')).toBe('pending-state-1');
    expect(location.searchParams.get('flow')).toBe(hashOAuthState('original-oauth-state'));
    expect((res as NextResponse).cookies.get('oauth_state_nonce')?.value ?? '').toBe('');
    expect(String(res.headers.get('set-cookie'))).toContain('oauth_state_nonce=;');
  });

  it('redirects without a flow parameter when the callback carries no state', async () => {
    h.readSocialCallback.mockResolvedValueOnce({
      ok: true,
      code: 'code-1',
      userId: USER_ID,
      redirectUri: REDIRECT,
    });
    h.exchangeTumblrCode.mockResolvedValueOnce(TOKEN);
    h.fetchTumblrUserBlogs.mockResolvedValueOnce(BLOGS);
    const res = await callbackGET(
      new NextRequest('http://localhost/api/tumblr-connect/callback?code=code-1'),
    );
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.searchParams.get('state')).toBe('pending-state-1');
    expect(location.searchParams.has('flow')).toBe(false);
  });
});
