import { ACCOUNT_BREAK_REASONS } from '@/lib/contracts/accounts-blog';
import { BloggerError, HashnodeError, TumblrError } from '@/lib/errors';

export type AccountBreakClass = (typeof ACCOUNT_BREAK_REASONS)[number];

export function storedBreakReason(value: unknown): AccountBreakClass | null {
  if (value === 'TokenDecryptError') return 'token_undecryptable';
  return ACCOUNT_BREAK_REASONS.find((reason) => reason === value) ?? null;
}

export function isEmailNotVerified(metadata: Record<string, unknown>): boolean {
  return metadata.profileSyncFailedReason === 'email_not_verified';
}

const ACCOUNT_SUSPENDED = /account.*\bsuspended\b|\bsuspended\b.*account/i;

const INSUFFICIENT_SCOPES = /insufficient (authentication )?scopes?|insufficient.*permission/i;

const KEY_MISCONFIG = /TOKEN_ENCRYPTION_KEY (is not defined|must decode to exactly 32 bytes)/;

const UNDECRYPTABLE = /authentication tag|unable to authenticate data|Invalid encrypted token format or version|Decrypted payload is not an object|Failed to decrypt stored tokens/i;

function numericField(source: unknown, key: string): number | undefined {
  if (typeof source !== 'object' || source === null || !(key in source)) return undefined;
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'number' ? value : undefined;
}

export function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const response = 'response' in error ? (error as { response?: unknown }).response : undefined;
  return (
    numericField(response, 'status') ??
    numericField(error, 'status') ??
    numericField(error, 'statusCode') ??
    numericField(error, 'code')
  );
}

const NAMED_UNAUTHORIZED_CODES: ReadonlyArray<readonly [string, string]> = [
  ['BlueskyError', 'invalid_credentials'],
  ['ThreespeakError', 'invalid_credentials'],
  ['WordpressError', 'invalid_credential'],
  ['MastodonError', 'unauthorized'],
  ['DevtoError', 'invalid_credentials'],
];
const BLOGGER_CREDENTIAL_CODES = new Set(['unauthorized', 'invalid_grant', 'invalid_token']);
const TUMBLR_CREDENTIAL_CODES = new Set(['unauthorized', 'invalid_grant', 'invalid_token', 'revoked']);

function ghostCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const record = error as Record<string, unknown>;
  if (record.name !== 'GhostError' || typeof record.code !== 'string') return null;
  return record.code;
}

function isDeadGoogleGrant(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  if (record.name === 'AuthError' && record.authType === 'dead_grant') return true;
  const response = typeof record.response === 'object' && record.response !== null
    ? (record.response as Record<string, unknown>)
    : {};
  const data = typeof response.data === 'object' && response.data !== null
    ? (response.data as Record<string, unknown>)
    : {};
  return data.error === 'invalid_grant' || record.error === 'invalid_grant';
}

export function isUnauthorizedError(error: unknown): boolean {
  if (error instanceof HashnodeError) return error.code === 'unauthorized';
  if (error instanceof TumblrError) {
    if (error.code === 'invalid_client') return false;
    return TUMBLR_CREDENTIAL_CODES.has(error.code) || (error.status === 401 && error.code !== 'redirect_blocked');
  }
  const ghost = ghostCode(error);
  if (ghost !== null) return ghost === 'unauthorized' || ghost === 'invalid_key';
  if (isDeadGoogleGrant(error)) return true;
  if (httpStatusOf(error) === 401) return true;
  if (isMetaInvalidToken(error)) return true;
  if (NAMED_UNAUTHORIZED_CODES.some(([name, code]) => isNamedCode(error, name, code))) return true;
  if (error instanceof BloggerError && BLOGGER_CREDENTIAL_CODES.has(error.code)) return true;
  return error instanceof Error && /^unauthorized$/i.test(error.message.trim());
}

export function isMetaInvalidToken(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  return (
    (record.name === 'InstagramApiError' ||
      record.name === 'FacebookError' ||
      record.name === 'ThreadsError') &&
    record.providerCode === 190
  );
}

