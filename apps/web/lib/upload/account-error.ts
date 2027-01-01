import { BlueskyError } from '@/lib/bluesky';
import { ThreespeakError } from '@/lib/threespeak';
import { AccountNotFoundError, AuthError, BloggerError, DevtoError, GhostError, HashnodeError, PinterestError, TumblrError, ValidationError, WordpressError } from '@/lib/errors';
import { MastodonError } from '@/lib/mastodon';
import { httpStatusOf, isMetaInvalidToken } from './account-unauthorized';
import type { UploadAccountErrorCode } from './account-error-codes';
import { classifyProviderError } from './provider-error-class';

export const TRANSIENT_HTTP_STATUSES: ReadonlySet<number> = new Set([408, 500, 502, 503, 504]);

const SPECIFIC_UPGRADE: ReadonlySet<UploadAccountErrorCode> = new Set([
  'upload_limit',
  'rc_quota',
  'content_rejected',
  'token_expired',
  'token_missing',
  'disconnected',
  'email_not_verified',
  'invalid_site_url',
]);

const DEVTO_ERROR_CODES: Record<DevtoError['code'], UploadAccountErrorCode> = {
  invalid_credentials: 'token_expired',
  content_rejected: 'content_rejected',
  rate_limited: 'upload_limit',
  publish_unknown: 'publish_unknown',
  transient: 'transient',
  invalid_response: 'transient',
};

function messageOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Unknown error';
}

function providerCodeOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('providerCode' in error)) return undefined;
  const value = (error as { providerCode?: unknown }).providerCode;
  return typeof value === 'number' ? value : undefined;
}

function isRemoteTimeout(error: unknown): error is { detail?: unknown; retryAfterSeconds?: unknown } {
  return error instanceof Error && error.name === 'RemoteTimeoutError';
}

function detailOf(error: unknown): string | undefined {
  if (
    !(error instanceof WordpressError)
    && !(error instanceof BloggerError)
    && !(error instanceof HashnodeError)
    && !(error instanceof ThreespeakError)
    && !(error instanceof BlueskyError)
    && !isRemoteTimeout(error)
  ) return undefined;
  return typeof error.detail === 'string' && error.detail.trim() !== '' ? error.detail : undefined;
}

