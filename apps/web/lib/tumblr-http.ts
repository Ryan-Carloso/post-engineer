import 'server-only';

import { TumblrError, type TumblrErrorCode } from '@/lib/errors';
import { parseOAuthTokenFields, providerJson, parseRetryAfter, recordOf, redactSecrets, stringOf, timeoutSignal, tokenRequestInit, type OAuthTokenFields } from '@/lib/provider-http-shared';

const TUMBLR_API_ORIGIN = 'https://api.tumblr.com';

export type TumblrToken = OAuthTokenFields;

export function requireTumblrEnv(name: 'TUMBLR_CLIENT_ID' | 'TUMBLR_CLIENT_SECRET'): string {
  const value = process.env[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`TUMBLR_ENV_MISSING: ${name}`);
  }
  return value;
}

export function fixedApiUrl(path: string): string {
  const url = new URL(path, TUMBLR_API_ORIGIN);
  if (url.origin !== TUMBLR_API_ORIGIN || url.protocol !== 'https:') {
    throw new TumblrError(
      'redirect_blocked',
      'Refusing to send Tumblr credentials to a non-Tumblr origin.',
      502,
    );
  }
  return url.toString();
}



async function safeTumblrFetch(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  secrets: readonly string[],
  options: { postCreation?: boolean } = {},
): Promise<Response> {
  const target = new URL(url);
  if (target.origin !== TUMBLR_API_ORIGIN || target.protocol !== 'https:') {
    throw new TumblrError(
      'redirect_blocked',
      'Refusing to send Tumblr credentials to another origin.',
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
    const reason = error instanceof Error && error.name === 'TimeoutError'
      ? 'request timed out'
      : 'network error';
    if (options.postCreation === true) {
      throw new TumblrError(
        'publish_unknown',
        `Tumblr ${reason} while creating the post. It may already be published; check the blog before retrying.`,
        0,
        { detail: redactSecrets(reason, secrets) },
      );
    }
    throw new TumblrError(
      'transient',
      `Tumblr ${reason}. Try again shortly.`,
      0,
      { detail: redactSecrets(reason, secrets) },
    );
  }
  if (response.status >= 300 && response.status < 400) {
    throw new TumblrError(
      'redirect_blocked',
      'Tumblr answered with a redirect. Credentials were not forwarded; reconnect or try again.',
      502,
    );
  }
  return response;
}









function errorCodeOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return stringOf(value);
}

function errorSummaryOf(value: unknown): string | null {
  const entry = recordOf(value);
  if (entry === null) return null;
  const code = errorCodeOf(entry.code);
  const title = stringOf(entry.title);
  const detail = stringOf(entry.detail);
  const head = [code, title].filter((part): part is string => part !== null).join(' ');
  if (head !== '' && detail !== null) return `${head}: ${detail}`;
  if (head !== '') return head;
  return detail;
}

function errorsSummaryOf(body: Record<string, unknown>): string | null {
  if (!Array.isArray(body.errors)) return null;
  const summaries = body.errors
    .map(errorSummaryOf)
    .filter((summary): summary is string => summary !== null);
  return summaries.length === 0 ? null : summaries.join('; ');
}

function remoteMessageOf(body: Record<string, unknown> | null): string | null {
  if (body === null) return null;
  const errorsSummary = errorsSummaryOf(body);
  if (errorsSummary !== null) return errorsSummary;
  const meta = recordOf(body.meta);
  const metaMsg = meta === null ? null : stringOf(meta.msg);
  if (metaMsg !== null) return metaMsg;
  const error = stringOf(body.error);
  if (error !== null) return error;
  const description = stringOf(body.error_description) ?? stringOf(body.message);
  if (description !== null) return description;
  return null;
}

const TUMBLR_TOKEN_REJECTION_CODES: readonly TumblrErrorCode[] = [
  'invalid_grant',
  'invalid_token',
  'revoked',
];

function tokenRejectionCode(value: string | null): TumblrErrorCode | null {
  if (value === null) return null;
  const match = TUMBLR_TOKEN_REJECTION_CODES.find((code) => code === value);
  return match === undefined ? null : match;
}

