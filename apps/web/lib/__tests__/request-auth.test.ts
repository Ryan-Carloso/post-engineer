import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { requireSupabaseSession, requireWebSession } from '../request-auth';
import { isWebSessionRejection } from '../web-session-rejection';
import { peekResolvedSessionUser } from '../session-user-cache';
import { getMcpResource } from '../oauth/config';
import * as apiKeysModule from '../api-keys';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

const accountExists = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/lib/access', () => ({ accountExists }));

const noteMcpToolCaller = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mcp-tool-telemetry', () => ({ noteMcpToolCaller }));

import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

describe('requireSupabaseSession', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    noteMcpToolCaller.mockClear();
  });

  it('authenticates via valid Bearer API key in request header', async () => {
    const mockServiceClient = {} as unknown as SupabaseClient;
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mockServiceClient);
    vi.spyOn(apiKeysModule, 'resolveApiKey').mockResolvedValue({
      userId: 'user-api-key-123',
      keyId: 'key-1',
    });

    const request = new Request('http://localhost:3434/api/videos/generate-and-schedule', {
      headers: {
        authorization: 'Bearer pe_live_1234567890abcdef1234567890abcdef',
      },
    });

    const result = await requireSupabaseSession(request);
    expect(result.error).toBeNull();
    expect(result.auth?.userId).toBe('user-api-key-123');
    expect(result.auth?.isApiKey).toBe(true);
    expect(result.auth).not.toHaveProperty('personaIds');
    expect(noteMcpToolCaller).toHaveBeenCalledWith(request, 'user-api-key-123', 'api_key');
  });

  it('remembers the resolved user on the request for the reporting layer', async () => {
    const mockServiceClient = {} as unknown as SupabaseClient;
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mockServiceClient);
    vi.spyOn(apiKeysModule, 'resolveApiKey').mockResolvedValue({
      userId: 'user-api-key-123',
      keyId: 'key-1',
    });

    const request = new Request('http://localhost:3434/api/videos/generate-and-schedule', {
      headers: {
        authorization: 'Bearer pe_live_1234567890abcdef1234567890abcdef',
      },
    });

    await requireSupabaseSession(request);
    expect(peekResolvedSessionUser(request)).toEqual({ userId: 'user-api-key-123' });
  });

  it('rejects invalid Bearer API key with 401', async () => {
    const mockServiceClient = {} as unknown as SupabaseClient;
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mockServiceClient);
    vi.spyOn(apiKeysModule, 'resolveApiKey').mockResolvedValue(null);

    const request = new Request('http://localhost:3434/api/videos/generate-and-schedule', {
      headers: {
        authorization: 'Bearer pe_live_invalid_key_1234567890abcdef',
      },
    });

    const result = await requireSupabaseSession(request);
    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(401);
    expect(noteMcpToolCaller).not.toHaveBeenCalled();
  });

  it('authenticates via cookie session when no API key header is present', async () => {
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({
          data: { claims: { sub: 'user-cookie-456' } },
          error: null,
        }),
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'cookie-session-token' } },
          error: null,
        }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const result = await requireSupabaseSession();
    expect(result.error).toBeNull();
    expect(result.auth?.userId).toBe('user-cookie-456');
    expect(result.auth?.accessToken).toBe('cookie-session-token');
  });

  it('never records MCP tool telemetry for a cookie session, even with the MCP headers', async () => {
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'user-cookie-456' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'cookie-session-token' } },
          error: null,
        }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const request = new Request('http://localhost:3434/api/persona/list', {
      headers: { 'x-mcp-tool': 'personas' },
    });
    const result = await requireSupabaseSession(request);
    expect(result.auth?.userId).toBe('user-cookie-456');
    expect(noteMcpToolCaller).not.toHaveBeenCalled();
  });

  it('carries the display name from user_metadata on cookie sessions', async () => {
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({
          data: { claims: { sub: 'user-cookie-456', user_metadata: { full_name: 'Test User' } } },
          error: null,
        }),
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'cookie-session-token' } },
          error: null,
        }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const result = await requireSupabaseSession();
    expect(result.auth?.displayName).toBe('Test User');
  });

  it('falls back through name keys in user_metadata (full_name, name, display_name, user_name)', async () => {
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({
          data: {
            claims: {
              sub: 'user-cookie-456',
              user_metadata: { name: 'Plain Name', user_name: 'nick' },
            },
          },
          error: null,
        }),
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'cookie-session-token' } },
          error: null,
        }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const result = await requireSupabaseSession();
    expect(result.auth?.displayName).toBe('Plain Name');
  });

  it('leaves displayName undefined when user_metadata carries no name', async () => {
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({
          data: { claims: { sub: 'user-cookie-456', user_metadata: { avatar_url: 'x' } } },
          error: null,
        }),
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'cookie-session-token' } },
          error: null,
        }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const result = await requireSupabaseSession();
    expect(result.auth?.displayName).toBeUndefined();
  });
});

