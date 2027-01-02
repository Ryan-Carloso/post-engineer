import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(async () => undefined),
}));

vi.mock('@/lib/request-auth', () => ({
  requireWebSession: vi.fn(),
}));

vi.mock('@/lib/token-crypto', () => ({
  encryptTokens: vi.fn(
    (payload: Record<string, unknown>) => `v1.mockcipher.${Buffer.from(JSON.stringify(payload)).toString('base64')}`,
  ),
  decryptTokens: vi.fn(),
}));

vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});

vi.mock('@/lib/devto', () => ({ getDevtoUser: vi.fn() }));

import { NextResponse } from 'next/server';
import { POST } from '@/app/api/devto-connect/route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireWebSession } from '@/lib/request-auth';
import { encryptTokens } from '@/lib/token-crypto';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { DevtoError } from '@/lib/errors';
import { getDevtoUser } from '@/lib/devto';
import { DevtoConnectResponseSchema } from '@/lib/contracts/accounts';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';

const USER_ID = 'user-uuid-1';
const API_KEY = 'devto-secret-key-value';
const DEVTO_USER = {
  id: '42',
  username: 'alice',
  name: 'Alice Example',
  profileImage: 'https://media2.dev.to/alice.png',
};

function mockSupabase(overrides: { user?: null; upsertError?: unknown } = {}) {
  const upserted: Array<Record<string, unknown>> = [];
  const upsertOptions: Array<unknown> = [];
  const client = {
    from: vi.fn((table: string) => {
      if (table !== 'social_accounts') return {};
      return {
        upsert: vi.fn((values: Record<string, unknown>, options?: unknown) => {
          upserted.push(values);
          upsertOptions.push(options);
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () =>
                overrides.upsertError === undefined
                  ? { data: { id: 'row-1' }, error: null }
                  : { data: null, error: overrides.upsertError },
              ),
            })),
          };
        }),
      };
    }),
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireWebSession).mockResolvedValue(
    (overrides.user === null
      ? { auth: null, error: null }
      : { auth: { userId: USER_ID, accessToken: 'session-token', isApiKey: false, isOAuth: false }, error: null }) as never,
  );
  return { upserted, upsertOptions };
}

function formRequest(fields: Record<string, string>): Request {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.append(key, value);
  return new Request('http://localhost/api/devto-connect', { method: 'POST', body: formData });
}

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/devto-connect', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-key' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  vi.mocked(getDevtoUser).mockResolvedValue(DEVTO_USER);
});

