import * as fc from 'fast-check';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

import { isProtectedPath, PROTECTED_PREFIXES } from '@/lib/protected-routes';
import { getClientIp, profileForCaller, type CallerRateLimitProfiles } from '@/lib/rate-limit';
import { isSafeNextPath, safeNextPath } from '@/lib/safe-next-path';
import { sameOriginRedirect } from '@/lib/same-origin-redirect';
import { DCR_MAX_CLIENT_NAME_LENGTH, DCR_MAX_REDIRECT_URIS, readBoundedText } from '@/lib/oauth/dcr-limits';
import { isCimdClientId, validateDcrMetadata } from '@/lib/oauth/clients';
import { clientRedirectUrl, redirectUriAllowed } from '@/lib/oauth/redirect-uri';
import { sha256Base64Url, verifyPkceChallenge } from '@/lib/oauth/pkce';

const RUNS = 40;

const pathSegment = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,10}$/);
const safePath = fc
  .tuple(fc.array(pathSegment, { minLength: 1, maxLength: 4 }), fc.option(fc.stringMatching(/^[a-z0-9]{1,8}$/), { nil: undefined }))
  .map(([parts, query]) => (query === undefined ? `/${parts.join('/')}` : `/${parts.join('/')}?q=${query}`));

const httpsUrl = fc
  .tuple(fc.stringMatching(/^[a-z]{3,10}$/), pathSegment)
  .map(([host, page]) => `https://${host}.example/${page}`);

const profiles: CallerRateLimitProfiles = {
  browser: { name: 'prop-browser', limit: 10, windowMs: 1000 },
  machine: { name: 'prop-machine', limit: 2, windowMs: 1000 },
};