describe('requireSupabaseSession with OAuth access tokens', () => {
  const ENV_KEYS = ['MCP_OAUTH_PRIVATE_KEY_PEM', 'NEXT_PUBLIC_APP_URL'] as const;
  const previousEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
    const { generateKeyPair, exportPKCS8 } = await import('jose');
    const { privateKey } = await generateKeyPair('ES256', { extractable: true });
    process.env.MCP_OAUTH_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
    process.env.NEXT_PUBLIC_APP_URL = 'https://post-engineer.test';
    const { clearOAuthKeysCache } = await import('../oauth/keys');
    clearOAuthKeysCache();
  });

  afterAll(async () => {
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    const { clearOAuthKeysCache } = await import('../oauth/keys');
    clearOAuthKeysCache();
  });

  it('authenticates via a valid OAuth access token', async () => {
    const { getOAuthKeys } = await import('../oauth/keys');
    const { mintAccessToken } = await import('../oauth/tokens');
    const keys = await getOAuthKeys();
    const token = await mintAccessToken(keys, {
      sub: 'user-oauth-789',
      clientId: 'mcp_client_abc',
      scope: 'mcp:tools',
      resource: getMcpResource(),
    });

    const request = new Request('http://localhost:3434/api/persona/list', {
      headers: { authorization: `Bearer ${token}` },
    });
    const result = await requireSupabaseSession(request);
    expect(result.error).toBeNull();
    expect(result.auth?.userId).toBe('user-oauth-789');
    expect(result.auth?.isOAuth).toBe(true);
    expect(noteMcpToolCaller).toHaveBeenCalledWith(request, 'user-oauth-789', 'oauth');
  });

  it('refuses an OAuth access token whose account was deleted', async () => {
    const { getOAuthKeys } = await import('../oauth/keys');
    const { mintAccessToken } = await import('../oauth/tokens');
    const token = await mintAccessToken(await getOAuthKeys(), {
      sub: 'user-deleted',
      clientId: 'mcp_client_abc',
      scope: 'mcp:tools',
      resource: getMcpResource(),
    });
    accountExists.mockResolvedValueOnce(false);
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: { getClaims: vi.fn().mockResolvedValue({ data: null, error: null }) },
    } as never);
    const result = await requireSupabaseSession(
      new Request('http://localhost:3434/api/persona/list', { headers: { authorization: `Bearer ${token}` } }),
    );
    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(401);
    expect(accountExists).toHaveBeenLastCalledWith('user-deleted');
  });

  it('rejects an OAuth access token without the mcp:tools scope on web API routes', async () => {
    const { getOAuthKeys } = await import('../oauth/keys');
    const { mintAccessToken } = await import('../oauth/tokens');
    const keys = await getOAuthKeys();
    const token = await mintAccessToken(keys, {
      sub: 'user-oauth-789',
      clientId: 'mcp_client_abc',
      scope: 'offline_access',
      resource: getMcpResource(),
    });
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: null, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);
    noteMcpToolCaller.mockClear();

    const request = new Request('http://localhost:3434/api/persona', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    const result = await requireSupabaseSession(request);
    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(401);
    expect(noteMcpToolCaller).not.toHaveBeenCalled();
  });

  it('authenticates an OAuth access token carrying mcp:tools alongside offline_access', async () => {
    const { getOAuthKeys } = await import('../oauth/keys');
    const { mintAccessToken } = await import('../oauth/tokens');
    const keys = await getOAuthKeys();
    const token = await mintAccessToken(keys, {
      sub: 'user-oauth-789',
      clientId: 'mcp_client_abc',
      scope: 'offline_access mcp:tools',
      resource: getMcpResource(),
    });

    const request = new Request('http://localhost:3434/api/persona/list', {
      headers: { authorization: `Bearer ${token}` },
    });
    const result = await requireSupabaseSession(request);
    expect(result.error).toBeNull();
    expect(result.auth?.userId).toBe('user-oauth-789');
    expect(result.auth?.isOAuth).toBe(true);
  });

  it('verifies the cookie session from the JWT claims and never fetches the user record', async () => {
    const getUser = vi.fn();
    const getClaims = vi.fn().mockResolvedValue({ data: { claims: { sub: 'user-cookie-456' } }, error: null });
    const mockServerClient = {
      auth: {
        getClaims,
        getUser,
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: 'cookie-session-token' } },
          error: null,
        }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const result = await requireSupabaseSession();
    expect(result.auth?.userId).toBe('user-cookie-456');
    expect(getClaims).toHaveBeenCalledTimes(1);
    expect(getUser).not.toHaveBeenCalled();
  });

  it('rejects the cookie session with 401 when the JWT claims fail verification', async () => {
    const getSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'cookie-session-token' } },
      error: null,
    });
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({
          data: null,
          error: { name: 'AuthInvalidJwtError', status: 400, message: 'Invalid JWT signature' },
        }),
        getSession,
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const result = await requireSupabaseSession();
    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(401);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('rejects the cookie session with 401 when the verified claims carry no subject', async () => {
    const getSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: 'cookie-session-token' } },
      error: null,
    });
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: '', role: 'anon' } }, error: null }),
        getSession,
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockServerClient as unknown as SupabaseClient);

    const result = await requireSupabaseSession();
    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(401);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('falls through to session auth when the OAuth token is invalid', async () => {
    const mockServerClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: null, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      },
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(
      mockServerClient as unknown as SupabaseClient,
    );

    const request = new Request('http://localhost:3434/api/persona/list', {
      headers: { authorization: 'Bearer invalid.oauth.token' },
    });
    const result = await requireSupabaseSession(request);
    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(401);
  });
});

