import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/oauth-utils', () => ({
  createOAuthState: vi.fn(),
  oauthRedirectEnvName: vi.fn(() => 'INSTAGRAM_REDIRECT_URI'),
  resolveOAuthRedirectUri: vi.fn(() => 'https://post-engineer.com/api/instagram-auth/callback'),
  setOAuthNonceCookie: vi.fn(),
}));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  markApiErrorReported: vi.fn(),
  attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: vi.fn(() => 'log-1'), logOAuthError: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/instagram', () => ({
  InstagramService: vi.fn().mockImplementation(() => ({
    getAuthorizationUrl: vi.fn(() => 'https://ig.auth'),
  })),
}));

import { GET } from '@/app/api/instagram-auth/start/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createOAuthState, setOAuthNonceCookie } from '@/lib/oauth-utils';
import { InstagramService } from '@/lib/instagram';
import { logger } from '@/lib/logger';
import { markApiErrorReported } from '@/lib/api-error-reporting';

const user = { id: 'user-1' };

function sessionMock(loggedIn: boolean): void {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue(
        loggedIn
          ? { data: { user }, error: null }
          : { data: { user: null }, error: { message: 'no session' } },
      ),
    },
  } as never);
}


describe('/api/instagram-auth/start', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INSTAGRAM_CLIENT_ID = 'ig-id';
    process.env.INSTAGRAM_CLIENT_SECRET = 'ig-secret';
    vi.mocked(InstagramService).mockImplementation(function () {
      return { getAuthorizationUrl: vi.fn(() => 'https://ig.auth') } as never;
    });
    vi.mocked(createOAuthState).mockReturnValue({
      state: 'state-1',
      nonce: 'nonce-1',
    });
  });

  it('returns 409 with a warning when instagram is not configured', async () => {
    sessionMock(true);
    vi.stubEnv('INSTAGRAM_CLIENT_ID', undefined);
    const res = await GET();
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; code: string; provider: string };
    expect(body.error).toBe('Instagram is not configured on this server yet.');
    expect(body.error).not.toContain('INSTAGRAM_CLIENT_ID');
    expect(body.code).toBe('provider_not_configured');
    expect(body.provider).toBe('instagram');
    expect(logger.logOAuthError).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('409'),
      expect.objectContaining({ provider: 'instagram', user_id: 'user-1', missing_env_vars: ['INSTAGRAM_CLIENT_ID'] }),
    );
    expect(markApiErrorReported).toHaveBeenCalledWith(res);
  });

  it('returns 401 when not logged in', async () => {
    sessionMock(false);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('returns auth url on success (dono da conta = sessão)', async () => {
    sessionMock(true);
    const res = await GET();
    const body = (await res.json()) as { success: boolean; auth_url: string };
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.auth_url).toBe('https://ig.auth');
    expect(setOAuthNonceCookie).toHaveBeenCalled();
  });

  it('returns 500 with a generic error when the Instagram service throws (no internal details leaked)', async () => {
    sessionMock(true);
    vi.mocked(InstagramService).mockImplementation(function () {
      throw new Error('ig config missing');
    });
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Failed to generate the authorization URL.');
    expect(body.error).not.toContain('ig config missing');
    expect(logger.logOAuthError).toHaveBeenCalledWith(
      'log-1',
      expect.objectContaining({ message: expect.stringContaining('ig config missing') }),
    );
    expect(markApiErrorReported).toHaveBeenCalledWith(res);
  });
});
