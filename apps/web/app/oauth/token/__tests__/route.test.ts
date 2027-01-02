import { describe, it, expect, beforeAll, afterAll, beforeEach, vi, afterEach } from 'vitest';
import { generateKeyPair, exportPKCS8 } from 'jose';
import { POST } from '../route';
import { clearOAuthKeysCache } from '@/lib/oauth/keys';
import { getOAuthKeys } from '@/lib/oauth/keys';
import { mintAuthorizationCode, mintRefreshToken } from '@/lib/oauth/tokens';
import { getMcpResource } from '@/lib/oauth/config';

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

const refreshVerify = vi.hoisted(() => ({ failNext: false }));

vi.mock('@/lib/oauth/tokens', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/oauth/tokens')>();
  return {
    ...actual,
    verifyRefreshToken: async (...args: Parameters<typeof actual.verifyRefreshToken>) => {
      if (refreshVerify.failNext) {
        refreshVerify.failNext = false;
        throw new Error('refresh token verification failed');
      }
      return actual.verifyRefreshToken(...args);
    },
  };
});

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';

interface RefreshRecord {
  jti: string;
  consumedAt: number | null;
  expiresAt: number;
}

const refreshStore = new Map<string, RefreshRecord>();
const usedCodes = new Set<string>();
const clients = { registered: true, failing: false };

function clientLookup(): unknown {
  const maybeSingle = async () =>
    clients.failing
      ? { data: null, error: { message: 'client store down' } }
      : { data: clients.registered ? { client_id: 'mcp_client_abc' } : null, error: null };
  return { select: () => ({ eq: () => ({ maybeSingle }) }) };
}

function installServiceClientMock(): void {
  vi.mocked(createSupabaseServiceClient).mockReturnValue({
    from: clientLookup,
    rpc: vi.fn(async (fn: string, args: Record<string, string>) => {
      if (fn === 'redeem_mcp_authorization_code') {
        if (usedCodes.has(args.p_code_jti)) return { data: false, error: null };
        usedCodes.add(args.p_code_jti);
        if (args.p_refresh_jti !== null) {
          refreshStore.set(args.p_refresh_jti, {
            jti: args.p_refresh_jti,
            consumedAt: null,
            expiresAt: Date.parse(args.p_refresh_expires_at),
          });
        }
        return { data: true, error: null };
      }
      if (fn === 'rotate_mcp_refresh_token') {
        const record = refreshStore.get(args.p_old_jti);
        const usable =
          record !== undefined && record.consumedAt === null && record.expiresAt > Date.now();
        if (!usable) return { data: false, error: null };
        record.consumedAt = Date.now();
        if (!refreshStore.has(args.p_new_jti)) {
          refreshStore.set(args.p_new_jti, {
            jti: args.p_new_jti,
            consumedAt: null,
            expiresAt: Date.parse(args.p_expires_at),
          });
        }
        return { data: true, error: null };
      }
      return { data: null, error: { message: `unknown rpc ${fn}` } };
    }),
  } as never);
}

const ENV_KEYS = ['MCP_OAUTH_PRIVATE_KEY_PEM', 'NEXT_PUBLIC_APP_URL'] as const;
const previousEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const key of ENV_KEYS) previousEnv[key] = process.env[key];
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  process.env.MCP_OAUTH_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
  process.env.NEXT_PUBLIC_APP_URL = 'https://post-engineer.test';
  clearOAuthKeysCache();
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
  clearOAuthKeysCache();
});

beforeEach(() => {
  refreshStore.clear();
  usedCodes.clear();
  clients.registered = true;
  clients.failing = false;
  refreshVerify.failNext = false;
  installServiceClientMock();
});

function form(body: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request('https://post-engineer.test/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(body),
  });
}

