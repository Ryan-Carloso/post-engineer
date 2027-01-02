import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/account-profile-telemetry', () => ({ reportProfileFetchFailed: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireWebSession: vi.fn() }));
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
vi.mock('@/lib/wordpress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/wordpress')>();
  return { ...actual, testWordpressConnection: vi.fn() };
});

import { NextResponse } from 'next/server';
import { POST } from '@/app/api/wordpress-connect/route';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { WordpressConnectResponseSchema } from '@/lib/contracts/accounts';
import { WordpressError } from '@/lib/errors';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { encryptTokens } from '@/lib/token-crypto';
import { testWordpressConnection, type WordpressConnectionInfo } from '@/lib/wordpress';

const USER_ID = 'user-uuid-1';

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
      : { auth: { userId: USER_ID, accessToken: 'test-key', isApiKey: false, isOAuth: false }, error: null }) as never,
  );
  return { upserted, upsertOptions };
}

function formRequest(fields: Record<string, string>): Request {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.append(key, value);
  return new Request('http://localhost/api/wordpress-connect', { method: 'POST', body: formData });
}

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/wordpress-connect', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-key' },
  });
}

const VALID = {
  siteUrl: ' https://example.com/blog/ ',
  username: ' alice ',
  applicationPassword: 'abcd efgh ijkl',
};

const CONNECTION: WordpressConnectionInfo = {
  restRoot: {
    siteBase: 'https://example.com/blog',
    restUrl: 'https://example.com/blog/wp-json/',
    queryMode: false,
  },
  siteUrl: 'https://example.com/blog',
  home: 'https://example.com',
  siteName: 'My Blog',
  providerAccountId: 'https://example.com/blog:7',
  userId: '7',
  username: 'alice',
  name: 'Alice',
  avatar: 'https://example.com/avatar.png',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(testWordpressConnection).mockResolvedValue(CONNECTION);
});

