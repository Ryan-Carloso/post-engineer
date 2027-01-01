import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/request-auth', () => ({ requireWebSession: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/token-crypto', () => ({
  encryptTokens: vi.fn((payload: Record<string, unknown>) => `v1.encrypted.${JSON.stringify(Object.keys(payload))}`),
  decryptTokens: vi.fn(),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
}));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/ghost', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ghost')>();
  return { ...actual, fetchGhostSite: vi.fn() };
});

import { POST } from '@/app/api/ghost-connect/route';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { GhostConnectResponseSchema } from '@/lib/contracts/accounts';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { GhostError } from '@/lib/errors';
import { fetchGhostSite } from '@/lib/ghost';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { encryptTokens } from '@/lib/token-crypto';

const USER_ID = 'user-uuid-1';
const KEY_ID = '0123456789abcdef01234567';
const KEY_SECRET = 'ab'.repeat(32);
const RAW_KEY = `${KEY_ID}:${KEY_SECRET}`;
const ADMIN_URL = 'https://blog.example.com/';
const NORMALIZED = 'https://blog.example.com/ghost';

function mockSupabase(options: {
  upsertError?: unknown;
  upserted?: { id?: string } | null;
  existing?:
    | { account_metadata?: unknown }
    | null;
  selectError?: unknown;
} = {}) {
  const upserted: Array<Record<string, unknown>> = [];
  const upsertOptions: Array<unknown> = [];
  const client = {
    from: vi.fn((table: string) => {
      if (table !== 'social_accounts') return {};
      return {
        select: vi.fn(() => {
          const maybeSingle = vi.fn(async () => ({
            data: options.existing === undefined ? null : options.existing,
            error: options.selectError ?? null,
          }));
          const eq3 = vi.fn(() => ({ maybeSingle }));
          const eq2 = vi.fn(() => ({ eq: eq3 }));
          const eq1 = vi.fn(() => ({ eq: eq2 }));
          return { eq: eq1 };
        }),
        upsert: vi.fn((values: Record<string, unknown>, opts?: unknown) => {
          upserted.push(values);
          upsertOptions.push(opts);
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: options.upserted === undefined ? { id: 'row-1' } : options.upserted,
                error: options.upsertError ?? null,
              })),
            })),
          };
        }),
      };
    }),
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  return { upserted, upsertOptions };
}

function mockSession(user: { userId: string } | null = { userId: USER_ID }): void {
  vi.mocked(requireWebSession).mockResolvedValue(
    (user === null
      ? { auth: null, error: null }
      : { auth: { userId: user.userId, accessToken: 'test-key', isApiKey: false, isOAuth: false }, error: null }) as never,
  );
}

function formRequest(fields: Record<string, string>): Request {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return new Request('http://localhost/api/ghost-connect', { method: 'POST', body: form });
}

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/ghost-connect', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSession();
  mockSupabase();
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  vi.mocked(fetchGhostSite).mockResolvedValue({
    title: 'My Blog',
    url: 'https://blog.example.com/',
    icon: 'https://blog.example.com/content/images/icon.png',
  });
});

