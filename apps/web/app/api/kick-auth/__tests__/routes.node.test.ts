import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { kickOAuthStart: {} },
}));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
  attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })) }));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: vi.fn(() => 'log-1'), logOAuthError: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
}));
vi.mock('@/lib/oauth-connect', () => ({ resolveOAuthCallbackAuth: vi.fn() }));
vi.mock('@/lib/social-accounts', () => ({ upsertSocialAccount: vi.fn() }));
vi.mock('@/lib/oauth/pending-confirmation', () => ({
  createPendingConfirmationState: vi.fn(() => ({ state: 'pending-state', nonce: 'pending-nonce' })),
  storePendingConfirmation: vi.fn(async () => undefined),
  pendingConfirmationRedirect: vi.fn(
    () => new Response(null, { status: 307, headers: { location: '/accounts/connect/confirm?state=pending-state' } }),
  ),
}));
vi.mock('@/lib/kick', () => ({
  buildKickAuthUrl: vi.fn(() => ({
    authUrl: 'https://id.kick.com/oauth/authorize?x=1',
    codeVerifier: 'verifier-1',
  })),
  exchangeKickCode: vi.fn(),
  fetchKickProfile: vi.fn(),
}));
vi.mock('@/lib/oauth-utils', () => ({
  createOAuthState: vi.fn(() => ({ state: 's', nonce: 'n' })),
  oauthRedirectEnvName: vi.fn(() => 'KICK_REDIRECT_URI'),
  resolveOAuthRedirectUri: vi.fn(() => 'https://app.example/cb'),
  setOAuthNonceCookie: vi.fn(),
  setKickCodeVerifierCookie: vi.fn(),
  oauthPopupResponse: vi.fn((type: string, data: unknown) => Response.json({ type, data })),
}));

import { GET as startGET } from '@/app/api/kick-auth/start/route';
import { GET as callbackGET } from '@/app/api/kick-auth/callback/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { resolveOAuthCallbackAuth } from '@/lib/oauth-connect';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { buildKickAuthUrl, exchangeKickCode, fetchKickProfile } from '@/lib/kick';
import { createOAuthState, setKickCodeVerifierCookie, setOAuthNonceCookie } from '@/lib/oauth-utils';
import { reportProfileFetchFailed, reportProfileFetched } from '@/lib/account-profile-telemetry';
import { logger } from '@/lib/logger';
import { pendingConfirmationRedirect, storePendingConfirmation } from '@/lib/oauth/pending-confirmation';

const START = 'https://app.example/api/kick-auth/start';
const CALLBACK = 'https://app.example/api/kick-auth/callback';

function session(user: { id: string } | null): void {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: {
      getUser: vi
        .fn()
        .mockResolvedValue({ data: { user }, error: user === null ? new Error('no session') : null }),
    },
  } as never);
}

describe('GET /api/kick-auth/start', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('KICK_CLIENT_ID', 'kick-id');
    vi.stubEnv('KICK_CLIENT_SECRET', 'kick-secret');
    session({ id: 'user-1' });
  });

  it('returns the Kick authorization URL and stores the PKCE verifier', async () => {
    const res = await startGET(new NextRequest(START));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; auth_url: string };
    expect(body.auth_url).toBe('https://id.kick.com/oauth/authorize?x=1');
    expect(buildKickAuthUrl).toHaveBeenCalledWith('s', 'https://app.example/cb');
    expect(createOAuthState).toHaveBeenCalledWith({ provider: 'kick', redirectUri: 'https://app.example/cb' });
    expect(setKickCodeVerifierCookie).toHaveBeenCalledWith(expect.anything(), 'verifier-1');
    expect(setOAuthNonceCookie).toHaveBeenCalledWith(expect.anything(), 'n', 'user-1');
  });

  it('returns 401 without a session', async () => {
    session(null);
    const res = await startGET(new NextRequest(START));
    expect(res.status).toBe(401);
  });

  it('warns with 409 when Kick is not configured', async () => {
    vi.stubEnv('KICK_CLIENT_ID', undefined);
    const res = await startGET(new NextRequest(START));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; code: string; provider: string };
    expect(body.error).toBe('Kick is not configured on this server yet.');
    expect(body.error).not.toContain('KICK_CLIENT_ID');
    expect(body.code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(body.provider).toBe('kick');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('409'),
      expect.objectContaining({ provider: 'kick', user_id: 'user-1', missing_env_vars: ['KICK_CLIENT_ID'] }),
    );
    expect(logger.logOAuthError).not.toHaveBeenCalled();
    expect(buildKickAuthUrl).not.toHaveBeenCalled();
  });
});

