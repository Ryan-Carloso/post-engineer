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
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })) }));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: vi.fn(() => 'log-1'), logOAuthError: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
}));
vi.mock('@/lib/oauth-connect', () => ({ resolveOAuthCallbackAuth: vi.fn() }));
vi.mock('@/lib/social-accounts', () => ({ upsertSocialAccount: vi.fn() }));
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
import { createOAuthState, setKickCodeVerifierCookie } from '@/lib/oauth-utils';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';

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
  });

  it('returns 401 without a session', async () => {
    session(null);
    const res = await startGET(new NextRequest(START));
    expect(res.status).toBe(401);
  });

  it('fails cleanly when the Kick credentials are not configured', async () => {
    vi.stubEnv('KICK_CLIENT_ID', undefined);
    const res = await startGET(new NextRequest(START));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('KICK_CLIENT_ID');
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
    expect(body.data.account).toMatchObject({ provider: 'kick', providerAccountId: '12345' });
    expect(JSON.stringify(body)).not.toContain('kick-access');
    expect(exchangeKickCode).toHaveBeenCalledWith('c', 'verifier-1', 'https://app.example/cb');
    expect(upsertSocialAccount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ provider: 'kick', providerAccountId: '12345', accountName: 'Streamer' }),
    );
  });

  it('reports the connect failure and returns the error popup when the verifier is missing', async () => {
    vi.mocked(resolveOAuthCallbackAuth).mockResolvedValue({
      ok: true,
      userId: 'user-1',
      redirectUri: 'https://app.example/cb',
      viaMcp: false,
    } as never);
    const res = await callbackGET(new NextRequest(`${CALLBACK}?code=c&state=s`));
    const body = (await res.json()) as { type: string };
    expect(body.type).toBe('kick-oauth-error');
    expect(exchangeKickCode).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'kick',
      'connect',
      expect.objectContaining({ message: expect.stringContaining('KICK_PKCE_VERIFIER_MISSING') }),
      'user-1',
    );
  });

  it('returns the error popup when Kick denies authorization', async () => {
    const res = await callbackGET(new NextRequest(`${CALLBACK}?error=access_denied&state=s`));
    const body = (await res.json()) as { type: string; data: { error: string } };
    expect(body.type).toBe('kick-oauth-error');
    expect(body.data.error).toContain('not completed');
  });
});
