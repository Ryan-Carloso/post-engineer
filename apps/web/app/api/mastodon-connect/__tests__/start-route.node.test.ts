import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetchFailed: vi.fn(async () => undefined),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/mastodon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/mastodon')>();
  return {
    ...actual,
    inspectMastodonInstance: vi.fn(),
    registerMastodonApp: vi.fn(),
  };
});

import { NextRequest, NextResponse } from 'next/server';
import { POST } from '@/app/api/mastodon-connect/start/route';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { MastodonConnectResponseSchema, MastodonStartConnectBodySchema } from '@/lib/contracts/accounts';
import { ERROR_CODES } from '@/lib/error-codes';
import {
  MastodonError,
  inspectMastodonInstance,
  registerMastodonApp,
} from '@/lib/mastodon';
import { defaultMastodonLimits } from '@/lib/mastodon-text';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { mastodonRedirectUri } from '@/lib/oauth/mastodon-callback-server';
import { hashOAuthState } from '@/lib/oauth-connect';
import { logger } from '@/lib/logger';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { decryptJson } from '@/lib/token-crypto';

const USER_ID = 'user-1';
const REDIRECT_URI = 'https://app.example/api/mastodon-connect/callback';
const SERVER_REDIRECT_URI = mastodonRedirectUri(REDIRECT_URI, 'mastodon.example');
const ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
const previousKey = process.env.TOKEN_ENCRYPTION_KEY;
const previousRedirectUri = process.env.MASTODON_REDIRECT_URI;
const previousLocalRedirectUri = process.env.MASTODON_REDIRECT_URI_LOCAL;

function startRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/mastodon-connect/start', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-key' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

let inserted: Array<Record<string, unknown>>;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TOKEN_ENCRYPTION_KEY = ENCRYPTION_KEY;
  process.env.MASTODON_REDIRECT_URI = REDIRECT_URI;
  process.env.MASTODON_REDIRECT_URI_LOCAL = REDIRECT_URI;
  inserted = [];
  const client = {
    from: vi.fn((table: string) => {
      if (table !== 'oauth_states') return {};
      return {
        insert: vi.fn(async (values: Record<string, unknown>) => {
          inserted.push(values);
          return { error: null };
        }),
      };
    }),
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'test-key', isApiKey: false, isOAuth: false },
    error: null,
  } as never);
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  vi.mocked(inspectMastodonInstance).mockResolvedValue({
    host: 'mastodon.example',
    title: 'Example',
    version: '4.3.0',
    limits: defaultMastodonLimits(),
  });
  vi.mocked(registerMastodonApp).mockResolvedValue({
    instance: 'mastodon.example',
    clientId: 'cid-1',
    clientSecret: 'client-secret-1',
  });
});

