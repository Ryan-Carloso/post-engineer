import 'server-only';

import { redactCredentialFragments } from '@/lib/scrub';
import { scrubSecretValues } from '@/lib/scrub-error-text';
import { TumblrError } from '@/lib/errors';

const TUMBLR_API_ORIGIN = 'https://api.tumblr.com';

const REQUEST_TIMEOUT_MS = 30_000;

export interface TumblrToken {
  accessToken: string;
  refreshToken: string | undefined;
  expiresInSeconds: number;
  tokenType: string | undefined;
  scope: string | undefined;
  expiresAt: Date;
}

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

function timeoutSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}

function redactSecrets(value: string, secrets: readonly string[]): string {
  let cleaned = scrubSecretValues(redactCredentialFragments(value));
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      cleaned = cleaned.split(secret).join('[redacted]');
    }
  }
  return cleaned.slice(0, 500);
}

async function safeTumblrFetch(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  secrets: readonly string[],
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
      signal: init.signal ?? timeoutSignal(),
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError'
      ? 'request timed out'
      : 'network error';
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

function stripHtml(value: string): string {
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseRetryAfter(response: Response): number | undefined {
  const raw = response.headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number.parseInt(raw.trim(), 10);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(raw);
  if (Number.isFinite(date)) {
    const delta = Math.ceil((date - Date.now()) / 1000);
    return delta > 0 ? delta : 0;
  }
  return undefined;
}

async function readResponseText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function looksLikeHtml(contentType: string, raw: string): boolean {
  if (contentType.toLowerCase().includes('text/html')) return true;
  const prefix = raw.trimStart().slice(0, 200).toLowerCase();
  return prefix.startsWith('<!doctype html') || prefix.startsWith('<html') || prefix.startsWith('<head') || prefix.startsWith('<body');
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  if (raw.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function remoteMessageOf(body: Record<string, unknown> | null): string | null {
  if (body === null) return null;
  const meta = recordOf(body.meta);
  const metaMsg = meta === null ? null : stringOf(meta.msg);
  if (metaMsg !== null) return metaMsg;
  const error = stringOf(body.error);
  if (error !== null) return error;
  const description = stringOf(body.error_description) ?? stringOf(body.message);
  if (description !== null) return description;
  return null;
}

export async function tumblrJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  secrets: readonly string[],
  options: {
    stage: 'publish' | 'token' | 'connect' | 'profile';
    postCreation?: boolean;
  },
): Promise<Record<string, unknown>> {
  const response = await safeTumblrFetch(url, init, fetchImpl, secrets);
  const raw = await readResponseText(response);
  const contentType = response.headers.get('content-type') ?? '';
  if (looksLikeHtml(contentType, raw)) {
    throw new TumblrError(
      'api_error',
      options.stage === 'connect'
        ? 'Tumblr returned a login or security page instead of the API. Reconnect the blog and try again.'
        : 'Tumblr returned an HTML page instead of the API response (login or WAF). Check the blog URL and try again.',
      response.status >= 400 ? response.status : 502,
    );
  }
  const body = parseJsonObject(raw);
  if (response.ok) {
    if (body === null) {
      throw new TumblrError('api_error', 'Tumblr returned an invalid API response.', 502);
    }
    return body;
  }
  const remote = remoteMessageOf(body);
  const detail = remote === null ? undefined : redactSecrets(stripHtml(remote), secrets);
  const status = response.status;
  if (options.stage === 'token') {
    const remoteCode = body === null ? null : stringOf(body.error);
    if (status === 401 || status === 403) {
      throw new TumblrError('unauthorized', 'Tumblr rejected the credentials. Reconnect the blog.', status, { detail });
    }
    if (status === 400 && (remoteCode === 'invalid_grant' || remoteCode === 'invalid_token' || remoteCode === 'revoked' || remoteCode === 'invalid_client')) {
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
  if (status === 401 || status === 403) {
    throw new TumblrError('unauthorized', 'Tumblr rejected the connected blog credentials. Reconnect the blog.', status, { detail });
  }
  if (status === 429) {
    throw new TumblrError('rate_limited', 'Tumblr rate limit reached. Try again later.', status, {
      retryAfterSeconds: parseRetryAfter(response),
      detail,
    });
  }
  if (status === 504 && options.postCreation === true) {
    throw new TumblrError(
      'publish_unknown',
      'Tumblr timed out while creating the post. It may already be published; check the blog before retrying.',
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

export function parseTokenResponse(body: Record<string, unknown>, request: string): TumblrToken {
  const accessToken = stringOf(body.access_token);
  if (accessToken === null) {
    throw new TumblrError('token_error', `Tumblr ${request} returned no access token.`, 502);
  }
  const expiresIn = numberField(body.expires_in);
  if (expiresIn === undefined || expiresIn <= 0) {
    throw new TumblrError('token_error', `Tumblr ${request} returned an invalid expires_in.`, 502);
  }
  const refreshToken = stringOf(body.refresh_token) ?? undefined;
  return {
    accessToken,
    refreshToken,
    expiresInSeconds: expiresIn,
    tokenType: stringOf(body.token_type) ?? undefined,
    scope: stringOf(body.scope) ?? undefined,
    expiresAt: new Date(Date.now() + expiresIn * 1000),
  };
}

export function tokenRequestInit(form: URLSearchParams, signal?: AbortSignal): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
    signal,
  };
}
