import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildWhopAuthorizeUrl,
  exchangeWhopCode,
  isWhopConfigured,
  refreshWhopTokens,
  revokeWhopToken,
  whopApi,
  whopConfig,
  WhopApiError,
} from '@/lib/whop/whop-client';
import { validateCreateProductInput, variantRequestBody } from '@/lib/whop/whop-sales';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  process.env.WHOP_CLIENT_ID = 'client-1';
  process.env.WHOP_CLIENT_SECRET = 'secret-1';
  process.env.WHOP_WEBHOOK_SECRET = 'ws_test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://post-engineer.com/';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('whop client', () => {
  it('config fails fast when env is missing', () => {
    delete process.env.WHOP_CLIENT_ID;
    expect(() => whopConfig()).toThrow('not configured');
  });

  it('reports configured only when every Whop credential is present', () => {
    expect(isWhopConfigured()).toBe(true);
    process.env.WHOP_WEBHOOK_SECRET = '   ';
    expect(isWhopConfigured()).toBe(false);
    delete process.env.WHOP_CLIENT_SECRET;
    expect(isWhopConfigured()).toBe(false);
  });

  it('authorize url carries pkce, nonce, scopes and company', () => {
    const url = new URL(buildWhopAuthorizeUrl({ businessId: 'biz_1', state: 'state-1', codeVerifier: 'verifier-1' }));
    expect(url.searchParams.get('company_id')).toBe('biz_1');
    expect(url.searchParams.get('nonce')).toBe('state-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('member:basic:read');
    expect(url.searchParams.get('redirect_uri')).toBe('https://post-engineer.com/api/whop-auth/callback');
  });

  it('exchanges and refreshes tokens, revokes refresh token', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes('/oauth/revoke')) return new Response('', { status: 200 });
        return jsonResponse({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 });
      }),
    );
    await expect(exchangeWhopCode('code-1', 'verifier-1', 'biz_1')).resolves.toMatchObject({ accessToken: 'access-1' });
    await expect(refreshWhopTokens('refresh-1', 'biz_1')).resolves.toMatchObject({ refreshToken: 'refresh-1' });
    await revokeWhopToken('refresh-1');
    expect(calls).toHaveLength(3);
  });

  it('api calls pin version date, bearer and idempotency key; errors hide provider text', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        seen.push({ url, init });
        return jsonResponse({ id: 'prod_1' });
      }),
    );
    await expect(whopApi('access-1', 'POST', '/products', { title: 'Alerts' }, 'key-1')).resolves.toEqual({ id: 'prod_1' });
    const headers = seen[0].init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer access-1');
    expect(headers['Api-Version-Date']).toBe('2026-12-23');
    expect(headers['Idempotency-Key']).toBe('key-1');
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ detail: 'plan limit reached' }, 422)));
    await expect(whopApi('access-1', 'GET', '/products')).rejects.toThrow('status 422');
    await expect(whopApi('access-1', 'GET', '/products')).rejects.toThrow('plan limit reached');
  });

  it('token response without tokens fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})));
    await expect(exchangeWhopCode('code', 'verifier', 'biz_1')).rejects.toThrow('did not include tokens');
  });
});

