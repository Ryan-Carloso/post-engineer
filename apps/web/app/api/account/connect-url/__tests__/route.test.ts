import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/oauth-connect', () => ({
  isOAuthConnectProvider: (v: unknown) => ['youtube', 'instagram', 'linkedin', 'kick', 'tumblr', 'blogger', 'pinterest', 'facebook', 'threads', 'fanvue'].includes(v as string),
  buildOAuthConnectUrl: vi.fn(),
  storeOAuthState: vi.fn(),
  oauthStateRef: (s: string) => `ref-${s.slice(0, 8)}`,
}));
vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    generateLogId: vi.fn(() => 'test-log-id'),
    logOAuthError: vi.fn(),
  },
}));
vi.mock('@/lib/oauth-utils', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/oauth-utils')>();
  return {
    ...mod,
    oauthRedirectEnvName: vi.fn(mod.oauthRedirectEnvName),
    resolveOAuthRedirectUri: vi.fn(mod.resolveOAuthRedirectUri),
  };
});

import { POST } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { buildOAuthConnectUrl, storeOAuthState } from '@/lib/oauth-connect';
import { resolveOAuthRedirectUri } from '@/lib/oauth-utils';
import { logger } from '@/lib/logger';
import { ConnectUrlResponseSchema } from '@/lib/contracts/accounts';

const USER_ID = 'user-1';

