export class TimeoutError extends Error {
  constructor(message: string, public timeoutMs: number) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export class ValidationError extends Error {
  constructor(message: string, public field?: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class AuthError extends Error {
  constructor(message: string, public authType?: string) {
    super(message);
    this.name = 'AuthError';
  }
}

export class AccountNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountNotFoundError';
  }
}

export class UploadError extends Error {
  constructor(
    message: string,
    public uploadStage: 'validation' | 'upload' | 'processing' | 'finalization'
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

export class YouTubeApiError extends Error {
  constructor(
    message: string,
    public statusCode: number,
    public youtubeError?: Error
  ) {
    super(message);
    this.name = 'YouTubeApiError';
  }
}

export class InstagramApiError extends Error {
  readonly remoteTerminal?: boolean;

  constructor(
    message: string,
    public statusCode: number,
    public instagramError?: Error,
    public providerCode?: number,
    public providerSubcode?: number,
    options?: { remoteTerminal?: boolean }
  ) {
    super(message);
    this.name = 'InstagramApiError';
    if (options?.remoteTerminal === true) this.remoteTerminal = true;
  }
}

export class LinkedInError extends Error {
  constructor(
    message: string,
    public statusCode: number,
    public linkedinError?: Error
  ) {
    super(message);
    this.name = 'LinkedInError';
  }
}

export class ThreadsError extends Error {
  readonly remoteTerminal?: boolean;

  constructor(
    message: string,
    public statusCode: number,
    public providerCode?: number,
    public providerSubcode?: number,
    options?: { remoteTerminal?: boolean }
  ) {
    super(message);
    this.name = 'ThreadsError';
    if (options?.remoteTerminal === true) this.remoteTerminal = true;
  }
}

export class FacebookError extends Error {
  constructor(
    message: string,
    public statusCode: number,
    public providerCode?: number,
    public providerSubcode?: number
  ) {
    super(message);
    this.name = 'FacebookError';
  }
}

export class PinterestError extends Error {
  readonly remoteTerminal?: boolean;

  constructor(message: string, public statusCode: number, options?: { remoteTerminal?: boolean }) {
    super(message);
    this.name = 'PinterestError';
    if (options?.remoteTerminal === true) this.remoteTerminal = true;
  }
}

export class FanvueError extends Error {
  readonly remoteTerminal?: boolean;

  constructor(message: string, public statusCode: number, options?: { remoteTerminal?: boolean }) {
    super(message);
    this.name = 'FanvueError';
    if (options?.remoteTerminal === true) this.remoteTerminal = true;
  }
}

export class KickError extends Error {
  constructor(message: string, public statusCode: number) {
    super(message);
    this.name = 'KickError';
  }
}

export class TelegramError extends Error {
  readonly code: 'invalid_token' | 'not_member' | 'no_permission' | 'chat_not_found' | 'publish_failed' | 'unknown';

  constructor(code: TelegramError['code'], message: string, public statusCode: number) {
    super(message);
    this.name = 'TelegramError';
    this.code = code;
  }
}

export type HashnodeErrorCode =
  'unauthorized' | 'plan_required' | 'publication_permission' | 'publication_not_found' | 'rate_limited' |
  'content_rejected' | 'publish_unknown' | 'transient' | 'api_error' | 'redirect_blocked';

export class HashnodeError extends Error {
  readonly code: HashnodeErrorCode;
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly detail?: string;

  constructor(
    code: HashnodeErrorCode,
    message: string,
    status = 502,
    options: { retryAfterSeconds?: number; detail?: string } = {},
  ) {
    super(message);
    this.name = 'HashnodeError';
    this.code = code;
    this.status = status;
    if (options.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
    if (options.detail !== undefined && options.detail !== '') this.detail = options.detail;
  }
}

export class RumbleError extends Error {
  readonly code: 'invalid_token' | 'upload_failed' | 'unknown';

  constructor(code: RumbleError['code'], message: string, public statusCode: number) {
    super(message);
    this.name = 'RumbleError';
    this.code = code;
  }
}

export type TumblrErrorCode =
  | 'unauthorized'
  | 'invalid_grant'
  | 'invalid_token'
  | 'revoked'
  | 'invalid_client'
  | 'rate_limited'
  | 'content_rejected'
  | 'publish_unknown'
  | 'transient'
  | 'api_error'
  | 'redirect_blocked'
  | 'token_error';
export type GhostErrorCode =
  | 'invalid_url'
  | 'invalid_key'
  | 'url_not_allowed'
  | 'forbidden'
  | 'not_found'
  | 'invalid_response'
  | 'too_large'
  | 'timeout'
  | 'publish_unknown'
  | 'unauthorized'
  | 'rate_limited'
  | 'transient'
  | 'content_rejected';

export class GhostError extends Error {
  readonly code: GhostErrorCode;
  constructor(
    code: GhostErrorCode,
    message: string,
    public statusCode = 0,
    public retryAfterSeconds?: number,
    public requestSent = false,
  ) {
    super(message);
    this.name = 'GhostError';
    this.code = code;
  }
}

export type BloggerErrorCode =
  | 'unauthorized'
  | 'invalid_grant'
  | 'invalid_token'
  | 'invalid_client'
  | 'insufficient_permissions'
  | 'account_suspended'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'content_rejected'
  | 'publish_unknown'
  | 'not_found'
  | 'no_blogs'
  | 'transient'
  | 'api_error'
  | 'redirect_blocked'
  | 'token_error';

export class TumblrError extends Error {
  readonly code: TumblrErrorCode;
  readonly status: number;
  readonly statusCode: number;
  readonly retryAfterSeconds?: number;
  readonly detail?: string;

  constructor(
    code: TumblrErrorCode,
    message: string,
    statusCode: number,
    options?: { retryAfterSeconds?: number; detail?: string },
  ) {
    super(message);
    this.name = 'TumblrError';
    this.code = code;
    this.status = statusCode;
    this.statusCode = statusCode;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.detail = options?.detail;
  }
}

export class BloggerError extends Error {
  readonly code: BloggerErrorCode;
  readonly status: number;
  readonly statusCode: number;
  readonly retryAfterSeconds?: number;
  readonly detail?: string;

  constructor(
    code: BloggerErrorCode,
    message: string,
    statusCode: number,
    options?: { retryAfterSeconds?: number; detail?: string },
  ) {
    super(message);
    this.name = 'BloggerError';
    this.code = code;
    this.status = statusCode;
    this.statusCode = statusCode;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.detail = options?.detail;
  }
}

export type DevtoErrorCode =
  | 'invalid_credentials'
  | 'content_rejected'
  | 'rate_limited'
  | 'transient'
  | 'publish_unknown'
  | 'invalid_response';

export class DevtoError extends Error {
  readonly code: DevtoErrorCode;

  constructor(
    code: DevtoErrorCode,
    message: string,
    public statusCode: number,
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'DevtoError';
    this.code = code;
  }
}

export class NetworkError extends Error {
  constructor(message: string, public networkDetails?: Record<string, unknown>) {
    super(message);
    this.name = 'NetworkError';
  }
}

interface DebuggableError extends Error {
  cause?: unknown;
  logId?: string;
}

export class DebuggableBaseError extends Error implements DebuggableError {
  cause?: unknown;
  logId?: string;

  constructor(message: string, options?: { cause?: unknown; logId?: string }) {
    super(message);
    this.name = 'DebuggableBaseError';
    this.cause = options?.cause;
    this.logId = options?.logId;
  }
}

export class DebuggableAuthError extends AuthError implements DebuggableError {
  cause?: unknown;
  logId?: string;

  constructor(message: string, authType?: string, options?: { cause?: unknown; logId?: string }) {
    super(message, authType);
    this.name = 'DebuggableAuthError';
    this.cause = options?.cause;
    this.logId = options?.logId;
  }
}

export class DebuggableNetworkError extends NetworkError implements DebuggableError {
  cause?: unknown;
  logId?: string;

  constructor(message: string, networkDetails?: Record<string, unknown>, options?: { cause?: unknown; logId?: string }) {
    super(message, networkDetails);
    this.name = 'DebuggableNetworkError';
    this.cause = options?.cause;
    this.logId = options?.logId;
  }
}

export function getStatusCode(error: Error): number {
  if (error instanceof ValidationError) return 400;
  if (error instanceof TimeoutError) return 408;
  if (error instanceof AuthError) return 401;
  if (error instanceof YouTubeApiError) return error.statusCode;
  if (error instanceof InstagramApiError) return error.statusCode;
  if (error instanceof NetworkError) return 503;
  if (error instanceof UploadError) return 500;
  return 500;
}

export function getErrorType(error: Error): string {
  return error.name.toUpperCase();
}

export function getErrorSuggestions(error: Error): string[] {
  const suggestions: string[] = [];

  if (error instanceof ValidationError) {
    suggestions.push('Check the submitted data');
    if (error.field) suggestions.push(`Field "${error.field}" is invalid`);
  }

  if (error instanceof TimeoutError) {
    suggestions.push('Try again on a faster connection');
    suggestions.push('The file may be too large for the current timeout');
    suggestions.push('Contact support if the problem persists');
  }

  if (error instanceof AuthError) {
    suggestions.push('Check the OAuth credentials');
    suggestions.push('Start the OAuth flow again');
    suggestions.push('Check the app permissions in the Google Cloud Console');
  }

  if (error instanceof UploadError) {
    switch (error.uploadStage) {
      case 'validation':
        suggestions.push('Check the file format');
        suggestions.push('The file may be corrupted');
        break;
      case 'upload':
        suggestions.push('Try again on a more stable connection');
        suggestions.push('Check that the YouTube API is working');
        break;
      case 'processing':
        suggestions.push('YouTube may be processing another upload');
        suggestions.push('Wait a few minutes and try again');
        break;
      case 'finalization':
        suggestions.push('The upload completed, but finalization failed');
        suggestions.push('Check whether the video was published on YouTube');
        break;
    }
  }

  if (error instanceof YouTubeApiError) {
    suggestions.push('Check the YouTube API credentials');
    suggestions.push('See the error details for more information');
    if (error.statusCode === 401) {
      suggestions.push('Access token expired. Start OAuth again');
    }
    if (error.statusCode === 403) {
      suggestions.push('Insufficient permissions for this operation');
    }
  }

  if (error instanceof InstagramApiError) {
    suggestions.push('Check the Instagram API credentials');
    suggestions.push('See the error details for more information');
    if (error.statusCode === 401) {
      suggestions.push('Access token expired. Start OAuth again');
    }
    if (error.statusCode === 403) {
      suggestions.push('Insufficient permissions for this operation');
    }
  }

  if (error instanceof NetworkError) {
    suggestions.push('Check your internet connection');
    suggestions.push('The YouTube service may be temporarily unavailable');
    suggestions.push('Try again in a few minutes');
  }

  if (suggestions.length === 0) {
    suggestions.push('An unknown error occurred');
    suggestions.push('Try again or contact support');
  }

  return suggestions;
}
export class HttpStatusError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
    this.name = 'HttpStatusError';
  }
}

export function surfaceAppErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && !(error instanceof TypeError) && error.message !== '') {
    return error.message;
  }
  return fallback;
}