describe('POST /api/wordpress-connect', () => {
  it('is rate limited with its own bucket', async () => {
    mockSupabase();
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ success: false }, { status: 429 }));
    const response = await POST(formRequest(VALID));
    expect(response.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.wordpressConnect);
    expect(testWordpressConnection).not.toHaveBeenCalled();
  });

  it('answers 401 without a session and never calls WordPress', async () => {
    mockSupabase({ user: null });
    const response = await POST(formRequest(VALID));
    expect(response.status).toBe(401);
    expect(testWordpressConnection).not.toHaveBeenCalled();
  });

  it.each([
    ['missing site URL', { ...VALID, siteUrl: '   ' }, 'WordPress site URL is required'],
    ['missing username', { ...VALID, username: '   ' }, 'WordPress username is required'],
    ['missing password', { ...VALID, applicationPassword: '   ' }, 'WordPress application password is required'],
    ['spaces-only password', { ...VALID, applicationPassword: '    ' }, 'WordPress application password is required'],
  ])('answers 400 for %s before calling WordPress', async (_name, fields, message) => {
    mockSupabase();
    const response = await POST(formRequest(fields));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.success).toBe(false);
    expect(String(body.error)).toContain(message);
    expect(testWordpressConnection).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-object JSON body', '[1]'],
    ['malformed JSON', '{not json'],
    ['a missing JSON field', '{"siteUrl":"https://example.com"}'],
  ])('answers 400 for %s', async (_name, body) => {
    mockSupabase();
    const response = await POST(jsonRequest(body));
    expect(response.status).toBe(400);
    expect(testWordpressConnection).not.toHaveBeenCalled();
  });

  it('trims fields, strips spaces from the password, saves the encrypted account and returns the schema shape', async () => {
    const { upserted, upsertOptions } = mockSupabase();
    const response = await POST(formRequest(VALID));
    expect(response.status).toBe(200);
    const body = WordpressConnectResponseSchema.parse(await response.json());
    expect(body).toEqual({
      success: true,
      accountId: 'row-1',
      providerAccountId: 'https://example.com/blog:7',
      siteUrl: 'https://example.com/blog',
      home: 'https://example.com',
      siteName: 'My Blog',
      username: 'alice',
      avatar: 'https://example.com/avatar.png',
    });
    expect(testWordpressConnection).toHaveBeenCalledWith({
      siteUrl: 'https://example.com/blog/',
      username: 'alice',
      applicationPassword: 'abcdefghijkl',
    });
    expect(encryptTokens).toHaveBeenCalledWith(
      {
        access_token: 'abcdefghijkl',
        token_type: 'wordpress_application_password',
        username: 'alice',
      },
      {
        purpose: 'social-account-tokens',
        userId: USER_ID,
        provider: 'wordpress',
        accountId: 'https://example.com/blog:7',
      },
    );
    expect(upserted[0]).toMatchObject({
      user_id: USER_ID,
      provider: 'wordpress',
      provider_account_id: 'https://example.com/blog:7',
      account_name: 'My Blog',
      account_metadata: {
        siteUrl: 'https://example.com/blog',
        home: 'https://example.com',
        siteName: 'My Blog',
        username: 'alice',
        avatar: 'https://example.com/avatar.png',
      },
      needs_reconnect: false,
    });
    expect(upsertOptions[0]).toEqual({ onConflict: 'user_id,provider,provider_account_id' });
    expect(JSON.stringify(upserted[0])).not.toContain('abcdefghijkl');
    expect(JSON.stringify(upserted[0])).not.toContain('abcd efgh ijkl');
  });

  it('accepts a JSON body from MCP and falls back to the hostname for the account name', async () => {
    const { upserted } = mockSupabase();
    vi.mocked(testWordpressConnection).mockResolvedValue({ ...CONNECTION, siteName: null, avatar: undefined });
    const response = await POST(jsonRequest({
      siteUrl: 'https://example.com',
      username: 'alice',
      applicationPassword: 'abcd efgh',
    }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteName).toBeNull();
    expect(body).not.toHaveProperty('avatar');
    expect(upserted[0].account_name).toBe('example.com');
    expect(upserted[0].account_metadata).toEqual({
      siteUrl: 'https://example.com/blog',
      home: 'https://example.com',
      siteName: null,
      username: 'alice',
    });
  });

  it.each([
    ['invalid_url', {}, 400, 'WORDPRESS_INVALID_URL', 'siteUrl'],
    ['insecure_url', {}, 400, 'WORDPRESS_REQUIRES_HTTPS', 'siteUrl'],
    ['unsafe_host', {}, 400, 'WORDPRESS_UNSAFE_HOST', 'siteUrl'],
    ['cross_origin_redirect', {}, 400, 'WORDPRESS_CROSS_ORIGIN_REDIRECT', 'siteUrl'],
    ['invalid_rest_link', {}, 400, 'WORDPRESS_INVALID_REST_LINK', 'siteUrl'],
    ['port_blocked', {}, 400, 'WORDPRESS_PORT_BLOCKED', 'siteUrl'],
    ['invalid_credential', { statusCode: 401 }, 422, 'WORDPRESS_CREDENTIAL_REJECTED', 'applicationPassword'],
    ['permission_denied', { statusCode: 403 }, 403, 'WORDPRESS_PERMISSION_DENIED', 'username'],
    ['rest_disabled', { statusCode: 404 }, 404, 'WORDPRESS_REST_DISABLED', 'siteUrl'],
    ['network_error', {}, 502, 'WORDPRESS_SITE_UNREACHABLE', 'siteUrl'],
    ['timeout', {}, 502, 'WORDPRESS_SITE_UNREACHABLE', 'siteUrl'],
    ['server_error', { statusCode: 500 }, 502, 'WORDPRESS_SITE_UNREACHABLE', 'siteUrl'],
  ] as const)('maps %s to %i + %s and saves nothing', async (wpCode, extra, status, errorCode, field) => {
    const { upserted } = mockSupabase();
    const error = new WordpressError(wpCode, 'WordPress failure', extra);
    vi.mocked(testWordpressConnection).mockRejectedValue(error);
    const response = await POST(formRequest(VALID));
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, code: errorCode, field });
    expect(JSON.stringify(body)).not.toContain('abcdefghijkl');
    expect(upserted).toHaveLength(0);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('wordpress', 'connect', error, USER_ID);
  });

  it('answers a logged 500 for an unexpected failure and saves nothing', async () => {
    const { upserted } = mockSupabase();
    vi.mocked(testWordpressConnection).mockRejectedValue(new Error('boom'));
    const response = await POST(formRequest(VALID));
    expect(response.status).toBe(500);
    expect(String((await response.json()).code)).toBe('WORDPRESS_CONNECT_FAILED');
    expect(upserted).toHaveLength(0);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('wordpress', 'connect', expect.any(Error), USER_ID);
  });

  it('answers a coded 500 when saving the account throws', async () => {
    mockSupabase();
    vi.mocked(encryptTokens).mockImplementationOnce(() => {
      throw new Error('encryption unavailable');
    });
    const response = await POST(formRequest(VALID));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.code).toBe('WORDPRESS_CONNECT_FAILED');
    expect(JSON.stringify(body)).not.toContain('abcdefghijkl');
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('wordpress', 'connect', expect.any(Error), USER_ID);
  });

  it('answers 500 when the account row cannot be saved', async () => {
    mockSupabase({ upsertError: { message: 'db down' } });
    const response = await POST(formRequest(VALID));
    expect(response.status).toBe(500);
    expect(String((await response.json()).error)).toContain('Could not save the WordPress account.');
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('wordpress', 'connect', { message: 'db down' }, USER_ID);
  });
});
