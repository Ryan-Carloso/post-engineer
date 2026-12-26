import 'server-only';

import { BloggerError, type BloggerErrorCode } from '@/lib/errors';
import { parseOAuthTokenFields, providerJson, parseRetryAfter, recordOf, redactSecrets, stringOf, timeoutSignal, tokenRequestInit, type OAuthTokenFields } from '@/lib/provider-http-shared';

export const BLOGGER_TOKEN_ORIGIN = 'https://oauth2.googleapis.com';
export const BLOGGER_API_ORIGIN = 'https://www.googleapis.com';

export type BloggerToken = OAuthTokenFields;

export function requireBloggerEnv(name: 'BLOGGER_CLIENT_ID' | 'BLOGGER_CLIENT_SECRET'): string {
  const value = process.env[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`BLOGGER_ENV_MISSING: ${name}`);
  }
  return value;
}

export function fixedBloggerUrl(origin: string, path: string): string {
  if (origin !== BLOGGER_API_ORIGIN && origin !== BLOGGER_TOKEN_ORIGIN) {
    throw new BloggerError('redirect_blocked', 'Refusing to send Blogger credentials to an unknown Google host.', 502);
  }
  const url = new URL(path, origin);
  if (url.origin !== origin || url.protocol !== 'https:') {
    throw new BloggerError(
      'redirect_blocked',
      'Refusing to send Blogger credentials to a non-Google origin.',
      502,
    );
  }
  return url.toString();
}



function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof DOMException && error.name === 'TimeoutError';
}

async function safeBloggerFetch(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  secrets: readonly string[],
  allowedOrigin: string,
  options: { postCreation?: boolean } = {},
): Promise<Response> {
  const target = new URL(url);
  if (target.origin !== allowedOrigin || target.protocol !== 'https:') {
    throw new BloggerError(
      'redirect_blocked',
      'Refusing to send Blogger credentials to another origin.',
      502,
    );
  }
  let response: Response;
  try {
    response = await fetchImpl(target.toString(), {
      ...init,
      redirect: 'manual',
      signal: timeoutSignal(init.signal ?? undefined),
    });
  } catch (error) {
    const timedOut = isTimeoutError(error);
    if (options.postCreation === true) {
      throw new BloggerError(
        'publish_unknown',
        'Blogger did not confirm the post creation. It may already be published; check the blog before retrying.',
        0,
        { detail: redactSecrets(timedOut ? 'request timed out' : 'network error', secrets) },
      );
    }
    const reason = timedOut ? 'request timed out' : 'network error';
    throw new BloggerError(
      'transient',
      `Blogger ${reason}. Try again shortly.`,
      0,
      { detail: redactSecrets(reason, secrets) },
    );
  }
  if (response.status >= 300 && response.status < 400) {
    throw new BloggerError(
      'redirect_blocked',
      'Google answered with a redirect. Credentials were not forwarded; reconnect or try again.',
      502,
    );
  }
  return response;
}









function nestedErrorOf(body: Record<string, unknown> | null): Record<string, unknown> | null {
  if (body === null) return null;
  const error = recordOf(body.error);
  if (error !== null) return error;
  const tokenError = stringOf(body.error);
  if (tokenError === null) return null;
  return {
    error: tokenError,
    message: stringOf(body.error_description) ?? tokenError,
  };
}

function remoteMessageOf(body: Record<string, unknown> | null): string | null {
  if (body === null) return null;
  const nested = nestedErrorOf(body);
  if (nested === null) return stringOf(body.message) ?? stringOf(body.error_description);
  const message = stringOf(nested.message);
  if (message !== null) return message;
  return stringOf(nested.error) ?? stringOf(body.error_description);
}

function entryReasonsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const reasons: string[] = [];
  for (const entry of value) {
    const record = recordOf(entry);
    const reason = record === null ? null : stringOf(record.reason);
    if (reason !== null) reasons.push(reason);
  }
  return reasons;
}

function reasonsOf(body: Record<string, unknown> | null): string[] {
  if (body === null) return [];
  const nested = nestedErrorOf(body);
  if (nested === null) return [];
  const reasons = [...entryReasonsOf(nested.errors), ...entryReasonsOf(nested.details)];
  const status = nested.status === undefined ? null : stringOf(nested.status);
  if (status !== null) reasons.push(status);
  const errorCode = nested.error === undefined ? null : stringOf(nested.error);
  if (errorCode !== null) reasons.push(errorCode);
  return reasons;
}

