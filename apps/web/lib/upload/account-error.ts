import { BlueskyError } from '@/lib/bluesky';
import { ThreespeakError } from '@/lib/threespeak';
import { AccountNotFoundError, AuthError, BloggerError, RumbleError, ValidationError } from '@/lib/errors';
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

function errorExtras(error: unknown): { detail?: string; retryAfterSeconds?: number } {
  if (!(error instanceof BloggerError)) return {};
  return {
    ...(error.detail === undefined || error.detail === '' ? {} : { detail: error.detail }),
    ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }),
  };
}

export interface ClassifiedUploadAccountError {
  error: string;
  errorCode: UploadAccountErrorCode;
  detail?: string;
  retryAfterSeconds?: number;
}

export function classifyUploadAccountError(
  error: unknown,
  code?: UploadAccountErrorCode,
): ClassifiedUploadAccountError {
  const message = messageOf(error);
  const extras = errorExtras(error);
  if (code !== undefined && code !== 'publish_rejected') return { error: message, errorCode: code, ...extras };
  const classified = codeForError(error, message);
  if (code === 'publish_rejected' && !SPECIFIC_UPGRADE.has(classified)) {
    return { error: message, errorCode: 'publish_rejected', ...extras };
  }
  return { error: message, errorCode: classified, ...extras };
}

export function accountFailure(
  accountId: string,
  error: unknown,
  code?: UploadAccountErrorCode,
): { accountId: string; success: false; error: string; errorCode: UploadAccountErrorCode; detail?: string; retryAfterSeconds?: number } {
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

function providerTypedErrorCode(error: unknown): UploadAccountErrorCode | null {
  if (error instanceof ValidationError) return 'content_rejected';
  if (error instanceof BloggerError) return bloggerTypedErrorCode(error);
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
