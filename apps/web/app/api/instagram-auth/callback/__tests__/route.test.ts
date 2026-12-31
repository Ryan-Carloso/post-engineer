import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    generateLogId: vi.fn(() => 'test-log-id'),
  },
}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
}));
vi.mock('@/lib/social-accounts', () => ({
  upsertSocialAccount: vi.fn(),
  touchSocialAccount: vi.fn(),
}));
vi.mock('@/lib/oauth-utils', () => ({
  decodeOAuthState: vi.fn(),
  verifyOAuthNonce: vi.fn(),
  oauthPopupResponse: vi.fn(() => new Response('popup')),
  clearOAuthFlowCookies: vi.fn(),
}));
const exchangeCodeForLongLivedToken = vi.fn();
const getProfile = vi.fn();
vi.mock('@/lib/instagram', () => ({
  InstagramService: vi.fn().mockImplementation(() => ({
    exchangeCodeForLongLivedToken,
    getProfile,
  })),
}));

import { GET } from '@/app/api/instagram-auth/callback/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { hashOAuthState } from '@/lib/oauth-connect';
import { makeOAuthStateStore, type FakeOAuthStateStore } from '@/test/oauth-state-store';
import { decodeOAuthState, verifyOAuthNonce, oauthPopupResponse } from '@/lib/oauth-utils';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { InstagramService } from '@/lib/instagram';
import { logger } from '@/lib/logger';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';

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

function serviceKeyMock(ok: boolean): void {
  vi.mocked(createSupabaseServiceClient).mockReturnValue({
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue(
        ok
          ? { data: { id: 'key-1' }, error: null }
          : { data: null, error: { message: 'not found' } },
      ),
    })),
  } as never);
}

function makeRequest(query: string): NextRequest {
  return new NextRequest(`http://localhost/api/instagram-auth/callback${query}`);
}

function connectUrlState(ownerId: string): { store: FakeOAuthStateStore; hash: string } {
  const store = makeOAuthStateStore();
  const hash = hashOAuthState('s');
  store.rows.set(hash, {
    state_hash: hash,
    user_id: ownerId,
    provider: 'instagram',
    nonce: 'n',
    redirect_uri: 'https://post-engineer.com/api/instagram-auth/callback',
    expires_at: new Date(Date.now() + 600_000).toISOString(),
  });
  vi.mocked(createSupabaseServiceClient).mockReturnValue(store as never);
  return { store, hash };
}

function sessionAs(userId: string | null): { auth: { getUser: ReturnType<typeof vi.fn> } } {
  const client = {
    auth: {
      getUser: vi.fn().mockResolvedValue(
        userId === null
          ? { data: { user: null }, error: { message: 'no session' } }
          : { data: { user: { id: userId } }, error: null },
      ),
    },
  };
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  return client;
}