describe('POST /api/ghost-connect', () => {
  it('returns 401 without a session and never touches the network', async () => {
    mockSession(null);
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ success: false, error: 'Authentication required.' });
    expect(fetchGhostSite).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('applies the dedicated ghost-connect rate limit before auth or validation', async () => {
    const limited = Response.json({ success: false, error: 'Too many requests' }, { status: 429 });
    vi.mocked(applyRateLimit).mockResolvedValue(limited as never);
    mockSession(null);
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.ghostConnect);
    expect(RATE_LIMITS.ghostConnect).toEqual({ name: 'ghost-connect', limit: 10, windowMs: 60_000 });
    expect(fetchGhostSite).not.toHaveBeenCalled();
  });

  it('connects, encrypts the Admin API key and stores the normalized site metadata', async () => {
    const { upserted, upsertOptions } = mockSupabase();
    const res = await POST(formRequest({ adminApiUrl: `  ${ADMIN_URL}  `, adminApiKey: ` ${RAW_KEY} ` }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(GhostConnectResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      success: true,
      accountId: 'row-1',
      siteTitle: 'My Blog',
      siteUrl: 'https://blog.example.com/',
    });

    expect(fetchGhostSite).toHaveBeenCalledWith(NORMALIZED, { id: KEY_ID, secretHex: KEY_SECRET });
    expect(encryptTokens).toHaveBeenCalledWith(
      {
        access_token: RAW_KEY,
        token_type: 'ghost_admin_api_key',
        admin_api_url: NORMALIZED,
      },
      { purpose: 'social-account-tokens', userId: USER_ID, provider: 'ghost', accountId: NORMALIZED },
    );
    expect(upserted).toHaveLength(1);
    expect(upsertOptions[0]).toEqual({ onConflict: 'user_id,provider,provider_account_id' });
    expect(upserted[0]).toMatchObject({
      user_id: USER_ID,
      provider: 'ghost',
      provider_account_id: NORMALIZED,
      account_name: 'My Blog',
      account_metadata: {
        adminApiUrl: NORMALIZED,
        siteTitle: 'My Blog',
        siteUrl: 'https://blog.example.com/',
        icon: 'https://blog.example.com/content/images/icon.png',
      },
      needs_reconnect: false,
    });
    expect(typeof upserted[0]?.encrypted_tokens).toBe('string');
    expect(String(upserted[0]?.encrypted_tokens)).not.toContain(RAW_KEY);
    expect(reportProfileFetched).toHaveBeenCalledWith('ghost', 'connect', {
      accountName: 'My Blog',
      pictureUrl: 'https://blog.example.com/content/images/icon.png',
    });
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toContain(KEY_SECRET);
  });

  it('stores multiple Ghost sites under distinct normalized URLs and omits a missing icon', async () => {
    const { upserted, upsertOptions } = mockSupabase();
    vi.mocked(fetchGhostSite).mockResolvedValueOnce({
      title: 'Sub Blog',
      url: 'https://example.com/blog/',
    });
    const res = await POST(
      jsonRequest({ adminApiUrl: 'https://example.com/blog', adminApiKey: RAW_KEY }),
    );
    expect(res.status).toBe(200);
    expect(upserted[0]).toMatchObject({
      provider: 'ghost',
      provider_account_id: 'https://example.com/blog/ghost',
      account_metadata: {
        adminApiUrl: 'https://example.com/blog/ghost',
        siteTitle: 'Sub Blog',
        siteUrl: 'https://example.com/blog/',
      },
    });
    expect(upserted[0]?.account_metadata).not.toHaveProperty('icon');
    expect(reportProfileFetched).toHaveBeenCalledWith('ghost', 'connect', {
      accountName: 'Sub Blog',
      pictureUrl: null,
    });

    await POST(jsonRequest({ adminApiUrl: 'https://other.example.com/ghost', adminApiKey: RAW_KEY }));
    expect(upsertOptions).toEqual([
      { onConflict: 'user_id,provider,provider_account_id' },
      { onConflict: 'user_id,provider,provider_account_id' },
    ]);
    expect(upserted[1]).toMatchObject({ provider_account_id: 'https://other.example.com/ghost' });
  });

  it.each([
    ['blank adminApiUrl', { adminApiUrl: '   ', adminApiKey: RAW_KEY }, 'VALIDATION_FAILED', 'adminApiUrl'],
    ['blank adminApiKey', { adminApiUrl: ADMIN_URL, adminApiKey: '   ' }, 'VALIDATION_FAILED', 'adminApiKey'],
    ['missing adminApiUrl', { adminApiKey: RAW_KEY }, 'VALIDATION_FAILED', 'adminApiUrl'],
    ['missing adminApiKey', { adminApiUrl: ADMIN_URL }, 'VALIDATION_FAILED', 'adminApiKey'],
  ])('rejects %s with 400 before any network call', async (_name, fields, code, field) => {
    const res = await POST(formRequest(fields));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, code, field });
    expect(fetchGhostSite).not.toHaveBeenCalled();
  });

  it.each([
    ['http URL', 'http://blog.example.com/ghost'],
    ['credentials in URL', 'https://user:pass@blog.example.com/ghost'],
    ['query string', 'https://blog.example.com/ghost?x=1'],
    ['port', 'https://blog.example.com:8443/ghost'],
    ['not a URL', 'not-a-url'],
  ])('rejects an invalid Admin URL (%s) before any network call', async (_name, url) => {
    const res = await POST(formRequest({ adminApiUrl: url, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({
      success: false,
      code: ERROR_CODES.GHOST_INVALID_ADMIN_URL,
      field: 'adminApiUrl',
      error: errorMessage(ERROR_CODES.GHOST_INVALID_ADMIN_URL),
    });
    expect(fetchGhostSite).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it.each([
    ['missing colon', KEY_ID],
    ['short id', `${KEY_ID.slice(1)}:${KEY_SECRET}`],
    ['short secret', `${KEY_ID}:${KEY_SECRET.slice(1)}`],
    ['non-hex secret', `${KEY_ID}:${'zz'.repeat(32)}`],
  ])('rejects a malformed Admin API key (%s) before any network call', async (_name, key) => {
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: key }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.GHOST_INVALID_API_KEY,
      field: 'adminApiKey',
      error: errorMessage(ERROR_CODES.GHOST_INVALID_API_KEY),
    });
    expect(fetchGhostSite).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid JSON', () => new Request('http://localhost/api/ghost-connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })],
    ['JSON array', () => jsonRequest([])],
    ['JSON null', () => jsonRequest(null)],
    ['JSON string', () => jsonRequest('x')],
  ])('rejects malformed request bodies (%s) with 400', async (_name, makeRequest) => {
    const res = await POST(makeRequest());
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, code: 'VALIDATION_FAILED', field: 'body' });
    expect(fetchGhostSite).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid_url', 400, ERROR_CODES.GHOST_INVALID_ADMIN_URL, 'adminApiUrl'],
    ['invalid_key', 400, ERROR_CODES.GHOST_INVALID_API_KEY, 'adminApiKey'],
    ['url_not_allowed', 400, ERROR_CODES.GHOST_URL_NOT_ALLOWED, 'adminApiUrl'],
    ['unauthorized', 422, ERROR_CODES.GHOST_CREDENTIAL_REJECTED, 'adminApiKey'],
    ['forbidden', 403, ERROR_CODES.GHOST_ACCESS_FORBIDDEN, 'adminApiKey'],
    ['not_found', 404, ERROR_CODES.GHOST_SITE_NOT_FOUND, 'adminApiUrl'],
    ['invalid_response', 422, ERROR_CODES.GHOST_INVALID_RESPONSE, 'adminApiUrl'],
    ['content_rejected', 502, ERROR_CODES.GHOST_UNAVAILABLE, 'adminApiUrl'],
    ['too_large', 502, ERROR_CODES.GHOST_UNAVAILABLE, 'adminApiUrl'],
    ['rate_limited', 502, ERROR_CODES.GHOST_UNAVAILABLE, 'adminApiUrl'],
    ['transient', 502, ERROR_CODES.GHOST_UNAVAILABLE, 'adminApiUrl'],
    ['timeout', 502, ERROR_CODES.GHOST_UNAVAILABLE, 'adminApiUrl'],
    ['publish_unknown', 502, ERROR_CODES.GHOST_UNAVAILABLE, 'adminApiUrl'],
  ] as const)('maps GhostError(%s) to %i %s with the matching field', async (ghostCode, status, code, field) => {
    const { upserted } = mockSupabase();
    const error = new GhostError(ghostCode, `provider detail with ${KEY_SECRET}`);
    vi.mocked(fetchGhostSite).mockRejectedValue(error);
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(status);
    const body = await res.json();
    expect(body).toMatchObject({
      success: false,
      code,
      field,
      error: errorMessage(code),
    });
    expect(JSON.stringify(body)).not.toContain(KEY_SECRET);
    expect(JSON.stringify(body)).not.toContain('provider detail');
    expect(upserted).toHaveLength(0);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('ghost', 'connect', error, USER_ID);
  });

  it('preserves unreferenced account metadata on reconnect and refreshes site fields', async () => {
    const { upserted } = mockSupabase({
      existing: {
        account_metadata: {
          adminApiUrl: 'https://blog.example.com/ghost',
          siteTitle: 'Old title',
          siteUrl: 'https://old.example.com/',
          icon: 'https://blog.example.com/content/images/old-icon.png',
          limits: { titleMaxChars: 60, bodyMaxChars: 2000 },
          customField: 'keep-me',
        },
      },
    });
    vi.mocked(fetchGhostSite).mockResolvedValueOnce({ title: 'New title', url: 'https://new.example.com/' });
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(200);
    expect(upserted[0]?.account_metadata).toEqual({
      adminApiUrl: NORMALIZED,
      siteTitle: 'New title',
      siteUrl: 'https://new.example.com/',
      limits: { titleMaxChars: 60, bodyMaxChars: 2000 },
      customField: 'keep-me',
    });
    expect(upserted[0]?.account_metadata).not.toHaveProperty('icon');
  });

  it('returns 500 and reports the failure when existing account metadata cannot be read', async () => {
    const selectError = { message: 'metadata read failed' };
    const { upserted } = mockSupabase({ selectError });
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ success: false, error: 'Could not save the Ghost account.' });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('ghost', 'connect', selectError, USER_ID);
    expect(upserted).toHaveLength(0);
    expect(reportProfileFetched).not.toHaveBeenCalled();
  });

  it('returns 500 and reports the failure when saving the account fails', async () => {
    const upsertError = { message: 'db down' };
    mockSupabase({ upsertError });
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, error: 'Could not save the Ghost account.' });
    expect(JSON.stringify(body)).not.toContain(KEY_SECRET);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('ghost', 'connect', upsertError, USER_ID);
    expect(reportProfileFetched).not.toHaveBeenCalled();
  });

  it('returns 500 when the upsert returns no row', async () => {
    mockSupabase({ upserted: null });
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ success: false, error: 'Could not save the Ghost account.' });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'ghost',
      'connect',
      expect.any(Error),
      USER_ID,
    );
  });

  it('returns a generic 500 for unexpected failures without leaking the key', async () => {
    const error = new Error(`unexpected failure with ${RAW_KEY}`);
    vi.mocked(fetchGhostSite).mockRejectedValue(error);
    const res = await POST(formRequest({ adminApiUrl: ADMIN_URL, adminApiKey: RAW_KEY }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, error: 'Could not connect the Ghost account.' });
    expect(JSON.stringify(body)).not.toContain(KEY_SECRET);
    expect(JSON.stringify(body)).not.toContain(KEY_ID);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('ghost', 'connect', error, USER_ID);
  });
});