function retryAfterOf(error: unknown): number | undefined {
  if (!(error instanceof GhostError) && !(error instanceof WordpressError) && !(error instanceof BloggerError) && !(error instanceof DevtoError) && !(error instanceof HashnodeError) && !(error instanceof BlueskyError) && !isRemoteTimeout(error)) return undefined;
  const seconds = error.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

function remoteTerminalOf(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'remoteTerminal' in error && error.remoteTerminal === true;
}

export interface ClassifiedUploadAccountError {
  error: string;
  errorCode: UploadAccountErrorCode;
  detail?: string;
  retryAfterSeconds?: number;
  remoteTerminal?: boolean;
}

function localRejectionDetail(error: unknown, message: string, errorCode: UploadAccountErrorCode): string | undefined {
  if (errorCode !== 'content_rejected') return undefined;
  if (typeof error !== 'string' && !(error instanceof ValidationError)) return undefined;
  return message.trim() === '' ? undefined : message;
}

function finalErrorCode(
  error: unknown,
  message: string,
  code: UploadAccountErrorCode | undefined,
): UploadAccountErrorCode {
  if (code !== undefined && code !== 'publish_rejected') return code;
  const classified = codeForError(error, message);
  if (code === 'publish_rejected' && !SPECIFIC_UPGRADE.has(classified)) return 'publish_rejected';
  return classified;
}

export function classifyUploadAccountError(
  error: unknown,
  code?: UploadAccountErrorCode,
): ClassifiedUploadAccountError {
  const message = messageOf(error);
  const errorCode = finalErrorCode(error, message, code);
  const detail = detailOf(error) ?? localRejectionDetail(error, message, errorCode);
  const retryAfterSeconds = retryAfterOf(error);
  return {
    error: message,
    errorCode,
    ...(detail === undefined ? {} : { detail }),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    ...(remoteTerminalOf(error) ? { remoteTerminal: true } : {}),
  };
}

export function accountFailure(
  accountId: string,
  error: unknown,
  code?: UploadAccountErrorCode,
): {
  accountId: string;
  success: false;
  error: string;
  errorCode: UploadAccountErrorCode;
  detail?: string;
  retryAfterSeconds?: number;
  remoteTerminal?: boolean;
} {
  return { accountId, success: false, ...classifyUploadAccountError(error, code) };
}

interface ProviderErrorFields {
  detail?: string;
  retryAfterSeconds?: number;
}

export function providerAccountFailure(
  accountId: string,
  error: unknown,
  providerError: abstract new (...args: never[]) => ProviderErrorFields,
): {
  accountId: string;
  success: false;
  error: string;
  errorCode: UploadAccountErrorCode;
  detail?: string;
  retryAfterSeconds?: number;
  remoteTerminal?: boolean;
} {
  const classified = classifyUploadAccountError(error);
  const detail =
    error instanceof providerError && typeof error.detail === 'string' && error.detail !== ''
      ? error.detail
      : classified.detail;
  const retryAfterSeconds =
    error instanceof providerError && typeof error.retryAfterSeconds === 'number'
      ? error.retryAfterSeconds
      : undefined;
  return {
    accountId,
    success: false,
    error: classified.error,
    errorCode: classified.errorCode,
    ...(detail === undefined ? {} : { detail }),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    ...(classified.remoteTerminal === true ? { remoteTerminal: true } : {}),
  };
}

function wordpressErrorCode(error: WordpressError): UploadAccountErrorCode {
  if (error.ambiguous) return 'publish_unknown';
  switch (error.code) {
    case 'invalid_credential':
      return 'token_expired';
    case 'permission_denied':
      return 'permission_denied';
    case 'rest_disabled':
    case 'invalid_url':
    case 'insecure_url':
    case 'unsafe_host':
    case 'cross_origin_redirect':
    case 'invalid_rest_link':
    case 'port_blocked':
    case 'invalid_response':
    case 'redirect_not_followed':
      return 'provider_unavailable';
    case 'media_rejected':
    case 'content_rejected':
      return 'content_rejected';
    case 'rate_limited':
      return 'upload_limit';
    default:
      return 'transient';
  }
}

function typedErrorCode(error: unknown): UploadAccountErrorCode | null {
  if (error instanceof AccountNotFoundError) return 'disconnected';
  if (error instanceof WordpressError) return wordpressErrorCode(error);
  if (error instanceof PinterestError) return pinterestErrorCode(error);
  if (error instanceof AuthError) {
    return error.authType === 'account_not_found' ? 'disconnected' : 'token_expired';
  }
  if (error instanceof BlueskyError) {
    if (error.code === 'email_not_verified') return 'email_not_verified';
    if (error.code === 'invalid_credentials') return 'token_expired';
    if (error.code === 'rate_limited') return 'upload_limit';
  }
  return providerTypedErrorCode(error);
}

const TUMBLR_ERROR_CODES: Readonly<Record<string, UploadAccountErrorCode>> = {
  unauthorized: 'token_expired',
  invalid_grant: 'token_expired',
  invalid_token: 'token_expired',
  revoked: 'token_expired',
  invalid_client: 'publish_rejected',
  rate_limited: 'upload_limit',
  content_rejected: 'content_rejected',
  publish_unknown: 'publish_unknown',
  transient: 'transient',
};

function tumblrErrorCode(error: TumblrError): UploadAccountErrorCode | null {
  const code = TUMBLR_ERROR_CODES[error.code];
  return code === undefined ? null : code;
}

function ghostTypedErrorCode(error: GhostError): UploadAccountErrorCode | null {
  switch (error.code) {
    case 'unauthorized':
    case 'invalid_key':
      return 'token_expired';
    case 'forbidden':
      return 'insufficient_scopes';
    case 'not_found':
    case 'invalid_url':
    case 'url_not_allowed':
    case 'invalid_response':
      return 'invalid_site_url';
    case 'content_rejected':
    case 'too_large':
      return 'content_rejected';
    case 'rate_limited':
      return 'upload_limit';
    case 'transient':
    case 'timeout':
      return 'transient';
    case 'publish_unknown':
      return 'publish_unknown';
    default:
      return null;
  }
}

function bloggerTypedErrorCode(error: BloggerError): UploadAccountErrorCode {
  if (error.code === 'unauthorized' || error.code === 'invalid_grant' || error.code === 'invalid_token' || error.code === 'invalid_client' || error.code === 'token_error') {
    return 'token_expired';
  }
  if (error.code === 'insufficient_permissions') return 'insufficient_scopes';
  if (error.code === 'account_suspended') return 'account_suspended';
  if (error.code === 'rate_limited' || error.code === 'quota_exceeded') return 'upload_limit';
  if (error.code === 'content_rejected') return 'content_rejected';
  if (error.code === 'publish_unknown') return 'publish_unknown';
  if (error.code === 'not_found' || error.code === 'no_blogs') return 'disconnected';
  if (error.code === 'transient') return 'transient';
  return 'publish_rejected';
}

const HASHNODE_ERROR_CODES: Readonly<Record<string, UploadAccountErrorCode>> = {
  unauthorized: 'token_expired',
  plan_required: 'provider_plan_required',
  publication_permission: 'publication_permission_denied',
  publication_not_found: 'publication_not_found',
  rate_limited: 'upload_limit',
  content_rejected: 'content_rejected',
  publish_unknown: 'publish_unknown',
  transient: 'transient',
  api_error: 'publish_rejected',
  redirect_blocked: 'publish_rejected',
};

function hashnodeErrorCode(error: HashnodeError): UploadAccountErrorCode | null {
  const code = HASHNODE_ERROR_CODES[error.code];
  return code === undefined ? null : code;
}

function mastodonErrorCode(error: MastodonError): UploadAccountErrorCode {
  switch (error.code) {
    case 'unauthorized':
      return 'token_expired';
    case 'rate_limited':
      return 'upload_limit';
    case 'content_rejected':
    case 'text_too_long':
    case 'media_not_allowed':
      return 'content_rejected';
    case 'publish_unknown':
      return 'publish_unknown';
    case 'transient':
    case 'media_processing_timeout':
      return 'transient';
    case 'invalid_host':
    case 'private_host':
    case 'unresolved_host':
    case 'not_mastodon':
    case 'redirect_blocked':
    case 'registration_disabled':
    case 'oauth_failed':
    case 'endpoint_unavailable':
    case 'invalid_response':
      return 'endpoint_unavailable';
  }
}

const PINTEREST_ACCESS_REFUSED = 29;

function pinterestErrorCode(error: PinterestError): UploadAccountErrorCode | null {
  const onTrial = error.apiCode === PINTEREST_ACCESS_REFUSED && /\btrial access\b/i.test(error.message);
  return onTrial ? 'provider_app_trial' : null;
}

const HIVE_RC_QUOTA_TEXT = /\bhas_mana\b|not enough RC mana/i;

function providerTypedErrorCode(error: unknown): UploadAccountErrorCode | null {
  if (
    error instanceof ThreespeakError
    && (HIVE_RC_QUOTA_TEXT.test(error.message) || (error.detail !== undefined && HIVE_RC_QUOTA_TEXT.test(error.detail)))
  ) return 'rc_quota';
  if (error instanceof ValidationError) return 'content_rejected';
  if (error instanceof TumblrError) return tumblrErrorCode(error);
  if (error instanceof GhostError) return ghostTypedErrorCode(error);
  if (error instanceof BloggerError) return bloggerTypedErrorCode(error);
  if (error instanceof MastodonError) return mastodonErrorCode(error);
  if (error instanceof DevtoError) return DEVTO_ERROR_CODES[error.code];
  if (error instanceof HashnodeError) return hashnodeErrorCode(error);
  if (error instanceof ThreespeakError && error.code === 'rc_quota') return 'rc_quota';
  if (error instanceof ThreespeakError && error.code === 'invalid_credentials') return 'token_expired';
  if (isMetaInvalidToken(error)) return 'token_expired';
  return null;
}

function codeForError(error: unknown, message: string): UploadAccountErrorCode {
  const typed = typedErrorCode(error);
  if (typed !== null) return typed;
  return classifyProviderError({
    message,
    status: httpStatusOf(error),
    providerCode: providerCodeOf(error),
  }).code;
}