const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED']);
const QUOTA_REASONS = new Set(['dailyLimitExceeded', 'quotaExceeded', 'QUOTA_EXCEEDED']);
const SUSPENDED_REASONS = new Set(['accountSuspended', 'suspended', 'ACCOUNT_SUSPENDED']);
const NOT_FOUND_REASONS = new Set(['notFound', 'NOT_FOUND']);
const CONTENT_REASONS = new Set(['invalid', 'INVALID_ARGUMENT', 'badRequest']);

function hasReason(reasons: readonly string[], set: ReadonlySet<string>): boolean {
  return reasons.some((reason) => set.has(reason));
}

const CREDENTIAL_CODES: readonly BloggerErrorCode[] = ['invalid_grant', 'invalid_token', 'invalid_client'];

function tokenRejectionCode(value: string | null): BloggerErrorCode | null {
  if (value === null) return null;
  const match = CREDENTIAL_CODES.find((code) => code === value);
  return match === undefined ? null : match;
}

function throwTokenStageError(
  response: Response,
  body: Record<string, unknown> | null,
  status: number,
  detail: string | undefined,
): never {
  const nested = nestedErrorOf(body);
  const remoteError = nested === null ? null : stringOf(nested.error);
  if (remoteError === 'invalid_client') {
    throw new BloggerError(
      'invalid_client',
      'Google rejected the Blogger app client credentials. Check the Blogger OAuth configuration.',
      502,
      { detail },
    );
  }
  if (remoteError === 'invalid_scope') {
    throw new BloggerError(
      'token_error',
      'Google rejected the requested Blogger scope. Check the Blogger OAuth configuration.',
      status === 401 || status === 403 ? 502 : status,
      { detail },
    );
  }
  const remoteCode = tokenRejectionCode(remoteError);
  if (status === 429) {
    throw new BloggerError('rate_limited', 'Google OAuth rate limit reached. Try again shortly.', status, {
      retryAfterSeconds: parseRetryAfter(response),
      detail,
    });
  }
  if (status === 408 || status >= 500) {
    throw new BloggerError('transient', 'Google OAuth service is temporarily unavailable. Try again shortly.', status, { detail });
  }
  if (remoteCode === 'invalid_client') {
    throw new BloggerError(
      'invalid_client',
      'Google rejected the Blogger app client credentials. Check the Blogger OAuth configuration.',
      502,
      { detail },
    );
  }
  if (remoteCode !== null) {
    throw new BloggerError(
      remoteCode,
      'Google rejected the Blogger authorization. Reconnect the blog.',
      remoteCode === 'invalid_grant' ? 400 : status,
      { detail },
    );
  }
  if (status === 401 || status === 403) {
    throw new BloggerError('unauthorized', 'Google rejected the Blogger credentials. Reconnect the blog.', status, { detail });
  }
  throw new BloggerError('token_error', 'Google could not exchange the Blogger token.', status, { detail });
}

function classificationForForbidden(reasons: readonly string[]): { code: BloggerErrorCode; message: string } {
  if (hasReason(reasons, SUSPENDED_REASONS)) {
    return {
      code: 'account_suspended',
      message: 'The Blogger account is suspended. Check the account status with Google before retrying.',
    };
  }
  if (hasReason(reasons, RATE_LIMIT_REASONS)) {
    return {
      code: 'rate_limited',
      message: 'Blogger rate limit reached. Try again later.',
    };
  }
  if (hasReason(reasons, QUOTA_REASONS)) {
    return {
      code: 'quota_exceeded',
      message: 'Blogger daily quota reached. Try again after the quota resets.',
    };
  }
  return {
    code: 'insufficient_permissions',
    message: 'Blogger denied this request. Reconnect the blog and accept the Blogger permission.',
  };
}