export type WordpressErrorCode =
  | 'invalid_url'
  | 'insecure_url'
  | 'unsafe_host'
  | 'cross_origin_redirect'
  | 'invalid_rest_link'
  | 'port_blocked'
  | 'invalid_credential'
  | 'permission_denied'
  | 'rest_disabled'
  | 'content_rejected'
  | 'media_rejected'
  | 'rate_limited'
  | 'server_error'
  | 'network_error'
  | 'timeout'
  | 'invalid_response'
  | 'redirect_not_followed';

export interface WordpressErrorOptions {
  statusCode?: number;
  retryAfterSeconds?: number;
  providerCode?: string;
  detail?: string;
  ambiguous?: boolean;
  cause?: unknown;
}

export class WordpressError extends Error {
  readonly code: WordpressErrorCode;
  readonly statusCode: number;
  readonly retryAfterSeconds?: number;
  readonly providerCode?: string;
  readonly detail?: string;
  readonly ambiguous: boolean;

  constructor(code: WordpressErrorCode, message: string, options: WordpressErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'WordpressError';
    this.code = code;
    this.statusCode = options.statusCode ?? 0;
    if (options.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
    if (options.providerCode !== undefined) this.providerCode = options.providerCode;
    if (options.detail !== undefined) this.detail = options.detail;
    this.ambiguous = options.ambiguous === true;
  }
}
