import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildWhopAuthorizeUrl,
  exchangeWhopCode,
  isWhopConfigured,
  refreshWhopTokens,
  revokeWhopToken,
  whopApi,
  whopConfig,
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
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ detail: 'secret provider text' }, 422)));
    await expect(whopApi('access-1', 'GET', '/products')).rejects.toThrow('status 422');
    await expect(whopApi('access-1', 'GET', '/products')).rejects.not.toThrow('secret provider text');
  });

  it('token response without tokens fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})));
    await expect(exchangeWhopCode('code', 'verifier', 'biz_1')).rejects.toThrow('did not include tokens');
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