describe('GET /api/kick-auth/callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session({ id: 'user-1' });
    vi.mocked(resolveOAuthCallbackAuth).mockResolvedValue({
      ok: true,
      userId: 'user-1',
      redirectUri: 'https://app.example/cb',
      viaMcp: false,
      codeVerifier: 'verifier-1',
    } as never);
    vi.mocked(exchangeKickCode).mockResolvedValue({
      accessToken: 'kick-access',
      refreshToken: 'kick-refresh',
      expiresIn: 3600,
      tokenType: 'Bearer',
      scope: 'user:read channel:read channel:write streamkey:read',
    } as never);
    vi.mocked(fetchKickProfile).mockResolvedValue({
      userId: '12345',
      name: 'Streamer',
      profilePictureUrl: 'https://files.kick.com/a.webp',
    } as never);
  });

  it('persists the kick account and returns the success popup without tokens', async () => {
    const res = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { type: string; data: { account: Record<string, unknown> } };
    expect(body.type).toBe('kick-oauth-success');
    expect(body.data.account).toMatchObject({
      provider: 'kick',
      providerAccountId: '12345',
      accountName: 'Streamer',
    });
    expect(body.data.account.connectedAt).toBeGreaterThan(0);
    expect(body.data.account.lastUsed).toBeGreaterThan(0);
    expect(reportProfileFetched).toHaveBeenCalledWith('kick', 'connect', {
      accountName: 'Streamer',
      pictureUrl: 'https://files.kick.com/a.webp',
    });
    expect(JSON.stringify(body)).not.toContain('kick-access');
    expect(exchangeKickCode).toHaveBeenCalledWith('c', 'verifier-1', 'https://app.example/cb');
    const upsert = vi.mocked(upsertSocialAccount).mock.calls[0][1] as {
      userId: string;
      provider: string;
      providerAccountId: string;
      accountName: string;
      accountMetadata: Record<string, unknown>;
      tokens: Record<string, unknown>;
      tokenExpiresAt: Date;
    };
    expect(upsert.userId).toBe('user-1');
    expect(upsert.provider).toBe('kick');
    expect(upsert.providerAccountId).toBe('12345');
    expect(upsert.accountName).toBe('Streamer');
    expect(upsert.accountMetadata).toMatchObject({
      name: 'Streamer',
      profilePictureUrl: 'https://files.kick.com/a.webp',
    });
    expect(typeof upsert.accountMetadata.profileSyncedAt).toBe('string');
    expect(upsert.tokens).toMatchObject({
      access_token: 'kick-access',
      refresh_token: 'kick-refresh',
      token_type: 'Bearer',
    });
    expect(upsert.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now() + 3590 * 1000);
    expect(upsert.tokenExpiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 3600 * 1000);
    expect(upsert.tokens.expiry_date).toBe(upsert.tokenExpiresAt.getTime());
  });

  it('reports the connect failure and returns the error popup when the verifier is missing', async () => {
    vi.mocked(resolveOAuthCallbackAuth).mockResolvedValue({
      ok: true,
      userId: 'user-1',
      redirectUri: 'https://app.example/cb',
      viaMcp: false,
    } as never);
    const res = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`));
    const body = (await res.json()) as { type: string; data: { error: string } };
    expect(body.type).toBe('kick-oauth-error');
    expect(body.data.error).toBe(
      'Kick authorization could not be completed. Please try connecting again.',
    );
    expect(logger.error).toHaveBeenCalledWith(
      '[kick-auth/callback] PKCE code verifier missing for this flow',
    );
    expect(exchangeKickCode).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'kick',
      'connect',
      expect.objectContaining({ message: expect.stringContaining('KICK_PKCE_VERIFIER_MISSING') }),
      'user-1',
    );
  });

  it('defers to owner confirmation and saves nothing when the link was started by an API key (#1453)', async () => {
    vi.mocked(resolveOAuthCallbackAuth).mockResolvedValue({
      ok: true,
      userId: 'user-1',
      redirectUri: 'https://app.example/cb',
      viaMcp: true,
      codeVerifier: 'verifier-1',
    } as never);
    const res = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/accounts/connect/confirm?state=pending-state');
    expect(storePendingConfirmation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: 'user-1',
        provider: 'kick',
        state: 'pending-state',
        accounts: [
          expect.objectContaining({
            providerAccountId: '12345',
            accountName: 'Streamer',
            tokens: expect.objectContaining({ access_token: 'kick-access', refresh_token: 'kick-refresh' }),
          }),
        ],
      }),
    );
    expect(pendingConfirmationRedirect).toHaveBeenCalledWith(
      'https://app.example/api/kick-auth/callback?code=c&state=s',
      'kick',
      'pending-state',
      's',
    );
    expect(upsertSocialAccount).not.toHaveBeenCalled();
  });

  it('returns the error popup when Kick denies authorization', async () => {
    const res = await callbackGET(new NextRequest(`${CALLBACK}?error=access_denied&state=s`));
    const body = (await res.json()) as { type: string; data: { error: string } };
    expect(body.type).toBe('kick-oauth-error');
    expect(body.data.error).toContain('not completed');
  });
});
