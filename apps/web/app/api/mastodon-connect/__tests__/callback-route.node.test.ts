import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});
vi.mock('@/lib/oauth/session-user', () => ({
  sessionUserId: vi.fn(),
}));
vi.mock('@/lib/oauth-connect', () => ({
  consumeOAuthState: vi.fn(),
  hashOAuthState: vi.fn((state: string) => `hash:${state}`),
}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(async () => undefined),
}));
vi.mock('@/lib/social-accounts', () => ({
  upsertSocialAccount: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/mastodon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/mastodon')>();
  return {
    ...actual,
    exchangeMastodonCode: vi.fn(),
    verifyMastodonCredentials: vi.fn(),
    fetchMastodonInstance: vi.fn(),
  };
});

import { NextRequest, NextResponse } from 'next/server';
import { GET } from '@/app/api/mastodon-connect/callback/[[...server]]/route';
import {
  reportProfileFetched,
  reportProfileFetchFailed,
} from '@/lib/account-profile-telemetry';
import { ERROR_CODES } from '@/lib/error-codes';
import {
  MastodonError,
  exchangeMastodonCode,
  fetchMastodonInstance,
  mastodonAccountMetadata,
  verifyMastodonCredentials,
  type MastodonInstanceInfo,
  type MastodonProfile,
} from '@/lib/mastodon';
import { defaultMastodonLimits } from '@/lib/mastodon-text';
import { mastodonRedirectUri } from '@/lib/oauth/mastodon-callback-server';
import { consumeOAuthState, type StoredOAuthState } from '@/lib/oauth-connect';
import { sessionUserId } from '@/lib/oauth/session-user';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { upsertSocialAccount } from '@/lib/social-accounts';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const USER_ID = 'user-1';
function redirectFor(host: string): string {
  return mastodonRedirectUri('https://app.example/api/mastodon-connect/callback', host);
}

const REDIRECT_URI = redirectFor('mastodon.example');
const CALLBACK_PATH = new URL(REDIRECT_URI).pathname;
const CLIENT_SECRET = 'client-secret-do-not-leak';

const STORED: StoredOAuthState = {
  userId: USER_ID,
  provider: 'mastodon',
  nonce: 'nonce-1',
  redirectUri: REDIRECT_URI,
  context: {
    instance: 'mastodon.example',
    client_id: 'cid-1',
    client_secret: CLIENT_SECRET,
    startedVia: 'web',
  },
};

const PROFILE: MastodonProfile = {
  id: '42',
  username: 'alice',
  acct: 'alice@mastodon.example',
  displayName: 'Alice',
  avatar: 'https://files.mastodon.example/alice.png',
};

function instance(host: string): MastodonInstanceInfo {
  return { host, title: 'Example', version: '4.3.0', limits: defaultMastodonLimits() };
}

function callbackRequest(query: string, path = CALLBACK_PATH): NextRequest {
  return new NextRequest(`http://localhost${path}?${query}`);
}

async function popupPayload(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  const match = /var payload = (.*);/.exec(text);
  if (match === null) throw new Error('popup payload not found');
  return JSON.parse(match[1]) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sessionUserId).mockResolvedValue(USER_ID);
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ __mock: 'service-client' } as never);
  vi.mocked(consumeOAuthState).mockResolvedValue(STORED);
  vi.mocked(exchangeMastodonCode).mockResolvedValue({ accessToken: 'access-token-1', tokenType: 'Bearer' });
  vi.mocked(verifyMastodonCredentials).mockResolvedValue(PROFILE);
  vi.mocked(fetchMastodonInstance).mockResolvedValue(instance('mastodon.example'));
  vi.mocked(upsertSocialAccount).mockResolvedValue({ id: 'row-1' } as never);
});