describe('whop error capture (#1305)', () => {
  async function captureError(promise: Promise<unknown>): Promise<WhopApiError> {
    try {
      await promise;
    } catch (error) {
      expect(error).toBeInstanceOf(WhopApiError);
      return error as WhopApiError;
    }
    throw new Error('expected the call to reject');
  }

  it('token exchange failure carries status, step, businessId and sanitized JSON detail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          {
            error: 'invalid_client',
            error_description: 'company mismatch for this client',
            access_token: 'fake-access-token-value',
            refresh_token: 'fake-refresh-token-value',
            client_secret: 'fake-client-secret-value',
            code_verifier: 'fake-verifier-value',
          },
          403,
        ),
      ),
    );
    const error = await captureError(exchangeWhopCode('code-1', 'verifier-1', 'biz_1'));
    expect(error.status).toBe(403);
    expect(error.step).toBe('token_exchange');
    expect(error.businessId).toBe('biz_1');
    expect(error.operation).toContain('POST');
    expect(error.operation).toContain('/oauth/token');
    expect(error.upstreamDetail).toContain('invalid_client');
    expect(error.upstreamDetail).toContain('company mismatch for this client');
    expect(error.message).toContain('token_exchange');
    expect(error.message).toContain('403');
    const rendered = `${error.message} ${error.upstreamDetail ?? ''} ${JSON.stringify(error)}`;
    expect(rendered).not.toContain('fake-access-token-value');
    expect(rendered).not.toContain('fake-refresh-token-value');
    expect(rendered).not.toContain('fake-client-secret-value');
    expect(rendered).not.toContain('fake-verifier-value');
  });

  it('refresh and revoke failures are distinguishable by step', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'invalid_grant', error_description: 'refresh token revoked upstream' }, 401)),
    );
    const refreshError = await captureError(refreshWhopTokens('refresh-1', 'biz_9'));
    expect(refreshError.step).toBe('token_refresh');
    expect(refreshError.businessId).toBe('biz_9');
    expect(refreshError.upstreamDetail).toContain('invalid_grant');

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'bad_request' }, 400)));
    const revokeError = await captureError(revokeWhopToken('refresh-1'));
    expect(revokeError.step).toBe('token_revoke');
    expect(revokeError.operation).toContain('/oauth/revoke');
  });

  it('whopApi failure carries method and path and redacts secret fields in a JSON body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ message: 'forbidden for this account', access_token: 'fake-access-token-value', nested: { client_secret: 'fake-client-secret-value' } }, 403),
      ),
    );
    const error = await captureError(whopApi('access-1', 'GET', '/accounts/me'));
    expect(error.status).toBe(403);
    expect(error.operation).toBe('GET /accounts/me');
    expect(error.upstreamDetail).toContain('forbidden for this account');
    const rendered = `${error.message} ${error.upstreamDetail ?? ''}`;
    expect(rendered).not.toContain('fake-access-token-value');
    expect(rendered).not.toContain('fake-client-secret-value');
  });

  it('JSON body without known error fields falls back to the redacted body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          {
            upstream: { access_token: 'fake-access-token-value', note: 'denied upstream' },
            flags: ['alpha', 'beta'],
            count: 3,
          },
          403,
        ),
      ),
    );
    const error = await captureError(whopApi('access-1', 'GET', '/products'));
    expect(error.upstreamDetail).toContain('denied upstream');
    expect(error.upstreamDetail).toContain('[redacted]');
    expect(error.upstreamDetail).not.toContain('fake-access-token-value');
  });

  it('nested error object and numeric code are surfaced', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { code: 'company_suspended', message: 'company is suspended' } }, 403)),
    );
    const nested = await captureError(whopApi('access-1', 'GET', '/accounts/me'));
    expect(nested.upstreamDetail).toContain('company_suspended');
    expect(nested.upstreamDetail).toContain('company is suspended');

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: 'invalid_request', code: 12345 }, 400)));
    const numeric = await captureError(whopApi('access-1', 'GET', '/products'));
    expect(numeric.upstreamDetail).toContain('invalid_request');
    expect(numeric.upstreamDetail).toContain('12345');
  });

  it('empty and scalar bodies produce no invented detail; bearer and colon secrets are redacted in text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    const empty = await captureError(whopApi('access-1', 'GET', '/products'));
    expect(empty.upstreamDetail).toBeNull();
    expect(empty.message).not.toContain(': :');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('"scalar failure"', { status: 400 })));
    const scalar = await captureError(whopApi('access-1', 'GET', '/products'));
    expect(scalar.upstreamDetail).toContain('scalar failure');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('denied Bearer fake-bearer-value and client_secret: fake-secret-value end', { status: 403 })),
    );
    const text = await captureError(whopApi('access-1', 'GET', '/products'));
    expect(text.upstreamDetail).toContain('Bearer [redacted]');
    expect(text.upstreamDetail).not.toContain('fake-bearer-value');
    expect(text.upstreamDetail).not.toContain('fake-secret-value');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('prefix {"client_secret": "fake-secret-value", "note": "kept"} suffix', { status: 403 })),
    );
    const quoted = await captureError(whopApi('access-1', 'GET', '/products'));
    expect(quoted.upstreamDetail).toContain('"client_secret": "[redacted]"');
    expect(quoted.upstreamDetail).toContain('kept');
    expect(quoted.upstreamDetail).not.toContain('fake-secret-value');
  });

  it('non-JSON failure body is truncated to 500 chars and key=value secrets are redacted', async () => {
    const body = `denied access_token=fake-access-token-value code_verifier=fake-verifier-value ${'x'.repeat(600)}`;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 403 })));
    const error = await captureError(whopApi('access-1', 'POST', '/products', { title: 'Alerts' }));
    expect(error.upstreamDetail).not.toBeNull();
    expect((error.upstreamDetail ?? '').length).toBeLessThanOrEqual(500);
    expect(error.upstreamDetail).not.toContain('fake-access-token-value');
    expect(error.upstreamDetail).not.toContain('fake-verifier-value');
    expect(error.message).not.toContain('fake-access-token-value');
  });
});

describe('whop sales validation', () => {
  it('rejects bad title, empty variants and bad currency', () => {
    expect(() => validateCreateProductInput('', [{ currency: 'usd', initialPrice: '9.00' }])).toThrow();
    expect(() => validateCreateProductInput('Alerts', [])).toThrow();
    expect(() => validateCreateProductInput('Alerts', [{ currency: 'US', initialPrice: '9.00' }])).toThrow();
    expect(() =>
      validateCreateProductInput('Alerts', [{ currency: 'usd', initialPrice: '9.00', trialPeriodDays: 400 }]),
    ).toThrow();
  });

  it('builds variant request body for subscription and one-time', () => {
    const sub = variantRequestBody('biz_1', 'prod_1', 'persona-1', {
      currency: 'usd',
      initialPrice: '9.00',
      renewalPrice: '9.00',
      billingPeriodDays: 30,
      trialPeriodDays: 7,
    });
    expect(sub).toMatchObject({ account_id: 'biz_1', product_id: 'prod_1', billing_type: 'renewal' });
    const once = variantRequestBody('biz_1', 'prod_1', 'persona-1', { currency: 'usd', initialPrice: '19.00' });
    expect(once.billing_type).toBe('one_time');
  });
});

describe('whop token payload guard', () => {
  it('corrupt token payload surfaces needs_reconnect, not TypeError', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const { encryptJson } = await import('@/lib/token-crypto');
    const { decryptWhopTokens, encryptWhopTokens } = await import('@/lib/whop/whop-tokens');
    expect(() => decryptWhopTokens(encryptJson({ access_token: 42 } as never))).toThrow('needs reconnect');
    const roundTrip = decryptWhopTokens(
      encryptWhopTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: 123 }),
    );
    expect(roundTrip).toEqual({ accessToken: 'a', refreshToken: 'r', expiresAt: 123 });
  });
});