function jsonBody(body: Record<string, string>): Request {
  return new Request('https://post-engineer.test/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

async function freshCode(scope = 'mcp:tools offline_access', clientId = 'mcp_client_abc'): Promise<string> {
  const keys = await getOAuthKeys();
  return mintAuthorizationCode(keys, {
    sub: 'user-1',
    clientId,
    redirectUri: 'https://chatgpt.com/connector/callback',
    scope,
    resource: getMcpResource(),
    codeChallenge: CHALLENGE,
  });
}

const OWN_RATE_BUCKET = { 'x-vercel-forwarded-for': '10.250.0.2' };

function exchange(code: string, clientId = 'mcp_client_abc'): Promise<Response> {
  return POST(
    form({
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://chatgpt.com/connector/callback',
      client_id: clientId,
      code_verifier: VERIFIER,
    }, OWN_RATE_BUCKET),
  );
}

function renew(refreshToken: unknown): Promise<Response> {
  return POST(form({ grant_type: 'refresh_token', refresh_token: String(refreshToken) }, OWN_RATE_BUCKET));
}

async function refreshTokenOf(response: Response): Promise<unknown> {
  return ((await response.json()) as Record<string, unknown>).refresh_token;
}

describe('POST /oauth/token for a client that was removed', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL', '1');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuses to exchange its code', async () => {
    const code = await freshCode();
    clients.registered = false;
    const response = await exchange(code);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_grant' });
    expect(refreshStore.size).toBe(0);
  });

  it('refuses to renew its access', async () => {
    const refreshToken = await refreshTokenOf(await exchange(await freshCode()));
    clients.registered = false;
    const response = await renew(refreshToken);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_grant' });
    expect(refreshStore.size).toBe(1);
  });

  it('answers server_error and keeps the grants usable when the client cannot be looked up', async () => {
    const code = await freshCode();
    clients.failing = true;
    expect((await exchange(code)).status).toBe(500);
    clients.failing = false;
    const refreshToken = await refreshTokenOf(await exchange(code));
    clients.failing = true;
    const failed = await renew(refreshToken);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'server_error' });
    clients.failing = false;
    expect((await renew(refreshToken)).status).toBe(200);
  });

  it('keeps a client identified by a URL working, since it has no row', async () => {
    const clientId = 'https://chatgpt.com/mcp-client.json';
    const code = await freshCode(undefined, clientId);
    clients.registered = false;
    const exchanged = await exchange(code, clientId);
    expect(exchanged.status).toBe(200);
    expect((await renew(await refreshTokenOf(exchanged))).status).toBe(200);
  });
});