describe('open redirects stay on this origin', () => {
  it('accepts an absolute path and rejects a protocol, a protocol-relative path, and a backslash', () => {
    fc.assert(
      fc.property(safePath, (path) => {
        expect(isSafeNextPath(path)).toBe(true);
        expect(safeNextPath(path)).toBe(path);
        expect(new URL(path, 'http://localhost').origin).toBe('http://localhost');
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(
        fc.oneof(
          fc.webUrl(),
          fc.stringMatching(/^[a-z0-9]{1,12}$/),
          fc.stringMatching(/^[a-z0-9]{1,8}$/).map((part) => `//${part}`),
          fc.stringMatching(/^[a-z0-9]{1,8}$/).map((part) => `/go\\${part}`),
        ),
        (value) => {
          expect(isSafeNextPath(value)).toBe(false);
          expect(safeNextPath(value)).toBe('/');
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('puts only the path in Location, for both redirect statuses', () => {
    fc.assert(
      fc.property(safePath, fc.constantFrom(302 as const, 307 as const), (path, status) => {
        const response = sameOriginRedirect(path, status);
        expect(response.status).toBe(status);
        expect(response.headers.get('Location')).toBe(path);
        expect(response.headers.get('Location')).not.toMatch(/^https?:/i);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('protected routes match whole segments', () => {
  it('protects the home page and each prefix, and leaves a longer sibling public', () => {
    fc.assert(
      fc.property(pathSegment, (rest) => {
        expect(isProtectedPath('/')).toBe(true);
        for (const prefix of PROTECTED_PREFIXES) {
          const joined = `${prefix}${rest}`;
          expect(isProtectedPath(prefix)).toBe(true);
          expect(isProtectedPath(`${prefix}/${rest}`)).toBe(true);
          expect(isProtectedPath(joined)).toBe(PROTECTED_PREFIXES.some((other) => other === joined));
        }
        expect(isProtectedPath(`/login/${rest}`)).toBe(false);
        expect(isProtectedPath(`/docs/${rest}`)).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it('keeps a joined prefix protected when the letters spell another prefix', () => {
    expect(isProtectedPath('/accounts')).toBe(true);
    expect(isProtectedPath('/personas')).toBe(true);
    expect(isProtectedPath('/accountx')).toBe(false);
  });
});

describe('the trusted client ip is the last forwarded hop', () => {
  it('ignores a spoofed first address when the platform is not Vercel', () => {
    vi.stubEnv('VERCEL', undefined);
    vi.stubEnv('TRUSTED_PROXY_HOPS', '1');
    try {
      fc.assert(
        fc.property(fc.array(fc.ipV4(), { minLength: 1, maxLength: 5 }), fc.ipV4(), (spoofed, trusted) => {
          const request = new NextRequest('http://localhost/api/test', {
            headers: { 'x-forwarded-for': [...spoofed, trusted].join(', ') },
          });
          expect(getClientIp(request)).toBe(trusted);
        }),
        { numRuns: RUNS },
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('machine callers share the tighter profile', () => {
  it('uses the machine profile for an API key or an OAuth caller', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (isApiKey, isOAuth) => {
        const profile = profileForCaller({ isApiKey, isOAuth }, profiles);
        const machine = isApiKey || isOAuth;
        expect(profile.name).toBe(machine ? 'prop-machine' : 'prop-browser');
      }),
      { numRuns: RUNS },
    );
  });
});

describe('oauth redirect allowlist', () => {
  it('allows https and loopback http, and rejects every other scheme, host, and fragment', () => {
    fc.assert(
      fc.property(httpsUrl, (url) => {
        expect(redirectUriAllowed(url)).toBe(true);
        expect(redirectUriAllowed(`${url}#frag`)).toBe(false);
      }),
      { numRuns: RUNS },
    );
    fc.assert(
      fc.property(pathSegment, (page) => {
        expect(redirectUriAllowed(`http://localhost/${page}`)).toBe(true);
        expect(redirectUriAllowed(`http://127.0.0.1/${page}`)).toBe(true);
        expect(redirectUriAllowed(`http://[::1]/${page}`)).toBe(true);
        expect(redirectUriAllowed(`http://localhost.evil.test/${page}`)).toBe(false);
        expect(redirectUriAllowed(`http://example.com/${page}`)).toBe(false);
        expect(redirectUriAllowed(`javascript:alert(1)`)).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it('keeps the allowed origin and drops empty query values', () => {
    fc.assert(
      fc.property(httpsUrl, fc.stringMatching(/^[a-z0-9]{1,8}$/), fc.stringMatching(/^[a-z0-9]{0,8}$/), (url, state, code) => {
        const redirected = clientRedirectUrl(url, { state, code });
        expect(redirected).not.toBeNull();
        expect(redirected?.origin).toBe(new URL(url).origin);
        expect(redirected?.hash).toBe('');
        expect(redirected?.searchParams.get('state')).toBe(state);
        expect(redirected?.searchParams.get('code')).toBe(code.length === 0 ? null : code);
      }),
      { numRuns: RUNS },
    );
  });

  it('rejects a client id that is not an https URL', () => {
    fc.assert(
      fc.property(httpsUrl, fc.webUrl({ withFragments: true, withQueryParameters: true }), (https, anyUrl) => {
        expect(isCimdClientId(https)).toBe(true);
        expect(isCimdClientId(anyUrl.replace(/^https:/, 'http:'))).toBe(false);
        expect(isCimdClientId('not a url')).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it('caps redirect uris and the client name', () => {
    fc.assert(
      fc.property(
        fc.array(httpsUrl, { minLength: DCR_MAX_REDIRECT_URIS + 1, maxLength: DCR_MAX_REDIRECT_URIS + 3 }),
        (uris) => {
          const tooMany = validateDcrMetadata({ redirect_uris: uris });
          expect(tooMany.ok).toBe(false);
          const accepted = validateDcrMetadata({ redirect_uris: uris.slice(0, DCR_MAX_REDIRECT_URIS), client_name: '  Agent  ' });
          expect(accepted).toEqual({ ok: true, redirectUris: uris.slice(0, DCR_MAX_REDIRECT_URIS), clientName: 'Agent' });
        },
      ),
      { numRuns: 20 },
    );
    const longName = 'a'.repeat(DCR_MAX_CLIENT_NAME_LENGTH + 1);
    expect(validateDcrMetadata({ redirect_uris: ['https://app.example/cb'], client_name: longName }).ok).toBe(false);
  });
});

describe('pkce is S256 only', () => {
  it('accepts a verifier only when the challenge is its base64url sha256', () => {
    const verifier = fc.stringMatching(/^[A-Za-z0-9._~-]{43}$/);
    fc.assert(
      fc.property(verifier, (value) => {
        const challenge = sha256Base64Url(value);
        expect(verifyPkceChallenge(value, challenge, 'S256')).toBe(true);
        expect(verifyPkceChallenge(value, `${challenge}x`, 'S256')).toBe(false);
        expect(verifyPkceChallenge(value, challenge, 'plain')).toBe(false);
        expect(verifyPkceChallenge(value.slice(0, 42), challenge, 'S256')).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('oauth register bodies stay inside the byte cap', () => {
  it('returns the text when it fits and rejects it when it does not', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 0, maxLength: 80, unit: 'binary-ascii' }), fc.integer({ min: 0, max: 80 }), async (text, max) => {
        const request = new Request('https://example.com/oauth/register', { method: 'POST', body: text });
        const result = await readBoundedText(request, max);
        if (text.length > max) {
          expect(result.ok).toBe(false);
        } else {
          expect(result).toEqual({ ok: true, text });
        }
      }),
      { numRuns: 20 },
    );
  });
});