afterEach(() => {
  if (previousKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
  else process.env.TOKEN_ENCRYPTION_KEY = previousKey;
  if (previousRedirectUri === undefined) delete process.env.MASTODON_REDIRECT_URI;
  else process.env.MASTODON_REDIRECT_URI = previousRedirectUri;
  if (previousLocalRedirectUri === undefined) delete process.env.MASTODON_REDIRECT_URI_LOCAL;
  else process.env.MASTODON_REDIRECT_URI_LOCAL = previousLocalRedirectUri;
});

describe('POST /api/mastodon-connect/start', () => {
  it('is rate limited with its own bucket before auth or network work', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false }, { status: 429 }),
    );
    const request = startRequest({ instance: 'mastodon.example' });
    const response = await POST(request);
    expect(response.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(request, RATE_LIMITS.mastodonConnect);
    expect(requireSupabaseSession).not.toHaveBeenCalled();
    expect(inspectMastodonInstance).not.toHaveBeenCalled();
  });

  it('answers 401 without a session and never touches the instance', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValueOnce({ auth: null, error: null } as never);
    const response = await POST(startRequest({ instance: 'mastodon.example' }));
    expect(response.status).toBe(401);
    expect(inspectMastodonInstance).not.toHaveBeenCalled();
    expect(registerMastodonApp).not.toHaveBeenCalled();
  });

  it('keeps the retry answer when the session could not be checked', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValueOnce({
      auth: null,
      error: new Response(null, { status: 503 }),
    } as never);
    expect((await POST(startRequest({ instance: 'mastodon.example' }))).status).toBe(503);
    expect(inspectMastodonInstance).not.toHaveBeenCalled();
  });

  it('validates the body schema strictly and rejects malformed JSON', async () => {
    expect(() => MastodonStartConnectBodySchema.parse({ instance: 'mastodon.example' })).not.toThrow();
    expect(() => MastodonStartConnectBodySchema.parse({ instance: 'x', client_secret: 's' })).toThrow();
    const malformed = await POST(startRequest('{not-json'));
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).code).toBe(ERROR_CODES.VALIDATION_FAILED);

    const missing = await POST(startRequest({}));
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'instance',
    });

    const blank = await POST(startRequest({ instance: '   ' }));
    expect(blank.status).toBe(400);
    expect((await blank.json()).code).toBe(ERROR_CODES.VALIDATION_FAILED);

    const extra = await POST(startRequest({ instance: 'mastodon.example', client_secret: 'leak' }));
    expect(extra.status).toBe(400);
    expect((await extra.json()).code).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(inspectMastodonInstance).not.toHaveBeenCalled();
    expect(inserted).toHaveLength(0);
  });

  it('blocks non-HTTPS or invalid hosts before inspecting the instance', async () => {
    const response = await POST(startRequest({ instance: 'http://mastodon.example' }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: ERROR_CODES.MASTODON_HOST_BLOCKED });
    expect(inspectMastodonInstance).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('never records the raw instance string when it carries credentials', async () => {
    const response = await POST(startRequest({ instance: 'https://alice:s3cret-pw@mastodon.example' }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: ERROR_CODES.MASTODON_HOST_BLOCKED });
    const logged = JSON.stringify([
      vi.mocked(logger.error).mock.calls,
      vi.mocked(logger.warn).mock.calls,
      vi.mocked(logger.info).mock.calls,
    ]);
    expect(logged).not.toContain('s3cret-pw');
  });

  it('gives each server a callback address of its own', () => {
    const other = mastodonRedirectUri(REDIRECT_URI, 'other.example');
    expect(SERVER_REDIRECT_URI).toMatch(/^https:\/\/app\.example\/api\/mastodon-connect\/callback\/[0-9a-f]{32}$/);
    expect(other).not.toBe(SERVER_REDIRECT_URI);
    expect(mastodonRedirectUri(`${REDIRECT_URI}/`, 'mastodon.example')).toBe(SERVER_REDIRECT_URI);
  });

  it('stores encrypted app credentials in oauth state and returns the authorize URL', async () => {
    const response = await POST(startRequest({ instance: 'https://Mastodon.Example/' }));
    expect(response.status).toBe(200);
    const body = MastodonConnectResponseSchema.parse(await response.json());
    expect(body.success).toBe(true);
    expect(inspectMastodonInstance).toHaveBeenCalledWith('mastodon.example');
    expect(registerMastodonApp).toHaveBeenCalledWith('mastodon.example', SERVER_REDIRECT_URI);

    const authUrl = new URL(body.auth_url);
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe('https://mastodon.example/oauth/authorize');
    expect(authUrl.searchParams.get('response_type')).toBe('code');
    expect(authUrl.searchParams.get('client_id')).toBe('cid-1');
    expect(authUrl.searchParams.get('redirect_uri')).toBe(SERVER_REDIRECT_URI);
    expect(authUrl.searchParams.get('scope')).toBe('read:accounts write:statuses write:media');
    const state = authUrl.searchParams.get('state');
    expect(state).toBeTruthy();

    expect(inserted).toHaveLength(1);
    const row = inserted[0];
    expect(row).toMatchObject({
      user_id: USER_ID,
      provider: 'mastodon',
      state_hash: hashOAuthState(String(state)),
      redirect_uri: SERVER_REDIRECT_URI,
    });
    expect(typeof row.nonce).toBe('string');
    expect(String(row.nonce).length).toBeGreaterThan(0);
    expect(Date.parse(String(row.expires_at))).toBeGreaterThan(Date.now());
    expect(typeof row.encrypted_context).toBe('string');
    expect(String(row.encrypted_context)).not.toContain('client-secret-1');
    expect(String(row.encrypted_context)).not.toContain('cid-1');
    expect(
      decryptJson(String(row.encrypted_context), {
        purpose: 'oauth-state-context',
        userId: USER_ID,
        provider: 'mastodon',
      }),
    ).toEqual({
      instance: 'mastodon.example',
      client_id: 'cid-1',
      client_secret: 'client-secret-1',
      startedVia: 'web',
    });
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('answers 409 before any network work when the Mastodon redirect URI is not configured', async () => {
    delete process.env.MASTODON_REDIRECT_URI;
    delete process.env.MASTODON_REDIRECT_URI_LOCAL;
    const response = await POST(startRequest({ instance: 'mastodon.example' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: ERROR_CODES.PROVIDER_NOT_CONFIGURED,
      provider: 'mastodon',
      error: 'Mastodon is not configured on this server yet.',
    });
    expect(inspectMastodonInstance).not.toHaveBeenCalled();
    expect(registerMastodonApp).not.toHaveBeenCalled();
    expect(inserted).toHaveLength(0);
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it.each([
    ['private_host', 400, ERROR_CODES.MASTODON_HOST_BLOCKED, false],
    ['unresolved_host', 400, ERROR_CODES.MASTODON_HOST_BLOCKED, false],
    ['redirect_blocked', 400, ERROR_CODES.MASTODON_HOST_BLOCKED, false],
    ['not_mastodon', 400, ERROR_CODES.MASTODON_INSTANCE_REJECTED, false],
    ['endpoint_unavailable', 400, ERROR_CODES.MASTODON_INSTANCE_REJECTED, false],
    ['registration_disabled', 400, ERROR_CODES.MASTODON_REGISTRATION_DISABLED, false],
    ['rate_limited', 429, ERROR_CODES.MASTODON_RATE_LIMITED, true],
    ['transient', 502, ERROR_CODES.MASTODON_UNREACHABLE, true],
  ] as const)('maps inspect/register %s to %i + %s', async (code, status, errorCode, reports) => {
    vi.mocked(inspectMastodonInstance).mockRejectedValueOnce(new MastodonError(code, 'failure', status));
    const response = await POST(startRequest({ instance: 'mastodon.example' }));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code: errorCode });
    if (reports) {
      expect(reportProfileFetchFailed).toHaveBeenCalledWith(
        'mastodon',
        'connect',
        expect.any(MastodonError),
        USER_ID,
      );
    } else {
      expect(reportProfileFetchFailed).not.toHaveBeenCalled();
    }
    expect(inserted).toHaveLength(0);
  });

  it('maps an unexpected failure to 500 with telemetry and stores no state', async () => {
    vi.mocked(registerMastodonApp).mockRejectedValueOnce(new Error('boom'));
    const response = await POST(startRequest({ instance: 'mastodon.example' }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: ERROR_CODES.INTERNAL_ERROR });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'mastodon',
      'connect',
      expect.any(Error),
      USER_ID,
    );
    expect(inserted).toHaveLength(0);
  });
});
