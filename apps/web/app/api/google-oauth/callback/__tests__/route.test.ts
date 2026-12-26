import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/social-accounts', () => ({
  upsertSocialAccount: vi.fn(),
  touchSocialAccount: vi.fn(),
  getSocialAccountTokens: vi.fn(),
}));
vi.mock('@/lib/oauth-utils', () => ({
  decodeOAuthState: vi.fn(),
  verifyOAuthNonce: vi.fn(),
  oauthPopupResponse: vi.fn(() => new Response('popup')),
}));
const { channelsList } = vi.hoisted(() => ({ channelsList: vi.fn() }));
vi.mock('@/lib/youtube', () => ({
  createGoogleOAuth2Client: vi.fn(),
  getYouTubeClient: vi.fn(() => ({ channels: { list: channelsList } })),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
}));
vi.mock('@/lib/metrics/reset-retention', () => ({
  resetYouTubeRetentionWindows: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));
const CHANNEL = {
  id: 'chan-1',
  snippet: {
    title: 'My Channel',
    thumbnails: {
      default: { url: 'https://yt3.googleusercontent.com/small.jpg' },
      medium: { url: 'https://yt3.googleusercontent.com/medium.jpg' },
    },
    customUrl: '@mychannel',
  },
  statistics: { subscriberCount: '10', viewCount: '100', videoCount: '5' },
};

import { GET } from '@/app/api/google-oauth/callback/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { hashOAuthState } from '@/lib/oauth-connect';
import { makeOAuthStateStore, type FakeOAuthStateStore } from '@/test/oauth-state-store';
import { decodeOAuthState, verifyOAuthNonce, oauthPopupResponse } from '@/lib/oauth-utils';
import { upsertSocialAccount, getSocialAccountTokens } from '@/lib/social-accounts';
import { AccountNotFoundError } from '@/lib/errors';
import { createGoogleOAuth2Client } from '@/lib/youtube';
import { logger } from '@/lib/logger';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { resetYouTubeRetentionWindows } from '@/lib/metrics/reset-retention';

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
  return new NextRequest(`http://localhost/api/google-oauth/callback${query}`);
}

const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.force-ssl',
];
const FULL_GRANTED_SCOPE = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  ...YOUTUBE_SCOPES,
  'https://www.googleapis.com/auth/yt-analytics.readonly',
].join(' ');

function tokenScopeMock(scope: string | undefined): void {
  vi.mocked(createGoogleOAuth2Client).mockResolvedValue({
    getToken: vi.fn().mockResolvedValue({
      tokens: {
        access_token: 'at',
        refresh_token: 'rt',
        token_type: 'Bearer',
        expiry_date: 12345,
        scope,
      },
    }),
    setCredentials: vi.fn(),
  } as never);
}

