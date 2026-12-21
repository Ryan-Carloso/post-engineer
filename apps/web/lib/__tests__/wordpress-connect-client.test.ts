import { describe, expect, it } from 'vitest';

import { wordpressConnectErrorKey } from '@/lib/wordpress-connect-client';

describe('wordpressConnectErrorKey', () => {
  it.each([
    ['WORDPRESS_INVALID_URL', 'accounts.wordpressInvalidUrlError'],
    ['WORDPRESS_REQUIRES_HTTPS', 'accounts.wordpressRequiresHttpsError'],
    ['WORDPRESS_SITE_UNREACHABLE', 'accounts.wordpressSiteUnreachableError'],
    ['WORDPRESS_REST_DISABLED', 'accounts.wordpressRestDisabledError'],
    ['WORDPRESS_CREDENTIAL_REJECTED', 'accounts.wordpressCredentialRejectedError'],
    ['WORDPRESS_PERMISSION_DENIED', 'accounts.wordpressPermissionDeniedError'],
    ['WORDPRESS_UNSAFE_HOST', 'accounts.wordpressUnsafeHostError'],
    ['WORDPRESS_INVALID_REST_LINK', 'accounts.wordpressInvalidRestLinkError'],
    ['WORDPRESS_CROSS_ORIGIN_REDIRECT', 'accounts.wordpressCrossOriginRedirectError'],
    ['WORDPRESS_PORT_BLOCKED', 'accounts.wordpressPortBlockedError'],
  ])('maps %s to its localized copy', (code, key) => {
    expect(wordpressConnectErrorKey(code)).toBe(key);
  });

  it('falls back to the generic WordPress connect error for unknown or missing codes', () => {
    expect(wordpressConnectErrorKey('WORDPRESS_CONNECT_FAILED')).toBe('accounts.wordpressConnectError');
    expect(wordpressConnectErrorKey('SOMETHING_ELSE')).toBe('accounts.wordpressConnectError');
    expect(wordpressConnectErrorKey(undefined)).toBe('accounts.wordpressConnectError');
    expect(wordpressConnectErrorKey(42)).toBe('accounts.wordpressConnectError');
  });
});
