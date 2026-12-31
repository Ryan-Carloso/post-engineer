import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/rate-limit', () => ({ applyRateLimit: vi.fn(async () => null), RATE_LIMITS: { oauthStart: {} } }));
vi.mock('@/lib/api-error-reporting', () => ({ withApiErrorReporting: (_route: string, handler: unknown) => handler, markApiErrorReported: vi.fn(), attachApiErrorProperties: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })) }));
vi.mock('@/lib/logger', () => ({ logger: { generateLogId: vi.fn(() => 'log-1'), logOAuthError: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/lib/account-profile-telemetry', () => ({ reportProfileFetched: vi.fn(), reportProfileFetchFailed: vi.fn() }));
vi.mock('@/lib/oauth-connect', () => ({
  resolveOAuthCallbackAuth: vi.fn(),
  hashOAuthState: vi.fn((state: string) => `hash:${state}`),
}));
vi.mock('@/lib/social-accounts', () => ({ upsertSocialAccount: vi.fn() }));
vi.mock('@/lib/facebook', () => ({
  buildFacebookAuthorizationUrl: vi.fn(() => 'https://www.facebook.com/v23.0/dialog/oauth?x=1'),
  exchangeFacebookCodeForToken: vi.fn(),
  fetchFacebookPages: vi.fn(),
}));
vi.mock('@/lib/oauth-utils', () => ({
  createOAuthState: vi.fn(() => ({ state: 's', nonce: 'n' })),
  oauthRedirectEnvName: vi.fn(() => 'REDIRECT_URI'),
  resolveOAuthRedirectUri: vi.fn(() => 'https://app.example/cb'),
  setOAuthNonceCookie: vi.fn(),
  clearOAuthFlowCookies: vi.fn(),
  oauthPopupResponse: vi.fn((type: string, data: unknown) => Response.json({ type, data })),
}));

import { GET as startGET } from '@/app/api/facebook-auth/start/route';
import { GET as callbackGET } from '@/app/api/facebook-auth/callback/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { resolveOAuthCallbackAuth } from '@/lib/oauth-connect';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { buildFacebookAuthorizationUrl, exchangeFacebookCodeForToken, fetchFacebookPages } from '@/lib/facebook';
import { createOAuthState, resolveOAuthRedirectUri, setOAuthNonceCookie } from '@/lib/oauth-utils';
import { applyRateLimit } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { markApiErrorReported } from '@/lib/api-error-reporting';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';

const START = 'https://app.example/api/facebook-auth/start';
const CALLBACK = 'https://app.example/api/facebook-auth/callback';

const PAGES = [
  { id: '111', name: 'Page One', category: 'Media', pictureUrl: 'https://scontent.xx.fbcdn.net/1.jpg', followersCount: 5, pageAccessToken: 'ptok-111' },
  { id: '222', name: null, category: null, pictureUrl: null, followersCount: null, pageAccessToken: 'ptok-222' },
];

function session(user: { id: string } | null): void {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }) },
  } as never);
}