function connectUrlState(ownerId: string): { store: FakeOAuthStateStore; hash: string } {
  const store = makeOAuthStateStore();
  const hash = hashOAuthState('s');
  store.rows.set(hash, {
    state_hash: hash,
    user_id: ownerId,
    provider: 'youtube',
    nonce: 'n',
    redirect_uri: 'https://post-engineer.com/api/google-oauth/callback',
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

describe('/api/google-oauth/callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyOAuthNonce).mockReturnValue(true);
    vi.mocked(decodeOAuthState).mockReturnValue({
      api_key_id: 'key-1',
      provider: 'youtube',
      nonce: 'n',
    } as never);
    vi.mocked(upsertSocialAccount).mockResolvedValue({} as never);
    vi.mocked(getSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'old' }, account: {} } as never);
    vi.mocked(createGoogleOAuth2Client).mockResolvedValue({
      getToken: vi.fn().mockResolvedValue({
        tokens: {
          access_token: 'at',
          refresh_token: 'rt',
          token_type: 'Bearer',
          expiry_date: 12345,
        },
      }),
      setCredentials: vi.fn(),
    } as never);
    vi.mocked(oauthPopupResponse).mockReturnValue(new Response('popup') as never);
    channelsList.mockReset();
    channelsList.mockResolvedValue({ data: { items: [CHANNEL] } });
    vi.mocked(reportProfileFetched).mockReset();
    vi.mocked(reportProfileFetchFailed).mockReset();
  });

  it('returns error popup on oauth error param', async () => {
    const res = await GET(makeRequest('?error=access_denied'));
    expect(await res.text()).toBe('popup');
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('access_denied') }),
    );
  });

  it('returns error popup when code missing', async () => {
    await GET(makeRequest('?'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: 'Missing authorization code' }),
    );
  });

  it('returns error popup when not logged in', async () => {
    sessionMock(false);
    await GET(makeRequest('?code=c'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('Authentication required') }),
    );
  });

  it('returns error popup when nonce invalid', async () => {
    sessionMock(true);
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('Invalid or expired') }),
    );
  });

  it('persists account and returns success popup', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    const res = await GET(makeRequest('?code=c&state=s'));
    expect(await res.text()).toBe('popup');
    expect(upsertSocialAccount).toHaveBeenCalledTimes(1);
    expect(resetYouTubeRetentionWindows).toHaveBeenCalledWith('user-1', 'chan-1');
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-success',
      expect.objectContaining({ account: expect.objectContaining({ channelId: 'chan-1' }) }),
    );
  });

  it('stores the medium avatar, channel name and sync stamp, and reports the profile', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    await GET(makeRequest('?code=c&state=s'));
    expect(channelsList).toHaveBeenCalledWith({ part: ['snippet', 'statistics'], mine: true }, { timeout: 15_000 });
    expect(upsertSocialAccount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        providerAccountId: 'chan-1',
        accountName: 'My Channel',
        accountMetadata: expect.objectContaining({
          thumbnail: 'https://yt3.googleusercontent.com/medium.jpg',
          customUrl: '@mychannel',
          profileSyncedAt: expect.any(String),
        }),
      }),
    );
    expect(reportProfileFetched).toHaveBeenCalledWith('youtube', 'connect', {
      accountName: 'My Channel',
      pictureUrl: 'https://yt3.googleusercontent.com/medium.jpg',
    });
  });

  it('fails the connect (no placeholder row) when the channel read throws', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    tokenScopeMock(FULL_GRANTED_SCOPE);
    const failure = new Error('quota');
    channelsList.mockRejectedValue(failure);
    await GET(makeRequest('?code=c&state=s'));
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[youtube-oauth] channel read failed', failure, {
      user_id: 'user-1',
      grantedScopes: FULL_GRANTED_SCOPE.split(' '),
    });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('youtube', 'connect', failure, 'user-1');
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      { error: 'Could not read your YouTube channel. Please try again.' },
    );
  });

  it('warns with the permission to tick when consent omits the YouTube scopes', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    const granted = ['openid', 'https://www.googleapis.com/auth/userinfo.email'];
    tokenScopeMock(granted.join(' '));
    await GET(makeRequest('?code=c&state=s'));
    expect(channelsList).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[youtube-oauth] YouTube permission not granted', {
      user_id: 'user-1',
      grantedScopes: granted,
      missingScopes: YOUTUBE_SCOPES,
    });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'youtube',
      'connect',
      expect.objectContaining({ message: expect.stringContaining('YOUTUBE_SCOPE_NOT_GRANTED') }),
      'user-1',
    );
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      { error: expect.stringContaining('tick the YouTube permission') },
    );
  });

  it('warns with the permission to tick when the channel read rejects insufficient scopes', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    tokenScopeMock(undefined);
    const failure = Object.assign(new Error('Request had insufficient authentication scopes.'), {
      response: {
        status: 403,
        data: { error: { details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } },
      },
    });
    channelsList.mockRejectedValue(failure);
    await GET(makeRequest('?code=c&state=s'));
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[youtube-oauth] YouTube permission not granted', {
      user_id: 'user-1',
      grantedScopes: null,
      missingScopes: YOUTUBE_SCOPES,
    });
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      { error: expect.stringContaining('tick the YouTube permission') },
    );
  });

  it('connects end to end on full consent', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    tokenScopeMock(FULL_GRANTED_SCOPE);
    await GET(makeRequest('?code=c&state=s'));
    expect(channelsList).toHaveBeenCalledTimes(1);
    expect(upsertSocialAccount).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-success',
      expect.objectContaining({ account: expect.objectContaining({ channelId: 'chan-1' }) }),
    );
  });

  it('fails the connect when the Google account has no YouTube channel', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    channelsList.mockResolvedValue({ data: { items: [] } });
    await GET(makeRequest('?code=c&state=s'));
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'youtube',
      'connect',
      expect.objectContaining({ message: 'YOUTUBE_NO_CHANNEL: no channel' }),
      'user-1',
    );
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: expect.stringContaining('has no YouTube channel') }),
    );
  });

  it('returns error popup when token exchange fails', async () => {
    sessionMock(true);
    vi.mocked(createGoogleOAuth2Client).mockRejectedValue(new Error('token fail'));
    await GET(makeRequest('?code=c&state=s'));
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'youtube',
      'connect',
      expect.objectContaining({ message: 'token fail' }),
      'user-1',
    );
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: 'token fail' }),
    );
  });

  it('logs the failure when the callback flow throws', async () => {
    sessionMock(true);
    vi.mocked(createGoogleOAuth2Client).mockRejectedValue(new Error('token fail'));
    await GET(makeRequest('?code=c&state=s'));
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('callback failed'),
      expect.objectContaining({ message: 'token fail' }),
    );
  });

  it('fails the connect without saving when Google omits the access token', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    vi.mocked(createGoogleOAuth2Client).mockResolvedValue({
      getToken: vi.fn().mockResolvedValue({ tokens: { refresh_token: 'rt' } }),
      setCredentials: vi.fn(),
    } as never);
    await GET(makeRequest('?code=c&state=s'));
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'youtube',
      'connect',
      expect.objectContaining({ message: 'Google did not return an access token. Please try connecting again.' }),
      'user-1',
    );
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: 'Google did not return an access token. Please try connecting again.' }),
    );
  });

  it('preserves the stored refresh token when Google omits one on reconnect', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    vi.mocked(createGoogleOAuth2Client).mockResolvedValue({
      getToken: vi.fn().mockResolvedValue({ tokens: { access_token: 'at', token_type: 'Bearer', expiry_date: 12345 } }),
      setCredentials: vi.fn(),
    } as never);
    vi.mocked(getSocialAccountTokens).mockResolvedValueOnce({
      tokens: { access_token: 'old', refresh_token: 'stored-refresh' },
      account: {},
    } as never);
    await GET(makeRequest('?code=c&state=s'));
    expect(getSocialAccountTokens).toHaveBeenCalledWith(expect.anything(), 'user-1', 'youtube', 'chan-1');
    expect(upsertSocialAccount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        tokens: expect.objectContaining({ access_token: 'at', refresh_token: 'stored-refresh' }),
      }),
    );
  });

  it('omits refresh_token instead of storing an empty string for a new account', async () => {
    sessionMock(true);
    serviceKeyMock(true);
    vi.mocked(createGoogleOAuth2Client).mockResolvedValue({
      getToken: vi.fn().mockResolvedValue({ tokens: { access_token: 'at' } }),
      setCredentials: vi.fn(),
    } as never);
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(new AccountNotFoundError('missing'));
    await GET(makeRequest('?code=c&state=s'));
    const call = vi.mocked(upsertSocialAccount).mock.calls[0]?.[1];
    expect(call?.tokens).toMatchObject({ access_token: 'at' });
    expect(call?.tokens).not.toHaveProperty('refresh_token');
  });

  it('MCP flow: the signed-in owner consumes the state and persists with the session client', async () => {
    const sessionClient = sessionAs('api-key-owner');
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    const { store, hash } = connectUrlState('api-key-owner');
    const res = await GET(makeRequest('?code=c&state=s'));
    expect(await res.text()).toBe('popup');
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-success',
      expect.objectContaining({ account: expect.objectContaining({ channelId: 'chan-1' }) }),
    );
    expect(store.rows.has(hash)).toBe(false);
    expect(upsertSocialAccount).toHaveBeenCalledWith(
      sessionClient,
      expect.objectContaining({ userId: 'api-key-owner', provider: 'youtube' }),
    );
    expect(store.tables).toEqual(['oauth_states']);
  });

  it('MCP flow: another signed-in user cannot complete the owner connect URL', async () => {
    sessionAs('victim-session-user');
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    const { store, hash } = connectUrlState('attacker-user');
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: 'Invalid or expired OAuth state.' }),
    );
    expect(createGoogleOAuth2Client).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(store.rows.has(hash)).toBe(true);
  });

  it('MCP flow: a browser without a session cannot complete the connect URL', async () => {
    sessionAs(null);
    vi.mocked(verifyOAuthNonce).mockReturnValue(false);
    const { store, hash } = connectUrlState('api-key-owner');
    await GET(makeRequest('?code=c&state=s'));
    expect(oauthPopupResponse).toHaveBeenCalledWith(
      'youtube-oauth-error',
      expect.objectContaining({ error: 'Authentication required. Please log in.' }),
    );
    expect(createGoogleOAuth2Client).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(store.rows.has(hash)).toBe(true);
  });
});
