import { createHash } from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  KICK_SCOPES,
  buildKickAuthUrl,
  exchangeKickCode,
  fetchKickChannel,
  fetchKickProfile,
  kickCodeChallenge,
  refreshKickAccessToken,
  updateKickChannel,
} from '@/lib/kick';
import { KickError } from '@/lib/errors';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function call(index: number): { url: URL; init: RequestInit } {
  const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
  return { url: new URL(url), init };
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubEnv('KICK_CLIENT_ID', 'kick-cid');
  vi.stubEnv('KICK_CLIENT_SECRET', 'kick-secret');
  vi.stubEnv('KICK_REDIRECT_URI', 'https://app.example/api/kick-auth/callback');
});

describe('buildKickAuthUrl', () => {
  it('requests the live scopes with PKCE S256 at id.kick.com', () => {
    const { authUrl, codeVerifier } = buildKickAuthUrl('st-1');
    const url = new URL(authUrl);
    expect(`${url.origin}${url.pathname}`).toBe('https://id.kick.com/oauth/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('kick-cid');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example/api/kick-auth/callback');
    expect(url.searchParams.get('scope')).toBe('user:read channel:read channel:write streamkey:read');
    expect(url.searchParams.get('state')).toBe('st-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(codeVerifier, 'utf8').digest('base64url'),
    );
    expect(kickCodeChallenge(codeVerifier)).toBe(url.searchParams.get('code_challenge'));
    expect(KICK_SCOPES).toContain('streamkey:read');
  });

  it('fails fast when the client id is missing', () => {
    vi.stubEnv('KICK_CLIENT_ID', undefined);
    expect(() => buildKickAuthUrl('st-1')).toThrow('KICK_ENV_MISSING: KICK_CLIENT_ID');
  });
});

describe('exchangeKickCode', () => {
  it('sends code, verifier and client secret to the token endpoint', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        access_token: 'kick-access',
        refresh_token: 'kick-refresh',
        expires_in: 7200,
        token_type: 'Bearer',
        scope: 'user:read channel:read channel:write streamkey:read',
      }),
    );
    const token = await exchangeKickCode('code-1', 'verifier-1');
    expect(token).toEqual({
      accessToken: 'kick-access',
      refreshToken: 'kick-refresh',
      expiresIn: 7200,
      tokenType: 'Bearer',
      scope: 'user:read channel:read channel:write streamkey:read',
    });
    const first = call(0);
    expect(`${first.url.origin}${first.url.pathname}`).toBe('https://id.kick.com/oauth/token');
    const body = new URLSearchParams(String(first.init.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('code-1');
    expect(body.get('code_verifier')).toBe('verifier-1');
    expect(body.get('client_id')).toBe('kick-cid');
    expect(body.get('client_secret')).toBe('kick-secret');
    expect(body.get('redirect_uri')).toBe('https://app.example/api/kick-auth/callback');
  });

  it('refreshes with the client secret and never echoes it on failure', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: 'invalid_grant', error_description: 'bad kick-secret value' }, 400),
    );
    await expect(refreshKickAccessToken('kick-refresh')).rejects.toThrow(KickError);
    const body = new URLSearchParams(String(call(0).init.body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('kick-refresh');
    expect(body.get('client_secret')).toBe('kick-secret');
    mockFetch.mockResolvedValueOnce(jsonResponse({ error_description: 'bad kick-secret value' }, 400));
    const failure = await refreshKickAccessToken('kick-refresh').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KickError);
    expect((failure as Error).message).not.toContain('kick-secret');
  });

  it('fails fast when the client secret is missing', async () => {
    vi.stubEnv('KICK_CLIENT_SECRET', '');
    await expect(exchangeKickCode('code-1', 'verifier-1')).rejects.toThrow(
      'KICK_ENV_MISSING: KICK_CLIENT_SECRET',
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('fetchKickProfile', () => {
  it('reads the authenticated user from the data array', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: [{ user_id: 12345, name: 'Streamer', profile_picture: 'https://files.kick.com/a.webp' }],
      }),
    );
    await expect(fetchKickProfile('kick-access')).resolves.toEqual({
      userId: '12345',
      name: 'Streamer',
      profilePictureUrl: 'https://files.kick.com/a.webp',
    });
    expect(call(0).url.toString()).toBe('https://api.kick.com/public/v1/users');
    expect((call(0).init.headers as Record<string, string>).Authorization).toBe('Bearer kick-access');
  });

  it('rejects an empty data array', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));
    await expect(fetchKickProfile('kick-access')).rejects.toThrow('KICK_PROFILE_FAILED: missing data');
  });
});

describe('fetchKickChannel', () => {
  it('returns the ingest url and key from the stream object', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            broadcaster_user_id: 12345,
            slug: 'streamer',
            stream_title: 'Old title',
            category: { id: 15, name: 'Just Chatting', thumbnail: '' },
            stream: {
              url: 'rtmps://ingest.example/app',
              key: 'live-key-1',
              is_live: true,
              viewer_count: 42,
            },
          },
        ],
      }),
    );
    await expect(fetchKickChannel('kick-access')).resolves.toEqual({
      broadcasterUserId: '12345',
      slug: 'streamer',
      streamTitle: 'Old title',
      categoryId: 15,
      streamUrl: 'rtmps://ingest.example/app',
      streamKey: 'live-key-1',
      isLive: true,
      viewerCount: 42,
    });
    expect(call(0).url.toString()).toBe('https://api.kick.com/public/v1/channels');
  });

  it('reports a null key when the token lacks streamkey:read', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            broadcaster_user_id: 12345,
            slug: 'streamer',
            stream_title: '',
            category: { id: 0, name: '', thumbnail: '' },
            stream: { url: 'rtmps://ingest.example/app', is_live: false, viewer_count: 0 },
          },
        ],
      }),
    );
    const channel = await fetchKickChannel('kick-access');
    expect(channel.streamKey).toBeNull();
    expect(channel.isLive).toBe(false);
  });
});

describe('updateKickChannel', () => {
  it('patches the stream title and accepts a 204 with no body', async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(updateKickChannel('kick-access', { title: 'New title' })).resolves.toBeUndefined();
    const first = call(0);
    expect(first.url.toString()).toBe('https://api.kick.com/public/v1/channels');
    expect(first.init.method).toBe('PATCH');
    expect(JSON.parse(String(first.init.body))).toEqual({ stream_title: 'New title' });
  });

  it('includes the category id when given and scrubs the token on failure', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ message: 'denied for kick-access' }, 403));
    const failure = await updateKickChannel('kick-access', { title: 'T', categoryId: 15 }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(KickError);
    expect((failure as Error).message).not.toContain('kick-access');
    expect(JSON.parse(String(call(0).init.body))).toEqual({ stream_title: 'T', category_id: 15 });
  });
});