function throwTokenStageError(
  response: Response,
  body: Record<string, unknown> | null,
  status: number,
  detail: string | undefined,
): never {
  const remoteError = body === null ? null : stringOf(body.error);
  if (remoteError === 'invalid_client') {
    throw new TumblrError(
      'invalid_client',
      'Tumblr rejected the app client credentials. Check the Tumblr app configuration.',
      502,
      { detail },
    );
  }
  if (remoteError === 'invalid_scope') {
    throw new TumblrError(
      'token_error',
      'Tumblr rejected the requested scopes. Check the Tumblr app configuration.',
      status === 401 || status === 403 ? 502 : status,
      { detail },
    );
  }
  const remoteCode = tokenRejectionCode(remoteError);
  if (status === 401 || status === 403) {
    throw new TumblrError('unauthorized', 'Tumblr rejected the credentials. Reconnect the blog.', status, { detail });
  }
  if (status === 400 && remoteCode !== null) {
    throw new TumblrError(remoteCode, 'Tumblr refresh token is no longer valid. Reconnect the blog.', status, { detail });
  }
  if (status === 429) {
    throw new TumblrError('rate_limited', 'Tumblr rate limit reached. Try again shortly.', status, {
      retryAfterSeconds: parseRetryAfter(response),
      detail,
    });
  }
  if (status === 408 || status >= 500) {
    throw new TumblrError('transient', 'Tumblr token service is temporarily unavailable. Try again shortly.', status, { detail });
  }
  throw new TumblrError('token_error', 'Tumblr could not exchange the token.', status, { detail });
}

function throwApiStageError(
  response: Response,
  options: { postCreation?: boolean },
  status: number,
  detail: string | undefined,
): never {
  if (status === 401 || status === 403) {
    throw new TumblrError('unauthorized', 'Tumblr rejected the connected blog credentials. Reconnect the blog.', status, { detail });
  }
  if (status === 429) {
    throw new TumblrError('rate_limited', 'Tumblr rate limit reached. Try again later.', status, {
      retryAfterSeconds: parseRetryAfter(response),
      detail,
    });
  }
  if (options.postCreation === true && (status === 408 || status >= 500)) {
    throw new TumblrError(
      'publish_unknown',
      'Tumblr failed while creating the post. It may already be published; check the blog before retrying.',
      status,
      { detail },
    );
  }
  if (status === 422 || status === 400) {
    throw new TumblrError('content_rejected', 'Tumblr rejected the post content.', status, { detail });
  }
  if (status === 404 || status === 405) {
    throw new TumblrError('api_error', 'Tumblr blog API endpoint was not found. Check the blog URL or reconnect the blog.', status, { detail });
  }
  if (status === 408 || status >= 500) {
    throw new TumblrError('transient', 'Tumblr is temporarily unavailable. Try again shortly.', status, { detail });
  }
  throw new TumblrError('api_error', 'Tumblr rejected the API request.', status, { detail });
}

interface TumblrRequestOptions {
  stage: 'publish' | 'token' | 'connect' | 'profile';
  postCreation?: boolean;
}

function htmlPageError(options: TumblrRequestOptions, status: number): TumblrError {
  if (options.postCreation === true) {
    return new TumblrError(
      'publish_unknown',
      'Tumblr returned an HTML page while creating the post. It may already be published; check the blog before retrying.',
      status,
    );
  }
  return new TumblrError(
    'api_error',
    options.stage === 'connect'
      ? 'Tumblr returned a login or security page instead of the API. Reconnect the blog and try again.'
      : 'Tumblr returned an HTML page instead of the API response (login or WAF). Check the blog URL and try again.',
    status,
  );
}

function unreadableResponseError(options: TumblrRequestOptions): TumblrError {
  if (options.postCreation === true) {
    return new TumblrError(
      'publish_unknown',
      'Tumblr returned an unreadable response while creating the post. It may already be published; check the blog before retrying.',
      502,
    );
  }
  return new TumblrError('api_error', 'Tumblr returned an invalid API response.', 502);
}

export async function tumblrJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  secrets: readonly string[],
  options: TumblrRequestOptions,
): Promise<Record<string, unknown>> {
  return providerJson(secrets, {
    fetchResponse: () => safeTumblrFetch(url, init, fetchImpl, secrets, options),
    htmlPageError: (status) => htmlPageError(options, status),
    unreadableResponseError: () => unreadableResponseError(options),
    remoteMessageOf,
    throwStageError: (response, body, detail) => {
      if (options.stage === 'token') {
        throwTokenStageError(response, body, response.status, detail);
      }
      throwApiStageError(response, options, response.status, detail);
    },
  });
}

export function parseTokenResponse(
  body: Record<string, unknown>,
  request: string,
  options: { requireRefreshToken?: boolean; requireScopes?: readonly string[] } = {},
): TumblrToken {
  return parseOAuthTokenFields(body, 'Tumblr', request, {
    requireRefreshToken: options.requireRefreshToken,
    requiredScopes: options.requireScopes,
    refreshMissingMessage: `Tumblr ${request} returned no refresh token.`,
    scopeMissingMessage: (missing) => `Tumblr ${request} did not grant the required scopes (${missing.join(', ')}).`,
    fail: (message) => {
      throw new TumblrError('token_error', message, 502);
    },
  });
}

export { recordOf, stringOf, tokenRequestInit };
