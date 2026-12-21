import { ERROR_CODES } from '@/lib/error-codes';
import type { TranslationKey } from '@/lib/i18n';

export function errorCodeOf(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'code' in body
    ? (body as { code?: unknown }).code
    : undefined;
}

export function hashnodeErrorKey(code: unknown): TranslationKey {
  switch (code) {
    case ERROR_CODES.HASHNODE_TOKEN_REJECTED:
      return 'accounts.hashnodeErrorToken';
    case ERROR_CODES.HASHNODE_PLAN_REQUIRED:
      return 'accounts.hashnodeErrorPlan';
    case ERROR_CODES.HASHNODE_PUBLICATION_PERMISSION_DENIED:
      return 'accounts.hashnodeErrorPermission';
    case ERROR_CODES.HASHNODE_PUBLICATION_NOT_FOUND:
      return 'accounts.hashnodeErrorNotFound';
    case ERROR_CODES.HASHNODE_PUBLICATION_REQUIRED:
      return 'accounts.hashnodePublicationRequired';
    case ERROR_CODES.HASHNODE_NO_PUBLICATIONS:
      return 'accounts.hashnodeNoPublications';
    case ERROR_CODES.HASHNODE_RATE_LIMITED:
      return 'accounts.hashnodeErrorRateLimit';
    default:
      return 'accounts.hashnodeErrorFailed';
  }
}

export function isHashnodeTokenRejection(code: unknown): boolean {
  return code === ERROR_CODES.HASHNODE_TOKEN_REJECTED;
}