function throwApiStageError(
  response: Response,
  options: { postCreation?: boolean },
  status: number,
  reasons: readonly string[],
  detail: string | undefined,
): never {
  const retryAfterSeconds = parseRetryAfter(response);
  if (status === 401) {
    throw new BloggerError('unauthorized', 'Blogger rejected the connected blog credentials. Reconnect the blog.', status, { detail });
  }
  if (status === 403) {
    const classified = classificationForForbidden(reasons);
    throw new BloggerError(classified.code, classified.message, status, { detail, retryAfterSeconds });
  }
  if (status === 429) {
    throw new BloggerError('rate_limited', 'Blogger rate limit reached. Try again later.', status, {
      retryAfterSeconds,
      detail,
    });
  }
  if (status === 404 || hasReason(reasons, NOT_FOUND_REASONS)) {
    throw new BloggerError(
      'not_found',
      'Blogger blog or API endpoint was not found. Check the blog URL or reconnect the blog.',
      status,
      { detail },
    );
  }
  if (status === 400 || status === 422 || hasReason(reasons, CONTENT_REASONS)) {
    throw new BloggerError('content_rejected', 'Blogger rejected the post content.', status, { detail });
  }
  if (options.postCreation === true && (status === 0 || status === 408 || status >= 500)) {
    throw new BloggerError(
      'publish_unknown',
      'Blogger did not confirm the post creation. It may already be published; check the blog before retrying.',
      status,
      { detail },
    );
  }
  if (status === 408 || status >= 500) {
    throw new BloggerError('transient', 'Blogger is temporarily unavailable. Try again shortly.', status, { detail });
  }
  throw new BloggerError('api_error', 'Blogger rejected the API request.', status, { detail });
}

interface BloggerRequestOptions {
  stage: 'publish' | 'token' | 'connect' | 'profile';
  allowedOrigin: string;
  postCreation?: boolean;
}

function htmlPageError(options: BloggerRequestOptions, status: number): BloggerError {
  if (options.postCreation === true) {
    return new BloggerError(
      'publish_unknown',
      'Blogger returned an HTML page while creating the post. It may already be published; check the blog before retrying.',
      status,
    );
  }
  return new BloggerError(
    'api_error',
    options.stage === 'connect'
      ? 'Google returned a login or security page instead of the API. Reconnect the blog and try again.'
      : 'Google returned an HTML page instead of the API response (login or WAF). Check the blog URL and try again.',
    status,
  );
}

function unreadableResponseError(options: BloggerRequestOptions): BloggerError {
  if (options.postCreation === true) {
    return new BloggerError(
      'publish_unknown',
      'Blogger returned an unreadable response while creating the post. It may already be published; check the blog before retrying.',
      502,
    );
  }
  return new BloggerError('api_error', 'Google returned an invalid API response.', 502);
}

export async function bloggerJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  secrets: readonly string[],
  options: BloggerRequestOptions,
): Promise<Record<string, unknown>> {
  return providerJson(secrets, {
    fetchResponse: () => safeBloggerFetch(url, init, fetchImpl, secrets, options.allowedOrigin, options),
    htmlPageError: (status) => htmlPageError(options, status),
    unreadableResponseError: () => unreadableResponseError(options),
    remoteMessageOf,
    throwStageError: (response, body, detail) => {
      if (options.stage === 'token') {
        throwTokenStageError(response, body, response.status, detail);
      }
      throwApiStageError(response, options, response.status, reasonsOf(body), detail);
    },
  });
}

export function parseTokenResponse(
  body: Record<string, unknown>,
  request: string,
  options: { requireRefreshToken?: boolean; requiredScope?: string } = {},
): BloggerToken {
  return parseOAuthTokenFields(body, 'Google', request, {
    requireRefreshToken: options.requireRefreshToken,
    requiredScopes: options.requiredScope === undefined || options.requiredScope === '' ? undefined : [options.requiredScope],
    refreshMissingMessage: `Google ${request} returned no refresh token. Revoke the app access in Google and connect the blog again.`,
    scopeMissingMessage: () => `Google ${request} did not grant the required Blogger scope (${options.requiredScope}).`,
    scopeMissingFail: (_missing, granted) => {
      throw new BloggerError(
        'insufficient_permissions',
        'You did not grant the Blogger permission. Connect again and tick the Blogger permission box on the Google consent screen.',
        403,
        { detail: `granted_scopes=${granted.join(' ')}` },
      );
    },
    fail: (message) => {
      throw new BloggerError('token_error', message, 502);
    },
  });
}

export { recordOf, stringOf, tokenRequestInit };
