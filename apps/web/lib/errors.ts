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
  readonly ambiguousTransport?: boolean;
  constructor(
    message: string, public statusCode: number, public instagramError?: Error,
    public providerCode?: number, public providerSubcode?: number,
    options?: { remoteTerminal?: boolean; ambiguousTransport?: boolean },
  ) {
    super(message);
    this.name = 'InstagramApiError';
    if (options?.remoteTerminal === true) this.remoteTerminal = true;
    if (options?.ambiguousTransport === true) this.ambiguousTransport = true;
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
    message: string, public statusCode: number, public providerCode?: number,
    public providerSubcode?: number, options?: { remoteTerminal?: boolean },
  ) {
    super(message);
    this.name = 'ThreadsError';
    if (options?.remoteTerminal === true) this.remoteTerminal = true;
  }
}

export class FacebookError extends Error {
  readonly aiLabelUnsupported?: boolean;
  constructor(
    message: string,
    public statusCode: number,
    public providerCode?: number,
    public providerSubcode?: number,
    options?: { aiLabelUnsupported?: boolean }
  ) {
    super(message);
    this.name = 'FacebookError';
    if (options?.aiLabelUnsupported === true) this.aiLabelUnsupported = true;
  }
}

export class PinterestError extends Error {
  readonly remoteTerminal?: boolean;
  readonly apiCode?: number;
  readonly detail?: string;
  constructor(
    message: string,
    public statusCode: number,
    options: { remoteTerminal?: boolean; apiCode?: number; detail?: string } = {},
  ) {
    super(message);
    this.name = 'PinterestError';
    if (options.remoteTerminal === true) this.remoteTerminal = true;
    if (options.apiCode !== undefined) this.apiCode = options.apiCode;
    if (options.detail !== undefined) this.detail = options.detail;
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
    public detail?: string,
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