describe('requireSupabaseSession with an x-mcp-version header', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    noteMcpToolCaller.mockClear();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('authenticates an MCP request with any version while REQUIRED_MCP_VERSION is unset', async () => {
    vi.stubEnv('REQUIRED_MCP_VERSION', undefined);
    vi.mocked(createSupabaseServiceClient).mockReturnValue({} as unknown as SupabaseClient);
    vi.spyOn(apiKeysModule, 'resolveApiKey').mockResolvedValue({
      userId: 'user-api-key-123',
      keyId: 'key-1',
    });
    const request = new Request('http://localhost:3434/api/prompts', {
      headers: {
        authorization: 'Bearer pe_live_1234567890abcdef1234567890abcdef',
        'x-mcp-version': '0.0.1',
      },
    });

    const result = await requireSupabaseSession(request);
    expect(result.error).toBeNull();
    expect(result.auth?.userId).toBe('user-api-key-123');
    expect(result.auth?.isApiKey).toBe(true);
  });
});

describe('requireWebSession', () => {
  const cookieClient = () => ({
    auth: {
      getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'user-cookie-456' } }, error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'cookie-session-token' } }, error: null }),
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-cookie-456' } }, error: null }),
    },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    noteMcpToolCaller.mockClear();
  });

  it('accepts a signed-in web cookie session', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue(cookieClient() as unknown as SupabaseClient);

    const request = new Request('https://post-engineer.test/api/wordpress-connect', { method: 'POST' });
    const result = await requireWebSession(request);

    expect(result.error).toBeNull();
    expect(result.auth?.userId).toBe('user-cookie-456');
    expect(result.auth?.accessToken).toBe('cookie-session-token');
    expect(result.auth?.isApiKey).toBeUndefined();
    expect(result.auth?.isOAuth).toBeUndefined();
    expect(isWebSessionRejection(request)).toBe(false);
  });

  it.each([
    ['an API key', { authorization: 'Bearer pe_live_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }],
    ['an x-api-key header', { 'x-api-key': 'pe_live_cccccccccccccccccccccccccccccccc' }],
    ['an OAuth JWT', { authorization: 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c2VyLWlkIn0.signature' }],
  ])('rejects %s with 403 and never resolves or logs the credential', async (_name, headers) => {
    const request = new Request('https://post-engineer.test/api/wordpress-connect', {
      method: 'POST',
      headers,
    });

    const result = await requireWebSession(request);

    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(403);
    expect(await result.error?.json()).toMatchObject({ success: false, code: 'BROWSER_SESSION_REQUIRED' });
    expect(isWebSessionRejection(request)).toBe(true);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
    expect(noteMcpToolCaller).not.toHaveBeenCalled();
  });

  it('returns 401 when no web session cookie is present', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: null, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      },
    } as unknown as SupabaseClient);

    const request = new Request('https://post-engineer.test/api/wordpress-connect', { method: 'POST' });
    const result = await requireWebSession(request);

    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(401);
  });
});