describe('GET /api/mastodon-connect/callback — success', () => {
  it('is rate limited with its own bucket before session or state work', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false }, { status: 429 }),
    );
    const response = await GET(callbackRequest('state=s1&code=c1'));
    expect(response.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.mastodonCallback);
    expect(sessionUserId).not.toHaveBeenCalled();
    expect(consumeOAuthState).not.toHaveBeenCalled();
  });

  it('consumes the stored encrypted state before exchanging the code and saves the verified account', async () => {
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(response.status).toBe(200);
    const payload = await popupPayload(response);
    const now = Date.now();
    expect(payload).toMatchObject({
      type: 'mastodon-oauth-success',
      account: {
        provider: 'mastodon',
        recordId: 'row-1',
        providerAccountId: 'mastodon.example:42',
        accountName: '@alice@mastodon.example',
        instance: 'mastodon.example',
        acct: 'alice@mastodon.example',
        displayName: 'Alice',
        avatar: 'https://files.mastodon.example/alice.png',
        profilePictureUrl: 'https://files.mastodon.example/alice.png',
      },
    });
    const account = payload.account as Record<string, unknown>;
    expect(typeof account.connectedAt).toBe('number');
    expect(typeof account.lastUsed).toBe('number');
    expect(account.connectedAt as number).toBeLessThanOrEqual(now);
    expect(account.connectedAt as number).toBeGreaterThan(now - 60_000);

    expect(consumeOAuthState).toHaveBeenCalledWith(expect.anything(), 'state-1', USER_ID);
    expect(exchangeMastodonCode).toHaveBeenCalledWith({
      host: 'mastodon.example',
      clientId: 'cid-1',
      clientSecret: CLIENT_SECRET,
      code: 'code-1',
      redirectUri: REDIRECT_URI,
    });
    expect(verifyMastodonCredentials).toHaveBeenCalledWith('mastodon.example', 'access-token-1');
    expect(fetchMastodonInstance).toHaveBeenCalledWith('mastodon.example');
    expect(
      vi.mocked(consumeOAuthState).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(exchangeMastodonCode).mock.invocationCallOrder[0]);

    expect(upsertSocialAccount).toHaveBeenCalledWith(expect.anything(), {
      userId: USER_ID,
      provider: 'mastodon',
      providerAccountId: 'mastodon.example:42',
      accountName: '@alice@mastodon.example',
      accountMetadata: {
        ...mastodonAccountMetadata(instance('mastodon.example'), PROFILE),
        profileSyncedAt: expect.any(String),
      },
      tokens: {
        access_token: 'access-token-1',
        token_type: 'Bearer',
      },
      tokenExpiresAt: null,
    });
    expect(reportProfileFetched).toHaveBeenCalledWith('mastodon', 'connect', {
      accountName: '@alice@mastodon.example',
      pictureUrl: 'https://files.mastodon.example/alice.png',
    });
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
    const rawResponse = JSON.stringify(payload);
    expect(rawResponse).not.toContain(CLIENT_SECRET);
    expect(rawResponse).not.toContain('access-token-1');
  });

  it('defers to the owner confirmation page and saves nothing when the link was started by a key or app (#1453)', async () => {
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
    vi.mocked(createSupabaseServiceClient).mockReturnValue({
      from: () => ({ insert: vi.fn(async () => ({ error: null })) }),
    } as never);
    vi.mocked(consumeOAuthState).mockResolvedValueOnce({
      ...STORED,
      context: { instance: 'mastodon.example', client_id: 'cid-1', client_secret: CLIENT_SECRET, startedVia: 'link' },
    });
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location') ?? '').toContain('/accounts/connect/confirm?state=');
    expect(exchangeMastodonCode).toHaveBeenCalled();
    expect(verifyMastodonCredentials).toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('keeps accounts with the same Mastodon account id on different instances distinct', async () => {
    const storedA: StoredOAuthState = {
      ...STORED,
      redirectUri: redirectFor('a.example'),
      context: { instance: 'a.example', client_id: 'cid-a', client_secret: 'sec-a', startedVia: 'web' },
    };
    const storedB: StoredOAuthState = {
      ...STORED,
      redirectUri: redirectFor('b.example'),
      context: { instance: 'b.example', client_id: 'cid-b', client_secret: 'sec-b', startedVia: 'web' },
    };
    vi.mocked(consumeOAuthState).mockImplementation(async (_supabase, state) => {
      if (state === 'state-a') return storedA;
      if (state === 'state-b') return storedB;
      return null;
    });
    vi.mocked(exchangeMastodonCode).mockImplementation(async ({ host }) => ({
      accessToken: `token-${host}`,
      tokenType: 'Bearer',
    }));
    vi.mocked(verifyMastodonCredentials).mockImplementation(async (host) => ({
      ...PROFILE,
      acct: `alice@${host}`,
    }));
    vi.mocked(fetchMastodonInstance).mockImplementation(async (host) => instance(host));
    vi.mocked(upsertSocialAccount)
      .mockResolvedValueOnce({ id: 'row-a' } as never)
      .mockResolvedValueOnce({ id: 'row-b' } as never);

    const first = await GET(callbackRequest('state=state-a&code=code-a', new URL(redirectFor('a.example')).pathname));
    const second = await GET(callbackRequest('state=state-b&code=code-b', new URL(redirectFor('b.example')).pathname));
    const firstPayload = await popupPayload(first);
    const secondPayload = await popupPayload(second);

    expect((firstPayload.account as Record<string, unknown>).providerAccountId).toBe('a.example:42');
    expect((secondPayload.account as Record<string, unknown>).providerAccountId).toBe('b.example:42');
    expect((firstPayload.account as Record<string, unknown>).accountName).toBe('@alice@a.example');
    expect((secondPayload.account as Record<string, unknown>).accountName).toBe('@alice@b.example');

    expect(vi.mocked(upsertSocialAccount).mock.calls.map((call) => call[1].providerAccountId)).toEqual([
      'a.example:42',
      'b.example:42',
    ]);
    expect(vi.mocked(upsertSocialAccount).mock.calls[0][1].accountMetadata).toMatchObject({
      instance: 'a.example',
      acct: 'alice@a.example',
    });
    expect(vi.mocked(upsertSocialAccount).mock.calls[1][1].accountMetadata).toMatchObject({
      instance: 'b.example',
      acct: 'alice@b.example',
    });
  });

  it('stores the complete Mastodon instance limits in account metadata', async () => {
    const custom: MastodonInstanceInfo = {
      host: 'mastodon.example',
      title: 'Example',
      version: '4.3.0',
      limits: {
        maxCharacters: 1000,
        charactersReservedPerUrl: 20,
        maxMediaAttachments: 2,
        imageSizeLimit: 1024,
        videoSizeLimit: 2048,
        descriptionLimit: 500,
        supportedMimeTypes: ['image/png', 'video/mp4'],
      },
    };
    vi.mocked(fetchMastodonInstance).mockResolvedValueOnce(custom);
    await GET(callbackRequest('state=state-1&code=code-1'));
    expect(vi.mocked(upsertSocialAccount).mock.calls[0][1].accountMetadata).toEqual({
      ...mastodonAccountMetadata(custom, PROFILE),
      profileSyncedAt: expect.any(String),
    });
  });
});