function ownerAuth(): void {
  vi.mocked(resolveOAuthCallbackAuth).mockResolvedValue({ ok: true, userId: 'user-1', viaMcp: false, redirectUri: 'https://app.example/cb' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('FACEBOOK_CLIENT_ID', 'fb-cid');
  vi.stubEnv('FACEBOOK_CLIENT_SECRET', 'fb-secret');
  session({ id: 'user-1' });
});

describe('GET /api/facebook-auth/start', () => {
  it('returns the authorization URL for a session and sets the nonce cookie', async () => {
    const response = await startGET(new NextRequest(START));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      message: 'Authorization URL generated',
      auth_url: 'https://www.facebook.com/v23.0/dialog/oauth?x=1',
    });
    expect(resolveOAuthRedirectUri).toHaveBeenCalledWith(expect.anything(), 'FACEBOOK_REDIRECT_URI_LOCAL', 'FACEBOOK_REDIRECT_URI');
    expect(createOAuthState).toHaveBeenCalledWith({ provider: 'facebook', redirectUri: 'https://app.example/cb' });
    expect(buildFacebookAuthorizationUrl).toHaveBeenCalledWith('s', 'https://app.example/cb');
    expect(setOAuthNonceCookie).toHaveBeenCalledWith(expect.anything(), 'n', 'user-1');
  });

  it('returns the rate limiter response before any other work', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(new Response('slow down', { status: 429 }) as never);
    const response = await startGET(new NextRequest(START));
    expect(response.status).toBe(429);
    expect(buildFacebookAuthorizationUrl).not.toHaveBeenCalled();
  });

  it('401s without a session', async () => {
    session(null);
    const response = await startGET(new NextRequest(START));
    expect(response.status).toBe(401);
    expect(buildFacebookAuthorizationUrl).not.toHaveBeenCalled();
  });

  it.each(['FACEBOOK_CLIENT_ID', 'FACEBOOK_CLIENT_SECRET'])('409s as a warning when %s is missing', async (name) => {
    vi.stubEnv(name, undefined);
    const response = await startGET(new NextRequest(START));
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: string; code: string; provider: string };
    expect(body.error).toBe('Facebook is not configured on this server yet.');
    expect(body.code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(body.provider).toBe('facebook');
    expect(logger.logOAuthError).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('409'),
      expect.objectContaining({ provider: 'facebook', missing_env_vars: [name] }),
    );
    expect(markApiErrorReported).toHaveBeenCalledWith(response);
  });

  it('returns a generic 500 and logs the detail when building the URL throws', async () => {
    vi.mocked(buildFacebookAuthorizationUrl).mockImplementationOnce(() => {
      throw new Error('FACEBOOK_ENV_MISSING: FACEBOOK_REDIRECT_URI is not defined');
    });
    const response = await startGET(new NextRequest(START));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({ success: false, error: 'Failed to generate the authorization URL.' });
    expect(logger.logOAuthError).toHaveBeenCalledWith('log-1', expect.objectContaining({ message: expect.stringContaining('FACEBOOK_REDIRECT_URI') }));
    expect(markApiErrorReported).toHaveBeenCalledWith(response);
  });
});

