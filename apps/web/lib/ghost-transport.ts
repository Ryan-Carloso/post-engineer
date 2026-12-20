import { GhostError } from '@/lib/errors';
import { PinnedResponseTooLargeError } from '@/lib/ssrf/pinned-request';
import { resolvePublicHost } from '@/lib/ssrf/resolve-public-host';
import {
  GHOST_ACCEPT_VERSION,
  GHOST_MAX_RESPONSE_BYTES,
  GHOST_MAX_REDIRECTS,
  GHOST_REQUEST_TIMEOUT_MS,
  ghostApiUrl,
  ghostJwtFor,
  isJsonContentType,
  looksLikeHtml,
  retryAfterSeconds,
  type GhostAdminKey,
  type GhostFetchDeps,
} from '@/lib/ghost-core';

interface RawGhostResponse {
  status: number;
  headers: Headers;
  text: string;
}

interface GhostRequestMeta {
  timeoutMs: number;
  maxBytes: number;
}

function parsePinnedUrl(currentUrl: string, originalOrigin: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(currentUrl);
  } catch {
    throw new GhostError('invalid_url', 'Ghost Admin API URL is not valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new GhostError('invalid_url', 'Ghost Admin API URL must use HTTPS.');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new GhostError('invalid_url', 'Ghost Admin API URL must not include credentials.');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new GhostError('url_not_allowed', 'Ghost Admin API URL port is not allowed.');
  }
  if (parsed.origin !== originalOrigin) {
    throw new GhostError('url_not_allowed', 'Ghost Admin API redirect changed origin.');
  }
  return parsed;
}

async function resolvePinnedAddresses(
  hostname: string,
  lookup: GhostFetchDeps['lookup'],
): Promise<string[]> {
  const resolved = await resolvePublicHost(hostname, lookup);
  if (resolved.ok) return resolved.addresses;
  if (resolved.reason === 'not-public') {
    throw new GhostError('url_not_allowed', 'Ghost Admin API host is not a public address.');
  }
  throw new GhostError('transient', 'Ghost Admin API host could not be resolved.');
}

const PRE_SEND_ERROR_CODES = new Set<string>([
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_FAIL',
  'EAI_NODATA',
  'EAI_NONAME',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EHOSTDOWN',
  'ENETDOWN',
  'EADDRNOTAVAIL',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_UNTRUSTED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'EPROTO',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA',
]);

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  return typeof error.code === 'string' ? error.code : null;
}

async function performPinnedRequest(
  url: string,
  addresses: readonly string[],
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  meta: GhostRequestMeta,
  deps: GhostFetchDeps,
): Promise<Response> {
  try {
    return await deps.request(url, addresses, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      timeoutMs: meta.timeoutMs,
      maxBytes: meta.maxBytes,
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    });
  } catch (error) {
    if (error instanceof PinnedResponseTooLargeError) {
      throw new GhostError('transient', 'Ghost Admin API response was too large.', 0, undefined, true);
    }
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('timeout') || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new GhostError('timeout', 'Ghost Admin API request timed out.', 0, undefined, true);
    }
    const code = errorCodeOf(error);
    const neverSent = code !== null && PRE_SEND_ERROR_CODES.has(code);
    throw new GhostError('transient', 'Ghost Admin API request failed.', 0, undefined, !neverSent);
  }
}

function redirectTarget(
  response: Response,
  method: string,
  currentUrl: string,
  originalOrigin: string,
  redirects: number,
): string {
  if (method !== 'GET' && method !== 'HEAD') {
    throw new GhostError('invalid_response', 'Ghost Admin API returned an unexpected redirect.', response.status);
  }
  const location = response.headers.get('location');
  if (location === null || location === '') {
    throw new GhostError('invalid_response', 'Ghost Admin API returned a redirect without a location.', response.status);
  }
  if (redirects >= GHOST_MAX_REDIRECTS) {
    throw new GhostError('invalid_response', 'Ghost Admin API returned too many redirects.', response.status);
  }
  let next: URL;
  try {
    next = new URL(location, currentUrl);
  } catch {
    throw new GhostError('invalid_response', 'Ghost Admin API returned an invalid redirect.', response.status);
  }
  if (next.origin !== originalOrigin) {
    throw new GhostError('url_not_allowed', 'Ghost Admin API redirect changed origin.');
  }
  if (next.protocol !== 'https:') {
    throw new GhostError('url_not_allowed', 'Ghost Admin API redirect must use HTTPS.');
  }
  return next.toString();
}