describe('/api/instagram-auth/callback', () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INSTAGRAM_REDIRECT_URI =
      'https://post-engineer.com/api/instagram-auth/callback';
    process.env.INSTAGRAM_REDIRECT_URI_LOCAL =
      'http://localhost:3434/api/instagram-auth/callback';
    vi.mocked(InstagramService).mockImplementation(
      function () {
        return { exchangeCodeForLongLivedToken, getProfile } as never;
      },
    );
    vi.mocked(verifyOAuthNonce).mockReturnValue(true);
    vi.mocked(decodeOAuthState).mockReturnValue({
      api_key_id: 'key-1',
      provider: 'instagram',
      nonce: 'n',
    } as never);
    vi.mocked(oauthPopupResponse).mockReturnValue(new Response('popup') as never);
  });

  afterEach(() => {
    process.env = { ...envBackup };
  });

  it('returns error popup on oauth error param', async () => {
    const res = await GET(makeRequest('?error=access_denied&error_description=nope'));
    expect(await res.text()).toBe('popup');
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('access_denied') }),
    );
  });

  it('returns error popup when code missing', async () => {
    await GET(makeRequest('?'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: 'Missing authorization code' }),
    );
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('missing authorization code'),
      expect.anything(),
    );
  });

  it('returns error popup when not logged in', async () => {
    sessionMock(false);
    await GET(makeRequest('?code=c'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('Authentication required') }),
    );
  });

  it('returns error popup when nonce invalid', async () => {
    sessionMock(true);
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('Invalid or expired') }),
    );
  });

  it('returns error popup when constructor throws', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    vi.mocked(InstagramService).mockImplementation(() => {
      throw new Error('missing env');
    });
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('Instagram credentials not configured') }),
    );
  });

  it('returns error popup when the state redirect_uri is not a registered Meta callback', async () => {
    sessionMock(true);
    vi.mocked(decodeOAuthState).mockReturnValue({
      provider: 'instagram',
      nonce: 'n',
      redirectUri: 'https://evil.example.com/callback',
    } as never);
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('redirect') }),
    );
    expect(exchangeCodeForLongLivedToken).not.toHaveBeenCalled();
  });

  it('returns error popup when token exchange fails', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    const failure = new Error('bad code');
    exchangeCodeForLongLivedToken.mockRejectedValue(failure);
    await GET(makeRequest('?code=c&state=s'));
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('instagram', 'connect', failure, 'user-1');
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: 'Failed to obtain Instagram token: bad code' }),
    );
  });

  it('returns error popup when profile fetch fails', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    exchangeCodeForLongLivedToken.mockResolvedValue({
      accessToken: 'at',
      expiresIn: 1000,
      tokenType: 'Bearer',
    });
    getProfile.mockRejectedValue(new Error('no profile'));
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: 'Failed to fetch Instagram profile: no profile' }),
    );
  });

  it('persists account and returns success popup', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    exchangeCodeForLongLivedToken.mockResolvedValue({
      accessToken: 'at',
      expiresIn: 1000,
      tokenType: 'Bearer',
    });
    getProfile.mockResolvedValue({
      userdId: 'ig-1',
      username: 'user',
      name: 'Name',
      profilePictureUrl: 'https://p.jpg',
      followersCount: 5,
      mediaCount: 2,
    });
    const res = await GET(makeRequest('?code=c&state=s'));
    expect(await res.text()).toBe('popup');
    expect(upsertSocialAccount).toHaveBeenCalledTimes(1);
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-success',
      expect.objectContaining({ account: expect.objectContaining({ igUserId: 'ig-1' }) }),
    );
  });

  it('defers a key-started link to the owner confirmation page and saves nothing yet (#1453)', async () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    sessionMock(true);
    connectUrlState('user-1');
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    exchangeCodeForLongLivedToken.mockResolvedValue({
      accessToken: 'at',
      expiresIn: 1000,
      tokenType: 'Bearer',
    });
    getProfile.mockResolvedValue({
      userdId: 'ig-1',
      username: 'user',
      name: 'Name',
      profilePictureUrl: 'https://p.jpg',
      followersCount: 5,
      mediaCount: 2,
    });
    const res = await GET(makeRequest('?code=c&state=s'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location') ?? '').toContain('/accounts/connect/confirm?state=');
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('persists the token expiry as now plus expiresIn seconds', async () => {
    const now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
    sessionMock(true);
    serviceKeyMock(true);
    exchangeCodeForLongLivedToken.mockResolvedValue({
      accessToken: 'at',
      expiresIn: 5184000,
      tokenType: 'Bearer',
    });
    getProfile.mockResolvedValue({
      userdId: 'ig-1',
      username: 'user',
      name: 'Name',
      profilePictureUrl: 'https://p.jpg',
      followersCount: 5,
      mediaCount: 2,
    });
    try {
      await GET(makeRequest('?code=c&state=s'));
    } finally {
      nowSpy.mockRestore();
    }
    expect(upsertSocialAccount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tokenExpiresAt: new Date(now + 5184000 * 1000) }),
    );
  });

  it('returns error popup when database save fails', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    exchangeCodeForLongLivedToken.mockResolvedValue({
      accessToken: 'at',
      expiresIn: 1000,
      tokenType: 'Bearer',
    });
    getProfile.mockResolvedValue({
      userdId: 'ig-1',
      username: 'user',
      name: 'Name',
      profilePictureUrl: 'https://p.jpg',
      followersCount: 5,
      mediaCount: 2,
    });
    const failure = new Error('db down');
    vi.mocked(upsertSocialAccount).mockRejectedValue(failure);
    await GET(makeRequest('?code=c&state=s'));
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('instagram', 'connect', failure, 'user-1');
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: 'Failed to save account to database: db down' }),
    );
  });

  it('MCP flow: the signed-in owner consumes the state and defers to owner confirmation (#1453)', async () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    sessionAs('api-key-owner');
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    const { store, hash } = connectUrlState('api-key-owner');
    exchangeCodeForLongLivedToken.mockResolvedValue({
      accessToken: 'at',
      expiresIn: 1000,
      tokenType: 'Bearer',
    });
    getProfile.mockResolvedValue({
      userdId: 'ig-1',
      username: 'user',
      name: 'Name',
      profilePictureUrl: 'https://p.jpg',
      followersCount: 5,
      mediaCount: 2,
    });
    vi.mocked(upsertSocialAccount).mockResolvedValue({} as never);
    const res = await GET(makeRequest('?code=c&state=s'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location') ?? '').toContain('/accounts/connect/confirm?state=');
    expect(store.rows.has(hash)).toBe(false);
    expect(store.rows.size).toBe(1);
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(store.tables).toEqual(['oauth_states', 'oauth_states']);
    vi.unstubAllEnvs();
  });

  it('MCP flow: another signed-in user cannot complete the owner connect URL', async () => {
    sessionAs('victim-session-user');
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    const { store, hash } = connectUrlState('attacker-user');
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: 'Invalid or expired OAuth state.' }),
    );
    expect(exchangeCodeForLongLivedToken).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(store.rows.has(hash)).toBe(true);
  });

  it('MCP flow: a browser without a session cannot complete the connect URL', async () => {
    sessionAs(null);
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    const { store, hash } = connectUrlState('api-key-owner');
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'instagram-oauth-error',
      expect.objectContaining({ error: 'Authentication required. Please log in.' }),
    );
    expect(exchangeCodeForLongLivedToken).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(store.rows.has(hash)).toBe(true);
  });
});