describe('GET /api/mastodon-connect/callback — validation and errors', () => {
  it('returns a popup error without a session and never consumes state', async () => {
    vi.mocked(sessionUserId).mockResolvedValueOnce(null);
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(consumeOAuthState).not.toHaveBeenCalled();
  });

  it('returns a popup error when the state parameter is missing', async () => {
    const response = await GET(callbackRequest('code=code-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(consumeOAuthState).not.toHaveBeenCalled();
  });

  it('returns a popup error when state consumption throws or returns nothing', async () => {
    vi.mocked(consumeOAuthState).mockRejectedValueOnce(new Error('db down'));
    const failed = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(failed)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('mastodon', 'connect', expect.any(Error), USER_ID);
    expect(exchangeMastodonCode).not.toHaveBeenCalled();

    vi.mocked(consumeOAuthState).mockResolvedValueOnce(null);
    const missing = await GET(callbackRequest('state=state-2&code=code-1'));
    expect(await popupPayload(missing)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledTimes(1);
  });

  it('rejects state belonging to another provider without reporting an owner alert', async () => {
    vi.mocked(consumeOAuthState).mockResolvedValueOnce({ ...STORED, provider: 'bluesky' });
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('rejects a provider error before consuming state or alerting the owner', async () => {
    const response = await GET(callbackRequest('state=state-1&error=access_denied'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(consumeOAuthState).not.toHaveBeenCalled();
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('rejects a callback without a code before consuming state without calling Mastodon', async () => {
    const response = await GET(callbackRequest('state=state-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(consumeOAuthState).not.toHaveBeenCalled();
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it.each([
    ['no context', { ...STORED, context: undefined }],
    ['missing client secret', { ...STORED, context: { instance: 'mastodon.example', client_id: 'cid-1' } }],
    ['empty client id', { ...STORED, context: { instance: 'mastodon.example', client_id: '', client_secret: 's' } }],
    ['blank redirect uri', { ...STORED, redirectUri: '' }],
  ])('rejects stored state with %s', async (_name, stored) => {
    vi.mocked(consumeOAuthState).mockResolvedValueOnce(stored as StoredOAuthState);
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('rejects a stored instance that is not a normalized host before calling Mastodon', async () => {
    vi.mocked(consumeOAuthState).mockResolvedValueOnce({
      ...STORED,
      context: { instance: 'https://mastodon.example', client_id: 'cid-1', client_secret: 'sec' },
    });
    const mismatch = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(mismatch)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_HOST_BLOCKED,
    });
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();

    vi.mocked(consumeOAuthState).mockResolvedValueOnce({
      ...STORED,
      context: { instance: 'http://mastodon.example', client_id: 'cid-1', client_secret: 'sec' },
    });
    const invalid = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(invalid)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_HOST_BLOCKED,
    });
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it.each([
    ['oauth_failed', 400, ERROR_CODES.MASTODON_OAUTH_FAILED, false],
    ['unauthorized', 401, ERROR_CODES.MASTODON_OAUTH_FAILED, false],
    ['rate_limited', 429, ERROR_CODES.MASTODON_RATE_LIMITED, true],
    ['transient', 502, ERROR_CODES.MASTODON_UNREACHABLE, true],
    ['content_rejected', 422, ERROR_CODES.MASTODON_UNREACHABLE, true],
    ['not_mastodon', 400, ERROR_CODES.MASTODON_INSTANCE_REJECTED, false],
    ['endpoint_unavailable', 404, ERROR_CODES.MASTODON_INSTANCE_REJECTED, false],
    ['invalid_response', 400, ERROR_CODES.MASTODON_INSTANCE_REJECTED, false],
    ['registration_disabled', 400, ERROR_CODES.MASTODON_REGISTRATION_DISABLED, false],
    ['private_host', 400, ERROR_CODES.MASTODON_HOST_BLOCKED, false],
  ] as const)('maps Mastodon error %s to %s', async (code, status, errorCode, reports) => {
    vi.mocked(exchangeMastodonCode).mockRejectedValueOnce(new MastodonError(code, 'failure', status));
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: errorCode,
    });
    expect(upsertSocialAccount).not.toHaveBeenCalled();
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
  });

  it('maps a profile verification failure to a popup error and saves nothing', async () => {
    vi.mocked(verifyMastodonCredentials).mockRejectedValueOnce(
      new MastodonError('unauthorized', 'credential rejected', 401),
    );
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('maps an unexpected error to the generic OAuth failure code and reports it', async () => {
    vi.mocked(exchangeMastodonCode).mockRejectedValueOnce(new Error('boom'));
    const response = await GET(callbackRequest('state=state-1&code=code-1'));
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('mastodon', 'connect', expect.any(Error), USER_ID);
  });
});

describe('GET /api/mastodon-connect/callback — the server the flow started with', () => {
  async function expectRefused(response: Response): Promise<void> {
    expect(await popupPayload(response)).toMatchObject({
      type: 'mastodon-oauth-error',
      code: ERROR_CODES.MASTODON_OAUTH_FAILED,
    });
    expect(exchangeMastodonCode).not.toHaveBeenCalled();
    expect(upsertSocialAccount).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  }

  it('refuses a code that arrives at the address of another server', async () => {
    const other = new URL(redirectFor('other.example'));
    await expectRefused(await GET(callbackRequest('state=state-1&code=code-1', other.pathname)));
  });

  it('refuses a code that arrives at the address without a server', async () => {
    await expectRefused(await GET(callbackRequest('state=state-1&code=code-1', '/api/mastodon-connect/callback')));
  });

  it.each([
    ['another server', 'https://other.example'],
    ['a server without https', 'http://mastodon.example'],
    ['a text that is not an address', 'mastodon.example'],
    ['an empty value', ''],
  ])('refuses a code whose issuer is %s', async (_label, issuer) => {
    await expectRefused(await GET(callbackRequest(`state=state-1&code=code-1&iss=${encodeURIComponent(issuer)}`)));
  });

  it.each(['https://mastodon.example', 'https://mastodon.example/', 'https://MASTODON.example'])(
    'accepts a code whose issuer is the same server, written as %s',
    async (issuer) => {
      const response = await GET(callbackRequest(`state=state-1&code=code-1&iss=${encodeURIComponent(issuer)}`));
      expect(await popupPayload(response)).toMatchObject({ type: 'mastodon-oauth-success' });
    },
  );

  it('finishes a flow that started before each server had its own address', async () => {
    vi.mocked(consumeOAuthState).mockResolvedValueOnce({
      ...STORED,
      redirectUri: 'https://app.example/api/mastodon-connect/callback',
    });
    const response = await GET(callbackRequest('state=state-1&code=code-1', '/api/mastodon-connect/callback'));
    expect(await popupPayload(response)).toMatchObject({ type: 'mastodon-oauth-success' });
  });
});