describe('POST /oauth/token', () => {
  it('logs when the OAuth signing keys are unavailable', async () => {
    const saved = process.env.MCP_OAUTH_PRIVATE_KEY_PEM;
    delete process.env.MCP_OAUTH_PRIVATE_KEY_PEM;
    clearOAuthKeysCache();
    try {
      const response = await POST(form({ grant_type: 'client_credentials' }));
      expect(response.status).toBe(500);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('keys unavailable'),
      );
    } finally {
      if (saved !== undefined) process.env.MCP_OAUTH_PRIVATE_KEY_PEM = saved;
      clearOAuthKeysCache();
    }
  });

  it('logs the rejection reason for a malformed exchange', async () => {
    const response = await POST(form({ grant_type: 'authorization_code' }));
    expect(response.status).toBe(400);
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith('[oauth/token] rejected', {
      reason: expect.stringContaining('required'),
    });
  });

  it('exchanges a code+PKCE for access and refresh tokens', async () => {
    const response = await POST(
      form({
        grant_type: 'authorization_code',
        code: await freshCode(),
        redirect_uri: 'https://chatgpt.com/connector/callback',
        client_id: 'mcp_client_abc',
        code_verifier: VERIFIER,
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.token_type).toBe('Bearer');
    expect(typeof body.access_token).toBe('string');
    expect(typeof body.refresh_token).toBe('string');
    expect(body.scope).toBe('mcp:tools offline_access');
  });

  it('exchanges a base64-wrapped authorization code', async () => {
    const wrapped = Buffer.from(await freshCode(), 'utf8').toString('base64');
    const response = await POST(
      form({
        grant_type: 'authorization_code',
        code: wrapped,
        redirect_uri: 'https://chatgpt.com/connector/callback',
        client_id: 'mcp_client_abc',
        code_verifier: VERIFIER,
      }),
    );
    expect(response.status).toBe(200);
  });

  it.each(['mcp:tools offline_access', 'mcp:tools'])('accepts a code with scope %s only once', async (scope) => {
    const code = await freshCode(scope);
    const exchange = (value: string): Promise<Response> =>
      POST(
        form({
          grant_type: 'authorization_code',
          code: value,
          redirect_uri: 'https://chatgpt.com/connector/callback',
          client_id: 'mcp_client_abc',
          code_verifier: VERIFIER,
        }),
      );
    const first = await exchange(code);
    expect(first.status).toBe(200);
    expect('refresh_token' in ((await first.json()) as object)).toBe(scope.includes('offline_access'));
    for (const value of [code, Buffer.from(code, 'utf8').toString('base64')]) {
      const again = await exchange(value);
      expect(again.status).toBe(400);
      const body = (await again.json()) as Record<string, unknown>;
      expect(body.error).toBe('invalid_grant');
      expect(body).not.toHaveProperty('access_token');
    }
  });

  it('does not use up a code when the exchange is not valid', async () => {
    const code = await freshCode();
    const fields = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://chatgpt.com/connector/callback',
      client_id: 'mcp_client_abc',
    };
    const wrong = await POST(form({ ...fields, code_verifier: 'wrong-verifier-value-which-is-long-enough-1234567890' }));
    expect(wrong.status).toBe(400);
    const right = await POST(form({ ...fields, code_verifier: VERIFIER }));
    expect(right.status).toBe(200);
  });

  it('rotates refresh tokens', async () => {
    const first = (await (
      await POST(
        form({
          grant_type: 'authorization_code',
          code: await freshCode(),
          redirect_uri: 'https://chatgpt.com/connector/callback',
          client_id: 'mcp_client_abc',
          code_verifier: VERIFIER,
        }),
      )
    ).json()) as Record<string, unknown>;

    const rotated = await POST(
      form({
        grant_type: 'refresh_token',
        refresh_token: first.refresh_token as string,
        client_id: 'mcp_client_abc',
      }),
    );
    expect(rotated.status).toBe(200);
    const body = (await rotated.json()) as Record<string, unknown>;
    expect(typeof body.access_token).toBe('string');
    expect(typeof body.refresh_token).toBe('string');
    expect(body.refresh_token).not.toBe(first.refresh_token);
  });

  it('accepts JSON body like ChatGPT does', async () => {
    const response = await POST(
      jsonBody({
        grant_type: 'authorization_code',
        code: await freshCode(),
        redirect_uri: 'https://chatgpt.com/connector/callback',
        client_id: 'mcp_client_abc',
        code_verifier: VERIFIER,
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.token_type).toBe('Bearer');
    expect(typeof body.access_token).toBe('string');
    expect(typeof body.refresh_token).toBe('string');
  });

  it('rejects wrong verifier, wrong client and unknown grants', async () => {
    const badVerifier = await POST(
      form({
        grant_type: 'authorization_code',
        code: await freshCode(),
        redirect_uri: 'https://chatgpt.com/connector/callback',
        client_id: 'mcp_client_abc',
        code_verifier: 'wrong-verifier-value-which-is-long-enough-1234567890',
      }),
    );
    expect(badVerifier.status).toBe(400);

    const badClient = await POST(
      form({
        grant_type: 'authorization_code',
        code: await freshCode(),
        redirect_uri: 'https://chatgpt.com/connector/callback',
        client_id: 'mcp_client_other',
        code_verifier: VERIFIER,
      }),
    );
    expect(badClient.status).toBe(400);

    const badGrant = await POST(form({ grant_type: 'client_credentials' }));
    expect(badGrant.status).toBe(400);
    expect(((await badGrant.json()) as Record<string, unknown>).error).toBe(
      'unsupported_grant_type',
    );
  });

  it('rejects a replayed refresh token with invalid_grant (single-use rotation)', async () => {
    const first = (await (
      await POST(
        form({
          grant_type: 'authorization_code',
          code: await freshCode(),
          redirect_uri: 'https://chatgpt.com/connector/callback',
          client_id: 'mcp_client_abc',
          code_verifier: VERIFIER,
        }),
      )
    ).json()) as Record<string, unknown>;
    const refreshA = first.refresh_token as string;

    const rotated = await POST(
      form({
        grant_type: 'refresh_token',
        refresh_token: refreshA,
        client_id: 'mcp_client_abc',
      }),
    );
    expect(rotated.status).toBe(200);
    const refreshB = ((await rotated.json()) as Record<string, unknown>).refresh_token;
    expect(refreshB).not.toBe(refreshA);

    const replay = await POST(
      form({
        grant_type: 'refresh_token',
        refresh_token: refreshA,
        client_id: 'mcp_client_abc',
      }),
    );
    expect(replay.status).toBe(400);
    expect(((await replay.json()) as Record<string, unknown>).error).toBe('invalid_grant');

    const second = await POST(
      form({
        grant_type: 'refresh_token',
        refresh_token: refreshB as string,
        client_id: 'mcp_client_abc',
      }),
    );
    expect(second.status).toBe(200);
  });

  it('fails closed with 500 when the code cannot be recorded', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'redeem_mcp_authorization_code') {
          return { data: null, error: { message: 'store down' } };
        }
        return { data: null, error: null };
      }),
      from: clientLookup,
    } as never);
    const response = await POST(
      form({
        grant_type: 'authorization_code',
        code: await freshCode(),
        redirect_uri: 'https://chatgpt.com/connector/callback',
        client_id: 'mcp_client_abc',
        code_verifier: VERIFIER,
      }),
    );
    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.error).toBe('server_error');
    expect(body).not.toHaveProperty('refresh_token');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('code redemption'),
      expect.anything(),
    );
  });

  it('answers server_error and keeps the code usable when the new refresh token cannot be verified', async () => {
    const code = await freshCode();
    const exchange = (): Promise<Response> =>
      POST(
        form({
          grant_type: 'authorization_code',
          code,
          redirect_uri: 'https://chatgpt.com/connector/callback',
          client_id: 'mcp_client_abc',
          code_verifier: VERIFIER,
        }),
      );
    refreshVerify.failNext = true;
    const failed = await exchange();
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'server_error' });
    const retried = await exchange();
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ refresh_token: expect.any(String) });
  });

  it('fails closed with 500 when the rotation store errors', async () => {
    const first = (await (
      await POST(
        form({
          grant_type: 'authorization_code',
          code: await freshCode(),
          redirect_uri: 'https://chatgpt.com/connector/callback',
          client_id: 'mcp_client_abc',
          code_verifier: VERIFIER,
        }),
      )
    ).json()) as Record<string, unknown>;
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'rotate_mcp_refresh_token') {
          return { data: null, error: { message: 'store down' } };
        }
        return { data: null, error: null };
      }),
      from: clientLookup,
    } as never);
    vi.mocked(logger.error).mockClear();
    const response = await POST(
      form({
        grant_type: 'refresh_token',
        refresh_token: first.refresh_token as string,
        client_id: 'mcp_client_abc',
      }),
    );
    expect(response.status).toBe(500);
    expect(((await response.json()) as Record<string, unknown>).error).toBe(
      'server_error',
    );
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('token store rotation failed'),
      { message: 'store down' },
    );
  });

  it('rejects a refresh_token grant without a refresh token', async () => {
    const response = await POST(
      form({
        grant_type: 'refresh_token',
        client_id: 'mcp_client_abc',
      }),
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as Record<string, unknown>).error).toBe(
      'invalid_grant',
    );
  });

  it('rejects a validly-signed but unregistered refresh token with invalid_grant', async () => {
    const keys = await getOAuthKeys();
    const stranger = await mintRefreshToken(keys, {
      sub: 'user-1',
      clientId: 'mcp_client_abc',
      scope: 'mcp:tools offline_access',
      resource: getMcpResource(),
    });
    const res = await POST(
      form({
        grant_type: 'refresh_token',
        refresh_token: stranger,
        client_id: 'mcp_client_abc',
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, unknown>).error).toBe('invalid_grant');
  });
});

describe('POST /oauth/token rate limiting', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.stubEnv('VERCEL', '1');
  });
  it('returns 429 after the oauthToken profile limit is exhausted', async () => {
    const { RATE_LIMITS } = await import('@/lib/rate-limit');
    const headers = {
      'Content-Type': 'application/json',
      'x-vercel-forwarded-for': '10.250.0.1',
    };
    const url = 'https://post-engineer.test/oauth/token';
    for (let i = 0; i < RATE_LIMITS.oauthToken.limit; i++) {
      const res = await POST(new Request(url, { method: 'POST', headers, body: '{}' }));
      expect(res.status).not.toBe(429);
    }
    const blocked = await POST(new Request(url, { method: 'POST', headers, body: '{}' }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBeTruthy();
  });
});
