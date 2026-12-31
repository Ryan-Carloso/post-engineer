import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import {
  createOAuthState,
  decodeOAuthState,
  getFanvueCodeVerifier,
  isLocalHostname,
  oauthPopupResponse,
  resolveOAuthRedirectUri,
  setFanvueCodeVerifierCookie,
  setOAuthNonceCookie,
  verifyOAuthNonce,
} from '@/lib/oauth-utils';
import { OAUTH_POPUP_RESULT_STORAGE_KEY } from '@/lib/oauth/popup';

describe('OAuth redirect resolution', () => {
  const originalLocal = process.env.TEST_REDIRECT_LOCAL;
  const originalProduction = process.env.TEST_REDIRECT_PRODUCTION;

  beforeEach(() => {
    process.env.TEST_REDIRECT_LOCAL = 'http://localhost:3434/callback';
    process.env.TEST_REDIRECT_PRODUCTION = 'https://post-engineer.com/callback';
  });

  afterEach(() => {
    if (originalLocal === undefined) delete process.env.TEST_REDIRECT_LOCAL;
    else process.env.TEST_REDIRECT_LOCAL = originalLocal;
    if (originalProduction === undefined) delete process.env.TEST_REDIRECT_PRODUCTION;
    else process.env.TEST_REDIRECT_PRODUCTION = originalProduction;
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('uses the local redirect for %s requests outside production', (hostname: string): void => {
    const request: NextRequest = new NextRequest(`http://${hostname}:3434/api/oauth/start`);
    expect(resolveOAuthRedirectUri(request, 'TEST_REDIRECT_LOCAL', 'TEST_REDIRECT_PRODUCTION')).toBe('http://localhost:3434/callback');
  });

  it('uses the production redirect for production requests', () => {
    const request = new NextRequest('https://post-engineer.com/api/oauth/start');
    expect(resolveOAuthRedirectUri(request, 'TEST_REDIRECT_LOCAL', 'TEST_REDIRECT_PRODUCTION')).toBe('https://post-engineer.com/callback');
  });

  it('uses the production redirect even for localhost requests when NODE_ENV is production (proxy behind reverse proxy)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const request = new NextRequest('http://localhost:3000/api/oauth/start');
      expect(resolveOAuthRedirectUri(request, 'TEST_REDIRECT_LOCAL', 'TEST_REDIRECT_PRODUCTION')).toBe('https://post-engineer.com/callback');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('fails explicitly when the selected redirect is missing', () => {
    delete process.env.TEST_REDIRECT_LOCAL;
    const request = new NextRequest('http://127.0.0.1:3434/api/oauth/start');
    expect(() => resolveOAuthRedirectUri(request, 'TEST_REDIRECT_LOCAL', 'TEST_REDIRECT_PRODUCTION')).toThrow('TEST_REDIRECT_LOCAL');
  });

  it.each(['localhost.example.com', '127.0.0.1.example.com', '[::2]', 'post-engineer.com'])('rejects non-local hostname %s', (hostname: string): void => {
    expect(isLocalHostname(hostname)).toBe(false);
  });

  it('preserves redirectUri inside the OAuth state payload', () => {
    const { state } = createOAuthState({ provider: 'linkedin', redirectUri: 'http://localhost:3434/callback' });
    expect(decodeOAuthState(state)).toMatchObject({
      provider: 'linkedin',
      redirectUri: 'http://localhost:3434/callback',
    });
  });
});

describe('verifyOAuthNonce', () => {
  it('returns false instead of throwing when equal JS lengths have different UTF-8 byte lengths', () => {
    const request = new NextRequest('https://post-engineer.com/api/google-oauth/callback', {
      headers: { cookie: 'oauth_state_nonce=\u00e9a' },
    });
    expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'ab' }, 'user-a')).toBe(false);
  });

  it('accepts a matching nonce bound to the session user', () => {
    const originalKey = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    try {
      const mint = NextResponse.json({ ok: true });
      setOAuthNonceCookie(mint, 'nonce-1', 'user-a');
      const boundValue = decodeURIComponent(/oauth_state_nonce=([^;]*)/.exec(mint.headers.get('set-cookie') ?? '')?.[1] ?? '');
      const request = new NextRequest('https://post-engineer.com/api/google-oauth/callback', {
        headers: { cookie: `oauth_state_nonce=${boundValue}` },
      });
      expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'nonce-1' }, 'user-a')).toBe(true);
    } finally {
      if (originalKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = originalKey;
    }
  });
});