describe('GET /api/facebook-auth/callback', () => {
  it('persists every managed Page with its Page token, the user token as refresh credential and the real expiry', async () => {
    ownerAuth();
    vi.mocked(exchangeFacebookCodeForToken).mockResolvedValue({ accessToken: 'user-long-tok', expiresInSeconds: 5184000 });
    vi.mocked(fetchFacebookPages).mockResolvedValue(PAGES);
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

    const body = await (await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json();
    nowSpy.mockRestore();

    expect(body.type).toBe('facebook-oauth-success');
    expect(body.data.account.pages).toEqual([
      { providerAccountId: '111', accountName: 'Page One' },
      { providerAccountId: '222', accountName: null },
    ]);
    expect(exchangeFacebookCodeForToken).toHaveBeenCalledWith('c', 'https://app.example/cb');
    expect(fetchFacebookPages).toHaveBeenCalledWith('user-long-tok');
    expect(upsertSocialAccount).toHaveBeenCalledTimes(2);
    expect(vi.mocked(upsertSocialAccount).mock.calls[0][1]).toMatchObject({
      userId: 'user-1',
      provider: 'facebook',
      providerAccountId: '111',
      accountName: 'Page One',
      accountMetadata: { name: 'Page One', category: 'Media', profilePictureUrl: 'https://scontent.xx.fbcdn.net/1.jpg', followersCount: 5 },
      tokens: { access_token: 'ptok-111', refresh_token: 'user-long-tok', token_type: 'bearer', expiry_date: 1_700_000_000_000 + 5184000 * 1000 },
      tokenExpiresAt: new Date(1_700_000_000_000 + 5184000 * 1000),
    });
    expect(vi.mocked(upsertSocialAccount).mock.calls[1][1]).toMatchObject({
      providerAccountId: '222',
      accountName: null,
      tokens: { access_token: 'ptok-222' },
    });
    expect(vi.mocked(upsertSocialAccount).mock.calls[1][1].accountMetadata).toHaveProperty('followersCount', undefined);
    expect(reportProfileFetched).toHaveBeenCalledTimes(2);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('user-long-tok');
    expect(serialized).not.toContain('ptok-');
  });

  it('defers a key-started link to the owner confirmation page and saves no Page yet (#1453)', async () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => ({ insert: vi.fn(async () => ({ error: null })) }),
    } as never);
    vi.mocked(resolveOAuthCallbackAuth).mockResolvedValue({ ok: true, userId: 'user-1', viaMcp: true, redirectUri: 'https://app.example/cb' });
    vi.mocked(exchangeFacebookCodeForToken).mockResolvedValue({ accessToken: 'user-long-tok', expiresInSeconds: 5184000 });
    vi.mocked(fetchFacebookPages).mockResolvedValue(PAGES);

    const response = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`));

    expect(response.status).toBe(307);
    expect(response.headers.get('location') ?? '').toContain('/accounts/connect/confirm?state=');
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('stores a null expiry and no expiry_date when the user token never expires', async () => {
    ownerAuth();
    vi.mocked(exchangeFacebookCodeForToken).mockResolvedValue({ accessToken: 'user-long-tok', expiresInSeconds: null });
    vi.mocked(fetchFacebookPages).mockResolvedValue([PAGES[0]]);

    const body = await (await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json();

    expect(body.type).toBe('facebook-oauth-success');
    expect(upsertSocialAccount).toHaveBeenCalledTimes(1);
    const input = vi.mocked(upsertSocialAccount).mock.calls[0][1];
    expect(input.tokenExpiresAt).toBeNull();
    expect(input.tokens).toEqual({
      access_token: 'ptok-111',
      refresh_token: 'user-long-tok',
      token_type: 'bearer',
    });
    expect('expiry_date' in input.tokens).toBe(false);
  });

  it('reports an account that manages no Page instead of connecting nothing silently', async () => {
    ownerAuth();
    vi.mocked(exchangeFacebookCodeForToken).mockResolvedValue({ accessToken: 'user-long-tok', expiresInSeconds: 5184000 });
    vi.mocked(fetchFacebookPages).mockResolvedValue([]);
    const body = await (await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json();
    expect(body.type).toBe('facebook-oauth-error');
    expect(body.data.error).toContain('No Facebook Pages');
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'facebook',
      'connect',
      expect.objectContaining({ message: 'FACEBOOK_NO_PAGES: no Facebook Pages found' }),
      'user-1',
    );
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('binds the callback to the facebook provider and stops on a bad state', async () => {
    vi.mocked(resolveOAuthCallbackAuth).mockResolvedValue({ ok: false, error: 'bad state', status: 400 });
    const body = await (await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json();
    expect(vi.mocked(resolveOAuthCallbackAuth).mock.calls[0][4]).toBe('facebook');
    expect(body).toEqual({ type: 'facebook-oauth-error', data: { error: 'bad state' } });
    expect(exchangeFacebookCodeForToken).not.toHaveBeenCalled();
  });

  it('rejects a callback without a code', async () => {
    const body = await (await callbackGET(new NextRequest(`${CALLBACK}?state=s`))).json();
    expect(body).toEqual({ type: 'facebook-oauth-error', data: { error: 'Missing authorization code' } });
    expect(resolveOAuthCallbackAuth).not.toHaveBeenCalled();
  });

  it('does not reflect provider or upstream error text to the popup, and logs the failure', async () => {
    const denied = await (await callbackGET(new NextRequest(`${CALLBACK}?error=<script>`))).json();
    expect(denied.type).toBe('facebook-oauth-error');
    expect(JSON.stringify(denied)).not.toContain('script');

    ownerAuth();
    const upstream = new Error('FACEBOOK_TOKEN_FAILED: upstream detail');
    vi.mocked(exchangeFacebookCodeForToken).mockRejectedValue(upstream);
    const failed = await (await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json();
    expect(failed).toEqual({ type: 'facebook-oauth-error', data: { error: 'Failed to connect the Facebook Page.' } });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('facebook', 'connect', upstream, 'user-1');
    expect(logger.error).toHaveBeenCalledWith('[facebook-auth/callback] connect failed', upstream);
  });

  it('warns instead of erroring and names the cause when Meta app review is pending', async () => {
    ownerAuth();
    const pending = Object.assign(
      new Error('FACEBOOK_TOKEN_FAILED: You must submit for app review, or your user must be in the list of testers.'),
      { name: 'FacebookError' },
    );
    vi.mocked(exchangeFacebookCodeForToken).mockRejectedValue(pending);
    const failed = await (await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`))).json();
    expect(failed).toEqual({
      type: 'facebook-oauth-error',
      data: {
        error:
          'Facebook connect is unavailable right now: our Meta app is still pending review, so retrying will not help yet. Nothing for you to do.',
      },
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[facebook-auth/callback] connect unavailable: Meta app review pending', {
      provider: 'facebook',
      reason: 'meta_app_review_pending',
    });
  });
});
