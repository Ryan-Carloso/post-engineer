import type { TranslationKey } from '@/lib/i18n';

const WORDPRESS_CONNECT_ERROR_KEYS: Record<string, TranslationKey> = {
  WORDPRESS_INVALID_URL: 'accounts.wordpressInvalidUrlError',
  WORDPRESS_REQUIRES_HTTPS: 'accounts.wordpressRequiresHttpsError',
  WORDPRESS_SITE_UNREACHABLE: 'accounts.wordpressSiteUnreachableError',
  WORDPRESS_REST_DISABLED: 'accounts.wordpressRestDisabledError',
  WORDPRESS_CREDENTIAL_REJECTED: 'accounts.wordpressCredentialRejectedError',
  WORDPRESS_PERMISSION_DENIED: 'accounts.wordpressPermissionDeniedError',
  WORDPRESS_UNSAFE_HOST: 'accounts.wordpressUnsafeHostError',
  WORDPRESS_INVALID_REST_LINK: 'accounts.wordpressInvalidRestLinkError',
  WORDPRESS_CROSS_ORIGIN_REDIRECT: 'accounts.wordpressCrossOriginRedirectError',
  WORDPRESS_PORT_BLOCKED: 'accounts.wordpressPortBlockedError',
};

export function wordpressConnectErrorKey(code: unknown): TranslationKey {
  if (typeof code !== 'string') return 'accounts.wordpressConnectError';
  return WORDPRESS_CONNECT_ERROR_KEYS[code] ?? 'accounts.wordpressConnectError';
}