function isNamedCode(error: unknown, name: string, code: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  return record.name === name && record.code === code;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    return typeof message === 'string' ? message : '';
  }
  return '';
}

const META_APP_REVIEW_PENDING = /submit for app review|list of [\w ]*testers/i;

const META_ACCESS_REJECTION = /unsupported request - method type: get/i;

const META_ERROR_NAMES = new Set(['ThreadsError', 'FacebookError', 'InstagramApiError']);

export function isMetaAppReviewPending(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  if (typeof record.name !== 'string' || !META_ERROR_NAMES.has(record.name)) return false;
  if (META_APP_REVIEW_PENDING.test(errorText(error))) return true;
  return record.providerCode === 100 && META_ACCESS_REJECTION.test(errorText(error));
}

export function metaAppReviewPendingMessage(providerLabel: string): string {
  return `${providerLabel} connect is unavailable right now: our Meta app is still pending review, so retrying will not help yet. Nothing for you to do.`;
}

export function isServerMisconfig(error: unknown): boolean {
  if (error instanceof TumblrError && error.code === 'invalid_client') return true;
  if (error instanceof BloggerError && (error.code === 'invalid_client' || error.code === 'token_error')) return true;
  if (isMetaAppReviewPending(error)) return true;
  return KEY_MISCONFIG.test(errorText(error));
}

const WORDPRESS_USER_FACING_CODES: ReadonlySet<string> = new Set([
  'invalid_url',
  'insecure_url',
  'unsafe_host',
  'port_blocked',
  'cross_origin_redirect',
  'invalid_rest_link',
  'invalid_credential',
  'permission_denied',
  'rest_disabled',
  'content_rejected',
  'media_rejected',
  'redirect_not_followed',
]);

export function isUserFacingWordpressError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  return (
    record.name === 'WordpressError' &&
    typeof record.code === 'string' &&
    WORDPRESS_USER_FACING_CODES.has(record.code)
  );
}

function bloggerAccountBreak(code: BloggerError['code']): AccountBreakClass | null | undefined {
  if (code === 'invalid_client' || code === 'token_error') return null;
  if (code === 'account_suspended') return 'account_suspended';
  if (code === 'insufficient_permissions') return 'insufficient_scopes';
  if (code === 'unauthorized' || code === 'invalid_grant' || code === 'invalid_token') return 'unauthorized';
  return undefined;
}

function ghostAccountBreak(ghost: string | null): AccountBreakClass | undefined {
  if (ghost === 'unauthorized' || ghost === 'invalid_key') return 'unauthorized';
  if (ghost === 'forbidden') return 'insufficient_scopes';
  if (ghost === 'not_found' || ghost === 'invalid_url' || ghost === 'url_not_allowed' || ghost === 'invalid_response') {
    return 'invalid_site_url';
  }
  return undefined;
}

function bloggerBreakOf(error: unknown): AccountBreakClass | null | undefined {
  if (!(error instanceof BloggerError)) return undefined;
  return bloggerAccountBreak(error.code);
}

function isTokenUndecryptable(error: unknown, message: string): boolean {
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
  return name === 'TokenDecryptError' || UNDECRYPTABLE.test(message);
}

export function classifyAccountBreak(error: unknown): AccountBreakClass | null {
  if (error instanceof HashnodeError) {
    return error.code === 'unauthorized' ? 'unauthorized' : null;
  }
  if (isServerMisconfig(error)) return null;
  const message = errorText(error);
  if (KEY_MISCONFIG.test(message)) return null;
  const ghost = ghostAccountBreak(ghostCode(error));
  if (ghost !== undefined) return ghost;
  const blogger = bloggerBreakOf(error);
  if (blogger !== undefined) return blogger;
  if (ACCOUNT_SUSPENDED.test(message)) return 'account_suspended';
  if (INSUFFICIENT_SCOPES.test(message)) return 'insufficient_scopes';
  if (isNamedCode(error, 'BlueskyError', 'email_not_verified')) return 'email_not_verified';
  if (isUnauthorizedError(error)) return 'unauthorized';
  if (isTokenUndecryptable(error, message)) return 'token_undecryptable';
  return null;
}