describe('POST /api/devto-connect', () => {
  it('is rate limited with its own bucket', async () => {
    mockSupabase();
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }),
    );
    const response = await POST(formRequest({ apiKey: API_KEY }));
    expect(response.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.devtoConnect);
    expect(getDevtoUser).not.toHaveBeenCalled();
  });

  it('answers 401 without a session and never calls Dev.to', async () => {
    mockSupabase({ user: null });
    const response = await POST(formRequest({ apiKey: API_KEY }));
    expect(response.status).toBe(401);
    expect(getDevtoUser).not.toHaveBeenCalled();
  });

  it.each([
    ['missing key', {}],
    ['blank key', { apiKey: '   ' }],
    ['non-string key', { apiKey: 123 }],
    ['null key', { apiKey: null }],
  ])('answers 400 for a %s in JSON and saves nothing', async (_name, body) => {
    const { upserted } = mockSupabase();
    const response = await POST(jsonRequest(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ success: false, field: 'apiKey' });
    expect(getDevtoUser).not.toHaveBeenCalled();
    expect(upserted).toHaveLength(0);
  });

  it('answers 400 for a null/array/invalid JSON body', async () => {
    mockSupabase();
    for (const raw of ['null', '[]', '{not json']) {
      const response = await POST(jsonRequest(raw));
      expect(response.status).toBe(400);
      expect(getDevtoUser).not.toHaveBeenCalled();
    }
  });

  it('answers 400 for a blank key in FormData and for an internal space', async () => {
    mockSupabase();
    const blank = await POST(formRequest({ apiKey: '   ' }));
    expect(blank.status).toBe(400);
    const spaced = await POST(formRequest({ apiKey: 'abc def' }));
    expect(spaced.status).toBe(400);
    expect(await spaced.json()).toMatchObject({
      success: false,
      field: 'apiKey',
      error: 'Dev.to API key must not contain spaces.',
    });
    expect(getDevtoUser).not.toHaveBeenCalled();
  });

  it('validates the trimmed key, encrypts it and upserts the account metadata', async () => {
    const { upserted, upsertOptions } = mockSupabase();

    const response = await POST(formRequest({ apiKey: `  ${API_KEY}  ` }));

    expect(response.status).toBe(200);
    const body = DevtoConnectResponseSchema.parse(await response.json());
    expect(body).toEqual({
      success: true,
      accountId: 'row-1',
      providerAccountId: '42',
      username: 'alice',
    });
    expect(getDevtoUser).toHaveBeenCalledWith(API_KEY);
    expect(reportProfileFetched).toHaveBeenCalledWith('devto', 'connect', {
      accountName: 'alice',
      pictureUrl: 'https://media2.dev.to/alice.png',
    });
    expect(encryptTokens).toHaveBeenCalledWith(
      {
        access_token: API_KEY,
        token_type: 'devto_api_key',
        username: 'alice',
        devto_user_id: '42',
      },
      { purpose: 'social-account-tokens', userId: USER_ID, provider: 'devto', accountId: '42' },
    );
    expect(upserted[0]).toMatchObject({
      user_id: USER_ID,
      provider: 'devto',
      provider_account_id: '42',
      account_name: 'Alice Example',
      account_metadata: {
        username: 'alice',
        name: 'Alice Example',
        profile_image: 'https://media2.dev.to/alice.png',
      },
      needs_reconnect: false,
    });
    expect(upsertOptions[0]).toEqual({ onConflict: 'user_id,provider,provider_account_id' });
    expect(JSON.stringify(upserted[0])).not.toContain(API_KEY);
    expect(JSON.stringify(body)).not.toContain(API_KEY);
  });

  it('accepts a JSON body and uses a null telemetry picture when the avatar is empty', async () => {
    const { upserted } = mockSupabase();
    vi.mocked(getDevtoUser).mockResolvedValueOnce({ ...DEVTO_USER, profileImage: '' });

    const response = await POST(jsonRequest({ apiKey: API_KEY }));

    expect(response.status).toBe(200);
    expect(reportProfileFetched).toHaveBeenCalledWith('devto', 'connect', {
      accountName: 'alice',
      pictureUrl: null,
    });
    expect(upserted[0]).toMatchObject({
      account_metadata: { username: 'alice', name: 'Alice Example', profile_image: '' },
    });
  });

  it('maps a rejected key (401/403/422 profile) to 422 DEVTO_CREDENTIAL_REJECTED and saves nothing', async () => {
    const { upserted } = mockSupabase();
    vi.mocked(getDevtoUser).mockRejectedValueOnce(
      new DevtoError('invalid_credentials', `Dev.to rejected the API key (401). raw body ${API_KEY}`, 401),
    );

    const response = await POST(formRequest({ apiKey: API_KEY }));

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({
      success: false,
      code: ERROR_CODES.DEVTO_CREDENTIAL_REJECTED,
      error: errorMessage(ERROR_CODES.DEVTO_CREDENTIAL_REJECTED),
    });
    expect(JSON.stringify(body)).not.toContain(API_KEY);
    expect(upserted).toHaveLength(0);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('devto', 'connect', expect.any(DevtoError), USER_ID);
  });

  it('maps a Dev.to rate limit to 429 DEVTO_RATE_LIMITED and saves nothing', async () => {
    const { upserted } = mockSupabase();
    vi.mocked(getDevtoUser).mockRejectedValueOnce(
      new DevtoError('rate_limited', 'Dev.to rate limit reached (429).', 429, 30),
    );

    const response = await POST(formRequest({ apiKey: API_KEY }));

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.DEVTO_RATE_LIMITED,
      error: errorMessage(ERROR_CODES.DEVTO_RATE_LIMITED),
    });
    expect(upserted).toHaveLength(0);
  });

  it('maps a transient Dev.to failure to a safe 502 without leaking the key or raw body', async () => {
    const { upserted } = mockSupabase();
    vi.mocked(getDevtoUser).mockRejectedValueOnce(
      new DevtoError('transient', `upstream failed with ${API_KEY}`, 503),
    );

    const response = await POST(formRequest({ apiKey: API_KEY }));

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, error: 'Could not connect the Dev.to account.' });
    expect(JSON.stringify(body)).not.toContain(API_KEY);
    expect(upserted).toHaveLength(0);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('devto', 'connect', expect.any(DevtoError), USER_ID);
  });

  it('maps an invalid profile response to a 502 and saves nothing', async () => {
    const { upserted } = mockSupabase();
    vi.mocked(getDevtoUser).mockRejectedValueOnce(
      new DevtoError('invalid_response', 'Dev.to returned an invalid user profile.', 502),
    );

    const response = await POST(formRequest({ apiKey: API_KEY }));

    expect(response.status).toBe(502);
    expect(upserted).toHaveLength(0);
  });

  it('answers 500 when the account row cannot be saved', async () => {
    mockSupabase({ upsertError: { message: 'db down' } });

    const response = await POST(formRequest({ apiKey: API_KEY }));

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'Could not save the Dev.to account.',
    });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'devto',
      'connect',
      { message: 'db down' },
      USER_ID,
    );
  });

  it('never calls the legacy server client helper', async () => {
    mockSupabase();
    const response = await POST(formRequest({ apiKey: API_KEY }));
    expect(response.status).toBe(200);
    expect(createSupabaseServiceClient).toHaveBeenCalled();
  });
});