function mockAuth(authenticated: boolean) {
  vi.mocked(requireSupabaseSession).mockResolvedValue(
    (authenticated
      ? { auth: { userId: USER_ID, accessToken: 'key', isApiKey: true }, error: null }
      : { auth: null, error: null }) as never
  );
  vi.mocked(createSupabaseServiceClient).mockReturnValue({} as never);
}

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('https://post-engineer.com/api/account/connect-url', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

describe('POST /api/account/connect-url', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INSTAGRAM_REDIRECT_URI = 'https://post-engineer.com/api/instagram-auth/callback';
    for (const prefix of ['GOOGLE', 'INSTAGRAM', 'LINKEDIN', 'THREADS', 'FACEBOOK', 'PINTEREST', 'FANVUE', 'KICK', 'TUMBLR', 'BLOGGER']) {
      process.env[`${prefix}_CLIENT_ID`] = `${prefix.toLowerCase()}-id`;
      process.env[`${prefix}_CLIENT_SECRET`] = `${prefix.toLowerCase()}-secret`;
    }
  });

  it('resolves the kick redirect from the kick env pair', async () => {
    mockAuth(true);
    process.env.KICK_REDIRECT_URI = 'https://post-engineer.com/api/kick-auth/callback';
    vi.mocked(buildOAuthConnectUrl).mockResolvedValue({
      ok: true,
      authUrl: 'https://id.kick.com/oauth/authorize?x=1',
      state: 'state-1',
      nonce: 'nonce-1',
      codeVerifier: 'verifier-1',
    } as never);
    const res = await POST(makeRequest({ provider: 'kick' }));
    expect(res.status).toBe(200);
    expect(resolveOAuthRedirectUri).toHaveBeenCalledWith(
      expect.anything(),
      'KICK_REDIRECT_URI_LOCAL',
      'KICK_REDIRECT_URI',
    );
    expect(buildOAuthConnectUrl).toHaveBeenCalledWith(
      'kick',
      'https://post-engineer.com/api/kick-auth/callback',
    );
    expect(storeOAuthState).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ provider: 'kick', codeVerifier: 'verifier-1' }),
    );
  });

  it('resolves the tumblr redirect from the tumblr env pair and stores state without a code verifier', async () => {
    mockAuth(true);
    process.env.TUMBLR_REDIRECT_URI = 'https://post-engineer.com/api/tumblr-connect/callback';
    vi.mocked(buildOAuthConnectUrl).mockResolvedValue({
      ok: true,
      authUrl: 'https://www.tumblr.com/oauth2/authorize?state=state-tumblr',
      state: 'state-tumblr',
      nonce: 'nonce-tumblr',
    });
    const res = await POST(makeRequest({ provider: 'tumblr' }));
    expect(res.status).toBe(200);
    expect(resolveOAuthRedirectUri).toHaveBeenCalledWith(
      expect.anything(),
      'TUMBLR_REDIRECT_URI_LOCAL',
      'TUMBLR_REDIRECT_URI',
    );
    expect(buildOAuthConnectUrl).toHaveBeenCalledWith(
      'tumblr',
      'https://post-engineer.com/api/tumblr-connect/callback',
    );
    expect(storeOAuthState).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        state: 'state-tumblr',
        userId: USER_ID,
        provider: 'tumblr',
        nonce: 'nonce-tumblr',
        redirectUri: 'https://post-engineer.com/api/tumblr-connect/callback',
      }),
    );
    const storedPayload = vi.mocked(storeOAuthState).mock.calls.at(-1)?.[1];
    expect(storedPayload).not.toHaveProperty('codeVerifier');
  });

  it('resolves the blogger redirect from the blogger env pair', async () => {
    mockAuth(true);
    process.env.BLOGGER_REDIRECT_URI = 'https://post-engineer.com/api/blogger-connect/callback';
    vi.mocked(buildOAuthConnectUrl).mockResolvedValue({
      ok: true,
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=blogger-1',
      state: 'blogger-1',
      nonce: 'nonce-blogger',
      codeVerifier: 'verifier-blogger',
    } as never);
    const res = await POST(makeRequest({ provider: 'blogger' }));
    expect(res.status).toBe(200);
    expect(resolveOAuthRedirectUri).toHaveBeenCalledWith(
      expect.anything(),
      'BLOGGER_REDIRECT_URI_LOCAL',
      'BLOGGER_REDIRECT_URI',
    );
    expect(buildOAuthConnectUrl).toHaveBeenCalledWith(
      'blogger',
      'https://post-engineer.com/api/blogger-connect/callback',
    );
    expect(storeOAuthState).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ provider: 'blogger', codeVerifier: 'verifier-blogger' }),
    );
  });

  it('returns 401 + code without authentication', async () => {
    mockAuth(false);
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('authentication_required');
  });

  it('returns 400 + code for invalid JSON body', async () => {
    mockAuth(true);
    const req = new NextRequest('https://post-engineer.com/api/account/connect-url', {
      method: 'POST',
      body: 'this is not json{',
      headers: { 'content-type': 'application/json' },
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_json_body');
  });

  it('returns 400 + code for missing or invalid provider', async () => {
    mockAuth(true);
    const res1 = await POST(makeRequest({}));
    expect(res1.status).toBe(400);
    expect(((await res1.json()) as { error: string }).error).toBe('invalid_provider');
    const res2 = await POST(makeRequest({ provider: 'tiktok' }));
    expect(res2.status).toBe(400);
    expect(((await res2.json()) as { error: string }).error).toBe('invalid_provider');
    const res3 = await POST(makeRequest({ provider: 42 }));
    expect(res3.status).toBe(400);
    expect(((await res3.json()) as { error: string }).error).toBe('invalid_provider');
    const res4 = await POST(makeRequest(['instagram']));
    expect(res4.status).toBe(400);
    expect(((await res4.json()) as { error: string }).error).toBe('invalid_provider');
  });

  it('returns 400 + code for bluesky (has its own flow)', async () => {
    mockAuth(true);
    const res = await POST(makeRequest({ provider: 'bluesky' }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('bluesky_requires_app_password');
  });

  it('returns 400 + code for devto (direct API-key connect)', async () => {
    mockAuth(true);
    const res = await POST(makeRequest({ provider: 'devto' }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('devto_requires_api_key');
    expect(buildOAuthConnectUrl).not.toHaveBeenCalled();
  });

  it('returns 409 + code when the redirect URI does not resolve', async () => {
    mockAuth(true);
    vi.mocked(resolveOAuthRedirectUri).mockImplementationOnce(() => {
      throw new Error('redirect env missing');
    });
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; provider: string; message: string };
    expect(body.error).toBe('provider_not_configured');
    expect(body.provider).toBe('instagram');
    expect(body.message).toBe('Instagram is not configured on this server yet.');
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('409'),
      expect.objectContaining({ provider: 'instagram', user_id: USER_ID }),
    );
  });

  it('generates auth_url and stores the state server-side', async () => {
    mockAuth(true);
    vi.mocked(buildOAuthConnectUrl).mockResolvedValue({
      ok: true,
      authUrl: 'https://www.instagram.com/oauth/authorize?state=abc',
      state: 'state-abc',
      nonce: 'nonce-abc',
    });
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; auth_url: string };
    expect(body.success).toBe(true);
    expect(ConnectUrlResponseSchema.safeParse(body).success).toBe(true);
    expect(body.auth_url).toContain('instagram.com');
    expect(vi.mocked(storeOAuthState)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        state: 'state-abc',
        userId: USER_ID,
        provider: 'instagram',
        nonce: 'nonce-abc',
      })
    );
  });

  it('returns 409 + code when the provider is not configured', async () => {
    mockAuth(true);
    delete process.env.INSTAGRAM_CLIENT_ID;
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; provider: string; message: string };
    expect(body.error).toBe('provider_not_configured');
    expect(body.provider).toBe('instagram');
    expect(body.message).toBe('Instagram is not configured on this server yet.');
    expect(buildOAuthConnectUrl).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('409'),
      expect.objectContaining({ provider: 'instagram', user_id: USER_ID, missing_env_vars: ['INSTAGRAM_CLIENT_ID'] }),
    );
  });

  it('returns 409 + code when Pinterest is not configured', async () => {
    mockAuth(true);
    delete process.env.PINTEREST_CLIENT_SECRET;
    const res = await POST(makeRequest({ provider: 'pinterest' }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; provider: string; message: string };
    expect(body.error).toBe('provider_not_configured');
    expect(body.provider).toBe('pinterest');
    expect(body.message).toBe('Pinterest is not configured on this server yet.');
    expect(buildOAuthConnectUrl).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('returns 500 + code when the state cannot be stored', async () => {
    mockAuth(true);
    vi.mocked(buildOAuthConnectUrl).mockResolvedValue({
      ok: true,
      authUrl: 'https://www.instagram.com/oauth/authorize?state=abc',
      state: 'state-abc',
      nonce: 'nonce-abc',
    });
    vi.mocked(storeOAuthState).mockRejectedValueOnce(new Error('db down'));
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('state_store_failed');
  });

  it('reports the redirect-URI gap as one warning, never an exception', async () => {
    mockAuth(true);
    vi.mocked(resolveOAuthRedirectUri).mockImplementationOnce(() => {
      throw new Error('redirect env missing');
    });
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(409);
    expect(logger.logOAuthError).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('reports a build failure after configuration as a 500 internal error', async () => {
    mockAuth(true);
    vi.mocked(buildOAuthConnectUrl).mockResolvedValue({
      ok: false,
      error: 'builder exploded',
    });
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('internal_error');
    expect(logger.logOAuthError).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    const [, cause] = vi.mocked(logger.error).mock.calls[0] as [string, unknown];
    expect((cause as Error).message).toContain('builder exploded');
  });

  it('reports unexpected failures once, with the thrown error as cause', async () => {
    mockAuth(true);
    vi.mocked(buildOAuthConnectUrl).mockRejectedValueOnce(new Error('boom'));
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('internal_error');
    expect(logger.logOAuthError).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    const [, cause] = vi.mocked(logger.error).mock.calls[0] as [string, unknown];
    expect((cause as Error).message).toBe('boom');
  });

  it('logs the issuance with provider, userId and state reference', async () => {
    mockAuth(true);
    vi.mocked(buildOAuthConnectUrl).mockResolvedValue({
      ok: true,
      authUrl: 'https://www.instagram.com/oauth/authorize?state=abc',
      state: 'state-abc',
      nonce: 'nonce-abc',
    });
    const res = await POST(makeRequest({ provider: 'instagram' }));
    expect(res.status).toBe(200);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('issued'),
      expect.objectContaining({
        provider: 'instagram',
        user_id: USER_ID,
        stateRef: 'ref-state-ab',
      })
    );
  });
});