describe('instagram callback logging', () => {
  const REDIRECT_URI = 'https://post-engineer.com/api/instagram-auth/callback';

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INSTAGRAM_REDIRECT_URI = REDIRECT_URI;
    process.env.INSTAGRAM_REDIRECT_URI_LOCAL =
      'http://localhost:3434/api/instagram-auth/callback';
    vi.mocked(InstagramService).mockImplementation(function () {
      return { exchangeCodeForLongLivedToken, getProfile } as never;
    });
    vi.mocked(verifyOAuthNonce).mockReturnValue(true);
    vi.mocked(decodeOAuthState).mockReturnValue({
      provider: 'instagram',
      nonce: 'n',
      redirectUri: REDIRECT_URI,
    } as never);
    vi.mocked(oauthPopupResponse).mockReturnValue(new Response('popup') as never);
  });

  afterEach(() => {
    delete process.env.INSTAGRAM_REDIRECT_URI;
    delete process.env.INSTAGRAM_REDIRECT_URI_LOCAL;
  });
  function setupSuccess(overrides: {
    code?: string;
    accessToken?: string;
    igUserId?: string;
    username?: string;
  } = {}) {
    const code = overrides.code ?? 'code-ok';
    sessionMock(true);
    serviceKeyMock(true);
    vi.mocked(decodeOAuthState).mockReturnValue({
      provider: 'instagram',
      nonce: 'n',
      redirectUri: process.env.INSTAGRAM_REDIRECT_URI,
    } as never);
    vi.mocked(verifyOAuthNonce).mockReturnValue(true);
    exchangeCodeForLongLivedToken.mockResolvedValue({
      accessToken: overrides.accessToken ?? 'token-ok',
      expiresIn: 1000,
      tokenType: 'Bearer',
    });
    getProfile.mockResolvedValue({
      userdId: overrides.igUserId ?? 'ig-9',
      username: overrides.username ?? 'newuser',
      name: 'New',
      profilePictureUrl: 'https://p.jpg',
      followersCount: 1,
      mediaCount: 1,
    });
    vi.mocked(upsertSocialAccount).mockResolvedValue({} as never);
    return { code };
  }

  function allLogCalls(): unknown[][] {
    return [
      ...vi.mocked(logger.info).mock.calls,
      ...vi.mocked(logger.warn).mock.calls,
      ...vi.mocked(logger.error).mock.calls,
      ...vi.mocked(logger.debug).mock.calls,
    ];
  }

  it('logs every step on the success path without leaking secrets', async () => {
    const CODE = 'super-secret-code-abc123';
    const STATE = 'super-secret-state-abc123';
    const TOKEN = 'super-secret-token-abc123';
    const { code } = setupSuccess({ code: CODE, accessToken: TOKEN });
    expect(code).toBe(CODE);

    await GET(makeRequest(`?code=${CODE}&state=${STATE}`));

    const calls = allLogCalls();
    expect(calls.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(calls);
    expect(serialized).toMatch(/received/);
    expect(serialized).toMatch(/auth ok/);
    expect(serialized).toMatch(/profile/i);
    expect(serialized).not.toContain(CODE);
    expect(serialized).not.toContain(STATE);
    expect(serialized).not.toContain(TOKEN);
  });

  it('logs auth failures with the reason', async () => {
    sessionMock(false);
    await GET(makeRequest('?code=c&state=s'));
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('auth failed'),
      expect.objectContaining({ error: expect.stringContaining('Authentication required') })
    );
  });

  it('logs token exchange failures', async () => {
    setupSuccess();
    exchangeCodeForLongLivedToken.mockRejectedValue(new Error('bad code'));
    await GET(makeRequest('?code=c&state=s'));
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('token exchange failed'),
      expect.any(Error),
      expect.anything()
    );
  });

  it('warns instead of erroring and names the cause when Meta app review is pending', async () => {
    setupSuccess();
    exchangeCodeForLongLivedToken.mockRejectedValue(
      Object.assign(
        new Error('INSTAGRAM_TOKEN_FAILED: You must submit for app review, or your user must be in the list of testers.'),
        { name: 'InstagramApiError' },
      ),
    );
    await GET(makeRequest('?code=c&state=s'));
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      '[instagram-callback] connect unavailable: Meta app review pending',
      expect.objectContaining({ provider: 'instagram', reason: 'meta_app_review_pending' }),
    );
    expect(oauthPopupResponse).toHaveBeenCalledWith('instagram-oauth-error', {
      error:
        'Instagram connect is unavailable right now: our Meta app is still pending review, so retrying will not help yet. Nothing for you to do.',
    });
  });

  it('warns instead of erroring when the token exchange hits the Instagram code 100 access rejection', async () => {
    setupSuccess();
    exchangeCodeForLongLivedToken.mockRejectedValue(
      Object.assign(new Error('Unsupported request - method type: get'), {
        name: 'InstagramApiError',
        providerCode: 100,
      }),
    );
    await GET(makeRequest('?code=c&state=s'));
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      '[instagram-callback] connect unavailable: Meta app review pending',
      expect.objectContaining({ provider: 'instagram', reason: 'meta_app_review_pending' }),
    );
    expect(oauthPopupResponse).toHaveBeenCalledWith('instagram-oauth-error', {
      error:
        'Instagram connect is unavailable right now: our Meta app is still pending review, so retrying will not help yet. Nothing for you to do.',
    });
  });

  it('logs database save failures', async () => {
    setupSuccess();
    vi.mocked(upsertSocialAccount).mockRejectedValue(new Error('db down'));
    await GET(makeRequest('?code=c&state=s'));
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('database'),
      expect.any(Error),
      expect.objectContaining({ igUserId: 'ig-9', username: 'newuser' })
    );
  });

  it('logs the successful persist with the account identity', async () => {
    setupSuccess({ igUserId: 'ig-42', username: 'forty two' });
    await GET(makeRequest('?code=c&state=s'));
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('persisted'),
      expect.objectContaining({ igUserId: 'ig-42', username: 'forty two' })
    );
  });
});
