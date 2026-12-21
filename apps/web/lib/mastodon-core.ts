import 'server-only';

import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';

import { PinnedResponseTooLargeError, RESPONSE_OVERFLOW_HEADER, requestPinned } from '@/lib/ssrf/pinned-request';
import { resolvePublicHost } from '@/lib/ssrf/resolve-public-host';
import type { MastodonLimits } from '@/lib/mastodon-text';

const MAX_REDIRECTS = 5;
export const INSTANCE_TIMEOUT_MS = 10_000;
export const API_TIMEOUT_MS = 20_000;
export const UPLOAD_TIMEOUT_MS = 120_000;
export const MAX_JSON_BYTES = 1_000_000;
export const DEFAULT_MEDIA_POLL_INTERVAL_MS = 1_000;
export const MAX_MEDIA_POLL_INTERVAL_MS = 8_000;
export const DEFAULT_MEDIA_POLL_TIMEOUT_MS = 60_000;

export type MastodonErrorCode =
  | 'invalid_host'
  | 'private_host'
  | 'unresolved_host'
  | 'not_mastodon'
  | 'redirect_blocked'
  | 'registration_disabled'
  | 'oauth_failed'
  | 'unauthorized'
  | 'rate_limited'
  | 'content_rejected'
  | 'endpoint_unavailable'
  | 'transient'
  | 'media_processing_timeout'
  | 'publish_unknown'
  | 'text_too_long'
  | 'media_not_allowed'
  | 'invalid_response';

export class MastodonError extends Error {
  readonly code: MastodonErrorCode;
  readonly statusCode: number;
  readonly retryAfterSeconds: number | undefined;
  readonly detail: string | undefined;
  readonly timedOut: boolean;

  constructor(
    code: MastodonErrorCode,
    message: string,
    statusCode: number,
    options?: { retryAfterSeconds?: number; detail?: string; timedOut?: boolean },
  ) {
    super(message);
    this.name = 'MastodonError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.detail = options?.detail;
    this.timedOut = options?.timedOut === true;
  }
}

export interface MastodonInstanceInfo {
  host: string;
  title: string;
  version: string;
  limits: MastodonLimits;
}

export interface MastodonAppCredentials {
  instance: string;
  clientId: string;
  clientSecret: string;
}

export interface MastodonProfile {
  id: string;
  username: string;
  acct: string;
  displayName: string;
  avatar: string | null;
}

export interface MastodonPublishedStatus {
  id: string;
  url: string | null;
  uri: string | null;
}

export interface MastodonAccountMetadata {
  instance: string;
  acct: string;
  display_name: string;
  avatar: string | null;
  max_characters: number;
  characters_reserved_per_url: number;
  max_media_attachments: number;
  image_size_limit: number;
  video_size_limit: number;
  description_limit: number;
  supported_mime_types: string[];
}

export interface MastodonDeps {
  lookup?: (hostname: string, options: { all: true }) => Promise<LookupAddress[]>;
  request?: typeof requestPinned;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  mediaPollIntervalMs?: number;
  mediaPollTimeoutMs?: number;
  signal?: AbortSignal;
}

export function abortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  return Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' });
}

export function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return true;
  return 'code' in error && error.code === 'ABORT_ERR';
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw abortError(signal);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function finiteNumberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function positiveInt(value: number | null, fallback: number): number {
  if (value === null) return fallback;
  const rounded = Math.trunc(value);
  return rounded > 0 ? rounded : fallback;
}

export function nonNegativeInt(value: number | null, fallback: number): number {
  if (value === null) return fallback;
  const rounded = Math.trunc(value);
  return rounded >= 0 ? rounded : fallback;
}

