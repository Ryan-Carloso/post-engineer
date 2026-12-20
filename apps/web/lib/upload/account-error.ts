import { BlueskyError } from '@/lib/bluesky';
import { ThreespeakError } from '@/lib/threespeak';
import { AccountNotFoundError, AuthError, GhostError, RumbleError, ValidationError } from '@/lib/errors';
import { httpStatusOf, isMetaInvalidToken } from './account-unauthorized';
import type { UploadAccountErrorCode } from './account-error-codes';
import { classifyProviderError } from './provider-error-class';

export const TRANSIENT_HTTP_STATUSES: ReadonlySet<number> = new Set([408, 500, 502, 503, 504]);

const SPECIFIC_UPGRADE: ReadonlySet<UploadAccountErrorCode> = new Set([
  'upload_limit',
  'content_rejected',
  'token_expired',
  'token_missing',
  'disconnected',
  'email_not_verified',
  'invalid_site_url',
]);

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

export interface ClassifiedUploadAccountError {
  error: string;
  errorCode: UploadAccountErrorCode;
  retryAfterSeconds?: number;
}

function retryAfterOf(error: unknown): number | undefined {
  if (!(error instanceof GhostError)) return undefined;
  const value = error.retryAfterSeconds;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return value;
}

export function classifyUploadAccountError(
  error: unknown,
  code?: UploadAccountErrorCode,
): ClassifiedUploadAccountError {
  const message = messageOf(error);
  const retryAfterSeconds = retryAfterOf(error);
  const withRetryAfter = (result: { error: string; errorCode: UploadAccountErrorCode }): ClassifiedUploadAccountError =>
    retryAfterSeconds === undefined ? result : { ...result, retryAfterSeconds };
  if (code !== undefined && code !== 'publish_rejected') {
    return withRetryAfter({ error: message, errorCode: code });
  }
  const classified = codeForError(error, message);
  if (code === 'publish_rejected' && !SPECIFIC_UPGRADE.has(classified)) {
    return withRetryAfter({ error: message, errorCode: 'publish_rejected' });
  }
  return withRetryAfter({ error: message, errorCode: classified });
}

export function accountFailure(
  accountId: string,
  error: unknown,
  code?: UploadAccountErrorCode,
): { accountId: string; success: false; error: string; errorCode: UploadAccountErrorCode; retryAfterSeconds?: number } {
  return { accountId, success: false, ...classifyUploadAccountError(error, code) };
}

function typedErrorCode(error: unknown): UploadAccountErrorCode | null {
  if (error instanceof AccountNotFoundError) return 'disconnected';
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

function providerTypedErrorCode(error: unknown): UploadAccountErrorCode | null {
  if (error instanceof ValidationError) return 'content_rejected';
  if (error instanceof GhostError) return ghostTypedErrorCode(error);
  if (error instanceof ThreespeakError && error.code === 'invalid_credentials') return 'token_expired';
  if (error instanceof RumbleError && error.code === 'invalid_token') return 'token_expired';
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
