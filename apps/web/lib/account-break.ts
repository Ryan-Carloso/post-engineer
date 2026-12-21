import { BloggerError, TumblrError } from '@/lib/errors';

export type AccountBreakClass =
  | 'token_undecryptable'
  | 'unauthorized'
  | 'email_not_verified'
  | 'account_suspended'
  | 'insufficient_scopes'
  | 'invalid_site_url';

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
  ['RumbleError', 'invalid_token'],
  ['WordpressError', 'invalid_credential'],
  ['DevtoError', 'invalid_credentials'],
  ['MastodonError', 'unauthorized'],
];
const BLOGGER_CREDENTIAL_CODES = new Set(['unauthorized', 'invalid_grant', 'invalid_token']);
const TUMBLR_CREDENTIAL_CODES = new Set(['unauthorized', 'invalid_grant', 'invalid_token', 'revoked']);

function ghostCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const record = error as Record<string, unknown>;
  if (record.name !== 'GhostError' || typeof record.code !== 'string') return null;
  return record.code;
}

export function isUnauthorizedError(error: unknown): boolean {
  if (error instanceof TumblrError) {
    if (error.code === 'invalid_client') return false;
    return TUMBLR_CREDENTIAL_CODES.has(error.code) || (error.status === 401 && error.code !== 'redirect_blocked');
  }
  const ghost = ghostCode(error);
  if (ghost !== null) return ghost === 'unauthorized' || ghost === 'invalid_key';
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

export function isServerMisconfig(error: unknown): boolean {
  if (error instanceof TumblrError && error.code === 'invalid_client') return true;
  if (error instanceof BloggerError && (error.code === 'invalid_client' || error.code === 'token_error')) return true;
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

export function classifyAccountBreak(error: unknown): AccountBreakClass | null {
  const message = errorText(error);
  if (isServerMisconfig(error)) return null;
  if (KEY_MISCONFIG.test(message)) return null;
  const ghost = ghostCode(error);
  if (ghost === 'unauthorized' || ghost === 'invalid_key') return 'unauthorized';
  if (ghost === 'forbidden') return 'insufficient_scopes';
  if (ghost === 'not_found' || ghost === 'invalid_url' || ghost === 'url_not_allowed' || ghost === 'invalid_response') {
    return 'invalid_site_url';
  }
  if (error instanceof BloggerError) {
    const mapped = bloggerAccountBreak(error.code);
    if (mapped !== undefined) return mapped;
  }
  if (ACCOUNT_SUSPENDED.test(message)) return 'account_suspended';
  if (INSUFFICIENT_SCOPES.test(message)) return 'insufficient_scopes';
  if (isNamedCode(error, 'BlueskyError', 'email_not_verified')) return 'email_not_verified';
  if (isUnauthorizedError(error)) return 'unauthorized';
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
  if (name === 'TokenDecryptError' || UNDECRYPTABLE.test(message)) return 'token_undecryptable';
  return null;
}