describe('confirmSession', () => {
  function cookieSession(getUser: () => Promise<unknown>) {
    const auth = {
      getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'token' } }, error: null }),
      getUser: vi.fn(getUser),
    };
    vi.mocked(createSupabaseServerClient).mockResolvedValue({ auth } as never);
    return auth;
  }

  const request = () => new Request('http://localhost:3434/api/api-keys', { method: 'POST' });
  const live = async () => ({ data: { user: { id: 'user-1' } }, error: null });

  it.each([
    ['requireSupabaseSession', requireSupabaseSession],
    ['requireWebSession', requireWebSession],
  ])('%s accepts a session the auth server still knows', async (_name, check) => {
    const auth = cookieSession(live);
    const result = await check(request(), { confirmSession: true });
    expect(result.auth?.userId).toBe('user-1');
    expect(auth.getUser).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['ended', { data: { user: null }, error: { name: 'AuthApiError', status: 403 } }, 401],
    ['of another user', { data: { user: { id: 'user-2' } }, error: null }, 401],
    ['that cannot be checked right now', { data: { user: null }, error: { name: 'AuthApiError', status: 503 } }, 503],
  ])('refuses a session %s', async (_label, answer, status) => {
    cookieSession(async () => answer);
    const result = await requireSupabaseSession(request(), { confirmSession: true });
    expect(result.auth).toBeNull();
    expect(result.error?.status).toBe(status);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('asks the auth server by itself on a %s', async (method) => {
    const auth = cookieSession(async () => ({ data: { user: null }, error: { name: 'AuthApiError', status: 403 } }));
    for (const check of [requireSupabaseSession, requireWebSession]) {
      const result = await check(new Request('http://localhost:3434/api/persona', { method }));
      expect(result.error?.status).toBe(401);
    }
    expect(auth.getUser).toHaveBeenCalledTimes(2);
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])('does not ask the auth server on a %s', async (method) => {
    const auth = cookieSession(live);
    for (const check of [requireSupabaseSession, requireWebSession]) {
      const result = await check(new Request('http://localhost:3434/api/persona', { method }));
      expect(result.auth?.userId).toBe('user-1');
    }
    expect(auth.getUser).not.toHaveBeenCalled();
  });

  it('does not ask the auth server without a request or when the route opts out', async () => {
    const auth = cookieSession(live);
    await requireSupabaseSession();
    await requireSupabaseSession(request(), { confirmSession: false });
    expect(auth.getUser).not.toHaveBeenCalled();
  });
});