async function sendPinned(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  options: GhostRequestMeta,
  deps: GhostFetchDeps,
): Promise<RawGhostResponse> {
  let currentUrl = url;
  let redirects = 0;
  const originalOrigin = new URL(url).origin;
  for (;;) {
    if (deps.signal?.aborted) {
      throw new GhostError('transient', 'Ghost Admin API request was aborted.');
    }
    const parsed = parsePinnedUrl(currentUrl, originalOrigin);
    const addresses = await resolvePinnedAddresses(parsed.hostname, deps.lookup);
    const response = await performPinnedRequest(parsed.toString(), addresses, method, headers, body, options, deps);
    if (response.status >= 300 && response.status < 400) {
      currentUrl = redirectTarget(response, method, currentUrl, originalOrigin, redirects);
      redirects += 1;
      continue;
    }
    const text = await response.text();
    if (response.status === 413) {
      return { status: 413, headers: response.headers, text: '' };
    }
    return { status: response.status, headers: response.headers, text };
  }
}

function isHtmlFailure(response: RawGhostResponse): boolean {
  return looksLikeHtml(response.headers.get('content-type'), response.text);
}

function classifyFailure(response: RawGhostResponse, nowMs: number): GhostError {
  if (response.status === 429) {
    return new GhostError(
      'rate_limited',
      'Ghost rate limited the request.',
      429,
      retryAfterSeconds(response.headers.get('retry-after'), nowMs),
    );
  }
  if (response.status >= 500) {
    return new GhostError(
      'transient',
      'Ghost Admin API is temporarily unavailable.',
      response.status,
      response.status === 503 ? retryAfterSeconds(response.headers.get('retry-after'), nowMs) : undefined,
    );
  }
  if (isHtmlFailure(response)) {
    return new GhostError('invalid_response', 'Ghost returned an HTML page instead of Admin API JSON.', response.status);
  }
  if (response.status === 401) {
    return new GhostError('unauthorized', 'Ghost Admin API rejected the credentials.', 401);
  }
  if (response.status === 403) {
    return new GhostError('forbidden', 'Ghost integration lacks permission for this request.', 403);
  }
  if (response.status === 404 || response.status === 405) {
    return new GhostError('not_found', 'Ghost Admin API endpoint was not found.', response.status);
  }
  if (response.status === 413) {
    return new GhostError('too_large', 'Ghost rejected the media because it is too large.', 413);
  }
  if (response.status === 400 || response.status === 422) {
    return new GhostError('content_rejected', 'Ghost rejected the post content.', response.status);
  }
  return new GhostError('invalid_response', `Ghost Admin API returned status ${response.status}.`, response.status);
}

function authorizedHeaders(jwt: string, contentType: string | undefined): Record<string, string> {
  return {
    Accept: 'application/json',
    'Accept-Version': GHOST_ACCEPT_VERSION,
    Authorization: `Ghost ${jwt}`,
    ...(contentType === undefined ? {} : { 'Content-Type': contentType }),
  };
}

export async function requestAuthorizedJson(
  adminBase: string,
  key: GhostAdminKey,
  method: 'GET' | 'POST',
  path: string,
  options: { body?: string | Uint8Array; contentType?: string; timeoutMs?: number; maxBytes?: number },
  deps: GhostFetchDeps,
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? GHOST_REQUEST_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? GHOST_MAX_RESPONSE_BYTES;
  const meta = { timeoutMs, maxBytes };
  let jwt = ghostJwtFor(key, deps.now(), false);
  const url = ghostApiUrl(adminBase, path);
  let response = await sendPinned(
    url,
    method,
    authorizedHeaders(jwt, options.contentType),
    options.body,
    meta,
    deps,
  );
  if (response.status === 401 && !isHtmlFailure(response)) {
    jwt = ghostJwtFor(key, deps.now(), true);
    response = await sendPinned(
      url,
      method,
      authorizedHeaders(jwt, options.contentType),
      options.body,
      meta,
      deps,
    );
    if (response.status === 401 && !isHtmlFailure(response)) {
      throw new GhostError('unauthorized', 'Ghost Admin API rejected the credentials.', 401);
    }
  }
  if (response.status < 200 || response.status >= 300) {
    throw classifyFailure(response, deps.now());
  }
  if (isHtmlFailure(response) || !isJsonContentType(response.headers.get('content-type'))) {
    throw new GhostError('invalid_response', 'Ghost returned an unexpected response instead of Admin API JSON.', response.status);
  }
  try {
    return JSON.parse(response.text) as unknown;
  } catch {
    throw new GhostError('invalid_response', 'Ghost returned invalid JSON.', response.status);
  }
}