function defaultLookup(hostname: string, options: { all: true }): Promise<LookupAddress[]> {
  return dnsLookup(hostname, options);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sleepWithSignal(
  ms: number,
  sleep: (ms: number) => Promise<void>,
  signal: AbortSignal | undefined,
): Promise<void> {
  throwIfAborted(signal);
  if (signal === undefined) {
    await sleep(ms);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      reject(abortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(sleep(ms)).then(
      () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export function depsOf(deps: MastodonDeps | undefined): Required<Pick<MastodonDeps, 'lookup' | 'request' | 'sleep' | 'now'>> & MastodonDeps {
  return {
    lookup: deps?.lookup ?? defaultLookup,
    request: deps?.request ?? requestPinned,
    sleep: deps?.sleep ?? defaultSleep,
    now: deps?.now ?? Date.now,
    ...(deps?.mediaPollIntervalMs === undefined ? {} : { mediaPollIntervalMs: deps.mediaPollIntervalMs }),
    ...(deps?.mediaPollTimeoutMs === undefined ? {} : { mediaPollTimeoutMs: deps.mediaPollTimeoutMs }),
    ...(deps?.signal === undefined ? {} : { signal: deps.signal }),
  };
}

export function normalizeMastodonHost(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') {
    throw new MastodonError('invalid_host', 'Enter your Mastodon instance host, for example mastodon.social.', 400);
  }
  if (/\s/.test(trimmed)) {
    throw new MastodonError('invalid_host', 'The Mastodon instance host cannot contain spaces.', 400);
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const candidate =
    trimmed.toLowerCase().startsWith('https://') || hasScheme ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new MastodonError('invalid_host', 'Enter a valid Mastodon instance host, for example mastodon.social.', 400);
  }
  if (parsed.protocol !== 'https:') {
    throw new MastodonError('invalid_host', 'Mastodon instances must use HTTPS.', 400);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new MastodonError('invalid_host', 'The Mastodon instance host cannot include credentials.', 400);
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new MastodonError('invalid_host', 'The Mastodon instance host must use the default HTTPS port.', 400);
  }
  if ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search !== '' || parsed.hash !== '') {
    throw new MastodonError('invalid_host', 'Enter only the Mastodon instance host, without a path or query.', 400);
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '' || host.length > 253 || host.includes('..')) {
    throw new MastodonError('invalid_host', 'Enter a valid Mastodon instance host, for example mastodon.social.', 400);
  }
  return host;
}

function networkError(error: unknown, url: string): MastodonError {
  const code = isRecord(error) && typeof error.code === 'string' ? error.code : '';
  const timedOut = code === 'ETIMEDOUT' || code === 'ABORT_ERR' || (error instanceof Error && /timeout|aborted/i.test(error.message));
  if (timedOut) {
    return new MastodonError('transient', `The request to ${url} timed out.`, 504, { timedOut: true });
  }
  return new MastodonError('transient', `Could not reach ${url}. Check the instance address and try again.`, 502);
}

export interface PinnedRequestInit {
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: string | Uint8Array;
  timeoutMs: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

type PublicAddresses = Extract<Awaited<ReturnType<typeof resolvePublicHost>>, { ok: true }>['addresses'];

async function resolveRequestAddresses(
  host: string,
  lookup: NonNullable<MastodonDeps['lookup']>,
): Promise<PublicAddresses> {
  const safety = await resolvePublicHost(host, lookup);
  if (!safety.ok) {
    if (safety.reason === 'not-public') {
      throw new MastodonError('private_host', 'This address is not a public Mastodon instance.', 400);
    }
    throw new MastodonError('unresolved_host', 'Could not resolve this Mastodon instance host.', 400);
  }
  return safety.addresses;
}

function redirectPath(response: Response, url: string, host: string, method: string): string {
  if (method !== 'GET' && method !== 'HEAD') {
    throw new MastodonError(
      'redirect_blocked',
      `The Mastodon instance redirected this request unexpectedly (${response.status}). Check the instance URL and try again.`,
      400,
    );
  }
  const location = response.headers.get('location');
  if (location === null || location === '') {
    throw new MastodonError('redirect_blocked', 'The Mastodon instance sent a redirect without a destination.', 400);
  }
  let next: URL;
  try {
    next = new URL(location, url);
  } catch {
    throw new MastodonError('redirect_blocked', 'The Mastodon instance sent an invalid redirect.', 400);
  }
  if (next.protocol !== 'https:' || next.host !== host) {
    throw new MastodonError(
      'redirect_blocked',
      'The Mastodon instance redirected to another host. Use the instance address you trust and try again.',
      400,
    );
  }
  return `${next.pathname}${next.search}`;
}

type ResolvedMastodonDeps = ReturnType<typeof depsOf>;

async function requestAttempt(
  host: string,
  currentPath: string,
  addresses: PublicAddresses,
  init: PinnedRequestInit,
  method: string,
  signal: AbortSignal | undefined,
  deps: ResolvedMastodonDeps,
): Promise<Response> {
  const url = `https://${host}${currentPath}`;
  try {
    return await deps.request(url, addresses, {
      method,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      timeoutMs: init.timeoutMs,
      ...(init.maxBytes === undefined ? {} : { maxBytes: init.maxBytes }),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (error instanceof PinnedResponseTooLargeError) {
      throw new MastodonError(
        'invalid_response',
        `This Mastodon instance returned a response larger than ${error.maxBytes} bytes for ${currentPath}.`,
        502,
      );
    }
    if (signal?.aborted === true) throw abortError(signal);
    if (isAbortError(error)) throw error;
    throw networkError(error, url);
  }
}

export async function pinnedRequest(
  host: string,
  path: string,
  init: PinnedRequestInit,
  rawDeps: MastodonDeps | undefined,
): Promise<Response> {
  const deps = depsOf(rawDeps);
  const signal = init.signal ?? deps.signal;
  const method = init.method ?? 'GET';
  let currentPath = path;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    throwIfAborted(signal);
    const addresses = await resolveRequestAddresses(host, deps.lookup);
    throwIfAborted(signal);
    const response = await requestAttempt(host, currentPath, addresses, init, method, signal, deps);
    if (response.status < 300 || response.status >= 400) return response;
    currentPath = redirectPath(response, `https://${host}${currentPath}`, host, method);
  }
  throw new MastodonError('redirect_blocked', 'The Mastodon instance redirected too many times.', 400);
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  const delta = date - Date.now();
  return delta > 0 ? Math.ceil(delta / 1000) : 0;
}

function sanitizeRemoteText(value: string): string {
  return value
    .replace(/<[^<>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function remoteErrorDetail(bodyText: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = null;
  }
  if (isRecord(parsed)) {
    const error = stringField(parsed, 'error');
    if (error !== null) return sanitizeRemoteText(error);
  }
  if (isHtmlBody(bodyText, null)) return undefined;
  const cleaned = sanitizeRemoteText(bodyText);
  return cleaned === '' ? undefined : cleaned;
}

function isHtmlBody(bodyText: string, contentType: string | null): boolean {
  if (contentType !== null && contentType.toLowerCase().includes('text/html')) return true;
  return /^\s*<(!doctype|html)/i.test(bodyText);
}

function rateLimitError(retryAfter: number | undefined, detail: string | undefined): MastodonError {
  return new MastodonError(
    'rate_limited',
    'The Mastodon instance rate-limited this account. Try again later.',
    429,
    {
      ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter }),
      ...(detail === undefined ? {} : { detail }),
    },
  );
}

function unauthorizedError(status: number, detail: string | undefined): MastodonError {
  return new MastodonError(
    'unauthorized',
    status === 403
      ? 'The Mastodon account did not authorize this action. Reconnect the account and accept the requested permissions.'
      : 'The Mastodon account credential was rejected. Reconnect the account.',
    status,
    detail === undefined ? undefined : { detail },
  );
}

function contentRejectedError(status: number, detail: string | undefined): MastodonError {
  return new MastodonError(
    'content_rejected',
    `Mastodon rejected this post (${status}).`,
    422,
    detail === undefined ? undefined : { detail },
  );
}

function endpointUnavailableError(endpoint: string): MastodonError {
  return new MastodonError(
    'endpoint_unavailable',
    `This Mastodon instance did not expose the expected API endpoint (${endpoint}). Check that the URL is a Mastodon instance and that its API is enabled.`,
    404,
  );
}

function transientResponseError(status: number, detail: string | undefined): MastodonError {
  return new MastodonError(
    'transient',
    `The Mastodon instance failed to handle the request (${status}).`,
    502,
    detail === undefined ? undefined : { detail },
  );
}

function unexpectedResponseError(status: number, endpoint: string, detail: string | undefined): MastodonError {
  return new MastodonError(
    'endpoint_unavailable',
    `This Mastodon instance returned an unexpected response (${status}) for ${endpoint}.`,
    status,
    detail === undefined ? undefined : { detail },
  );
}

export function responseError(endpoint: string, response: Response, bodyText: string): MastodonError {
  if (response.headers.get(RESPONSE_OVERFLOW_HEADER) === '1') {
    return new MastodonError(
      'invalid_response',
      `This Mastodon instance returned a response larger than ${MAX_JSON_BYTES} bytes for ${endpoint}.`,
      502,
    );
  }
  const status = response.status;
  const contentType = response.headers.get('content-type');
  const detail = remoteErrorDetail(bodyText);
  if (status >= 500) return transientResponseError(status, isHtmlBody(bodyText, contentType) ? undefined : detail);
  if (isHtmlBody(bodyText, contentType)) return endpointUnavailableError(endpoint);
  if (status === 429) {
    return rateLimitError(parseRetryAfter(response.headers.get('retry-after')), detail);
  }
  if (status === 401 || status === 403) return unauthorizedError(status, detail);
  if (status === 422 || status === 400) return contentRejectedError(status, detail);
  if (status === 404 || status === 405) return endpointUnavailableError(endpoint);
  return unexpectedResponseError(status, endpoint, detail);
}

export function parseJsonBody(response: Response, bodyText: string): unknown {
  const contentType = response.headers.get('content-type');
  if (isHtmlBody(bodyText, contentType)) return null;
  try {
    return JSON.parse(bodyText) as unknown;
  } catch {
    return null;
  }
}

export function rejectHtmlSuccess(endpoint: string, response: Response, bodyText: string): void {
  if (!isHtmlBody(bodyText, response.headers.get('content-type'))) return;
  throw endpointUnavailableError(endpoint);
}

export function formBody(values: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) params.set(key, value);
  return params.toString();
}