describe('user-bound OAuth nonce cookie (#1453)', () => {
  const VALID_KEY = Buffer.alloc(32, 7).toString('base64');
  const originalKey = process.env.TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = originalKey;
  });

  function boundCookieValue(userId: string, nonce: string): string {
    const response = NextResponse.json({ ok: true });
    setOAuthNonceCookie(response, nonce, userId);
    const setCookie = response.headers.get('set-cookie') ?? '';
    const match = /oauth_state_nonce=([^;]*)/.exec(setCookie);
    if (match === null) throw new Error('nonce cookie was not set');
    return decodeURIComponent(match[1]);
  }

  function callbackRequest(cookieValue: string): NextRequest {
    return new NextRequest('https://post-engineer.com/api/google-oauth/callback', {
      headers: { cookie: `oauth_state_nonce=${cookieValue}` },
    });
  }

  it('binds the cookie value to the user who started the flow', () => {
    const value = boundCookieValue('user-a', 'nonce-1');
    expect(value).not.toBe('nonce-1');
    expect(value.split('.')).toHaveLength(3);
    expect(value).toContain('user-a');
    expect(value).toContain('nonce-1');
  });

  it('accepts the callback when the session user is the user who started the flow', () => {
    const request = callbackRequest(boundCookieValue('user-a', 'nonce-1'));
    expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'nonce-1' }, 'user-a')).toBe(true);
  });

  it('refuses the callback after a change of user in the same browser', () => {
    const request = callbackRequest(boundCookieValue('user-a', 'nonce-1'));
    expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'nonce-1' }, 'user-b')).toBe(false);
  });

  it('refuses a cookie whose binding was tampered with', () => {
    const value = boundCookieValue('user-a', 'nonce-1');
    const tampered = `${value.slice(0, -1)}${value.endsWith('a') ? 'b' : 'a'}`;
    const request = callbackRequest(tampered);
    expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'nonce-1' }, 'user-a')).toBe(false);
  });

  it('refuses a cookie whose binding segment is too short to be a sealed binding', () => {
    const [userId, nonce] = boundCookieValue('user-a', 'nonce-1').split('.');
    const request = callbackRequest(`${userId}.${nonce}.x`);
    expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'nonce-1' }, 'user-a')).toBe(false);
  });

  it('refuses instead of throwing when the encryption key is gone at verify time', () => {
    const request = callbackRequest(boundCookieValue('user-a', 'nonce-1'));
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'nonce-1' }, 'user-a')).toBe(false);
  });

  it('refuses a legacy plain-nonce cookie with no user binding', () => {
    const request = callbackRequest('nonce-1');
    expect(verifyOAuthNonce(request, { provider: 'youtube', nonce: 'nonce-1' }, 'user-a')).toBe(false);
  });
});

describe('oauthPopupResponse (XSS hardening)', () => {
  const adversarial = '</script><script>alert(1)</script>';

  function extractPayload(html: string): Record<string, unknown> {
    const match = /var payload = (\{[\s\S]*?\});/.exec(html);
    expect(match).not.toBeNull();
    return JSON.parse(match![1]) as Record<string, unknown>;
  }

  it('does not emit an unescaped </script> for an attacker-controlled error param', async () => {
    const response = oauthPopupResponse('youtube-oauth-error', {
      error: `OAuth error: ${adversarial}`,
    });
    const html = await response.text();
    expect(html).not.toContain(adversarial);
    expect(html).not.toContain('</script><script>');
  });

  it('does not emit an unescaped </script> for an attacker-controlled error_description', async () => {
    const response = oauthPopupResponse('instagram-oauth-error', {
      error: 'Instagram OAuth error: access_denied',
      detail: adversarial,
    });
    const html = await response.text();
    expect(html).not.toContain(adversarial);
  });

  it('keeps the payload JSON-decodable with the original attacker string intact', async () => {
    const response = oauthPopupResponse('linkedin-oauth-error', {
      error: `LinkedIn OAuth error: ${adversarial}`,
      detail: adversarial,
    });
    const html = await response.text();
    const payload = extractPayload(html);
    expect(payload['error']).toBe(`LinkedIn OAuth error: ${adversarial}`);
    expect(payload['detail']).toBe(adversarial);
  });

  it('sets the HTML content type and clears the nonce cookie', async () => {
    const response = oauthPopupResponse('ok', {});
    expect(response.headers.get('content-type')).toContain('text/html');
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('oauth_state_nonce');
  });

  it('mirrors the payload through localStorage so the opener hears the result when window.opener is severed', async () => {
    const response = oauthPopupResponse('facebook-oauth-success', {
      account: { pages: [{ providerAccountId: '1477674102102447', accountName: "Check The Fill'ins" }] },
    });
    const html = await response.text();
    expect(html).toContain('window.opener.postMessage(payload, window.location.origin)');
    expect(html).toContain(`window.localStorage.setItem('${OAUTH_POPUP_RESULT_STORAGE_KEY}', JSON.stringify({ at: Date.now(), flowId: flowId, payload: payload }))`);
  });

  it('stamps the mirrored result with the SHA-256 flow id of the callback state', async () => {
    const response = oauthPopupResponse('facebook-oauth-success', {});
    const html = await response.text();

    expect(html).toContain("new URLSearchParams(window.location.search).get('state')");
    expect(html).toContain("window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(state))");
    expect(html).toContain('flowId: flowId');
  });

  it('keeps the storage mirror key in sync with the opener listener', async () => {
    const response = oauthPopupResponse('facebook-oauth-success', {});
    const html = await response.text();
    expect(html).toContain(`'${OAUTH_POPUP_RESULT_STORAGE_KEY}'`);
  });
});

describe('Fanvue PKCE code verifier cookie', () => {
  it('stores the verifier in an httpOnly cookie', () => {
    const json = NextResponse.json({ ok: true });
    setFanvueCodeVerifierCookie(json, 'verifier-1');
    const setCookie = json.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('fanvue_code_verifier=verifier-1');
    expect(setCookie).toContain('HttpOnly');
  });

  it('reads the verifier back from the request cookies', () => {
    const request = new NextRequest('https://post-engineer.com/api/fanvue-auth/callback', {
      headers: { cookie: 'fanvue_code_verifier=verifier-1' },
    });
    expect(getFanvueCodeVerifier(request)).toBe('verifier-1');
  });

  it('returns null when the verifier cookie is absent or empty', () => {
    expect(getFanvueCodeVerifier(new NextRequest('https://post-engineer.com/api/fanvue-auth/callback'))).toBeNull();
    const empty = new NextRequest('https://post-engineer.com/api/fanvue-auth/callback', {
      headers: { cookie: 'fanvue_code_verifier=' },
    });
    expect(getFanvueCodeVerifier(empty)).toBeNull();
  });

  it('oauthPopupResponse clears the verifier cookie on any outcome', async () => {
    const response = oauthPopupResponse('fanvue-oauth-success', {});
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('fanvue_code_verifier');
    expect(setCookie).toContain('Max-Age=0');
  });
});
