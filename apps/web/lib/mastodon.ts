import 'server-only';

import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';

import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { requestPinned } from '@/lib/ssrf/pinned-request';
import { resolvePublicHost } from '@/lib/ssrf/resolve-public-host';

import {
  MASTODON_SCOPES,
  defaultMastodonLimits,
  mastodonMediaKind,
  mastodonMediaProblem,
  parseSupportedMimeTypes,
  type MastodonLimits,
} from '@/lib/mastodon-text';

export {
  MASTODON_SCOPES,
  mastodonHandle,
  mastodonTextFits,
  type MastodonLimits,
} from '@/lib/mastodon-text';

const MAX_REDIRECTS = 5;
const INSTANCE_TIMEOUT_MS = 10_000;
const API_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_JSON_BYTES = 1_000_000;
const DEFAULT_MEDIA_POLL_INTERVAL_MS = 1_000;
const MAX_MEDIA_POLL_INTERVAL_MS = 8_000;
const DEFAULT_MEDIA_POLL_TIMEOUT_MS = 60_000;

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
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function finiteNumberField(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveInt(value: number | null, fallback: number): number {
  if (value === null) return fallback;
  const rounded = Math.trunc(value);
  return rounded > 0 ? rounded : fallback;
}

function nonNegativeInt(value: number | null, fallback: number): number {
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

function depsOf(deps: MastodonDeps | undefined): Required<Pick<MastodonDeps, 'lookup' | 'request' | 'sleep' | 'now'>> & MastodonDeps {
  return {
    lookup: deps?.lookup ?? defaultLookup,
    request: deps?.request ?? requestPinned,
    sleep: deps?.sleep ?? defaultSleep,
    now: deps?.now ?? Date.now,
    ...(deps?.mediaPollIntervalMs === undefined ? {} : { mediaPollIntervalMs: deps.mediaPollIntervalMs }),
    ...(deps?.mediaPollTimeoutMs === undefined ? {} : { mediaPollTimeoutMs: deps.mediaPollTimeoutMs }),
  };
}

export function normalizeMastodonHost(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') {
    throw new MastodonError('invalid_host', 'Enter your Mastodon instance host, for example mastodon.social.', 400);
  }
  if (/[\s]/.test(trimmed)) {
    throw new MastodonError('invalid_host', 'The Mastodon instance host cannot contain spaces.', 400);
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const candidate = trimmed.toLowerCase().startsWith('https://')
    ? trimmed
    : hasScheme
      ? trimmed
      : `https://${trimmed}`;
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

interface PinnedRequestInit {
  method?: string;
  headers?: Readonly<Record<string, string>>;
  body?: string | Uint8Array;
  timeoutMs: number;
  maxBytes?: number;
}

async function pinnedRequest(
  host: string,
  path: string,
  init: PinnedRequestInit,
  rawDeps: MastodonDeps | undefined,
): Promise<Response> {
  const deps = depsOf(rawDeps);
  const method = init.method ?? 'GET';
  let currentPath = path;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const safety = await resolvePublicHost(host, deps.lookup);
    if (!safety.ok) {
      if (safety.reason === 'not-public') {
        throw new MastodonError('private_host', 'This address is not a public Mastodon instance.', 400);
      }
      throw new MastodonError('unresolved_host', 'Could not resolve this Mastodon instance host.', 400);
    }
    const url = `https://${host}${currentPath}`;
    let response: Response;
    try {
      response = await deps.request(url, safety.addresses, {
        method,
        headers: init.headers,
        ...(init.body === undefined ? {} : { body: init.body }),
        timeoutMs: init.timeoutMs,
        ...(init.maxBytes === undefined ? {} : { maxBytes: init.maxBytes }),
      });
    } catch (error) {
      throw networkError(error, url);
    }
    if (response.status < 300 || response.status >= 400) return response;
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
    currentPath = `${next.pathname}${next.search}`;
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
    .replace(/<[^>]*>/g, ' ')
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
  const cleaned = sanitizeRemoteText(bodyText);
  if (cleaned === '' || /^<!doctype|^<html/i.test(cleaned)) return undefined;
  return cleaned;
}

function isHtmlBody(bodyText: string, contentType: string | null): boolean {
  if (contentType !== null && contentType.toLowerCase().includes('text/html')) return true;
  return /^\s*<(!doctype|html)/i.test(bodyText);
}

function responseError(
  endpoint: string,
  response: Response,
  bodyText: string,
): MastodonError {
  const status = response.status;
  const contentType = response.headers.get('content-type');
  const detail = remoteErrorDetail(bodyText);
  const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
  if (status === 429) {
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
  if (status === 401 || status === 403) {
    return new MastodonError(
      'unauthorized',
      status === 403
        ? 'The Mastodon account did not authorize this action. Reconnect the account and accept the requested permissions.'
        : 'The Mastodon account credential was rejected. Reconnect the account.',
      status,
      detail === undefined ? undefined : { detail },
    );
  }
  if (status === 422 || status === 400) {
    return new MastodonError(
      'content_rejected',
      `Mastodon rejected this post (${status}).`,
      422,
      detail === undefined ? undefined : { detail },
    );
  }
  if (status === 404 || status === 405 || isHtmlBody(bodyText, contentType)) {
    return new MastodonError(
      'endpoint_unavailable',
      `This Mastodon instance did not expose the expected API endpoint (${endpoint}). Check that the URL is a Mastodon instance and that its API is enabled.`,
      404,
    );
  }
  if (status >= 500) {
    return new MastodonError(
      'transient',
      `The Mastodon instance failed to handle the request (${status}).`,
      502,
      detail === undefined ? undefined : { detail },
    );
  }
  return new MastodonError(
    'endpoint_unavailable',
    `This Mastodon instance returned an unexpected response (${status}) for ${endpoint}.`,
    status,
    detail === undefined ? undefined : { detail },
  );
}

function parseJsonBody(response: Response, bodyText: string): unknown {
  const contentType = response.headers.get('content-type');
  if (isHtmlBody(bodyText, contentType)) return null;
  try {
    return JSON.parse(bodyText) as unknown;
  } catch {
    return null;
  }
}

function rejectHtmlSuccess(endpoint: string, response: Response, bodyText: string): void {
  if (!isHtmlBody(bodyText, response.headers.get('content-type'))) return;
  throw new MastodonError(
    'endpoint_unavailable',
    `This Mastodon instance did not expose the expected API endpoint (${endpoint}). Check that the URL is a Mastodon instance and that its API is enabled.`,
    404,
  );
}

function parseInstanceLimits(configuration: Record<string, unknown>): MastodonLimits {
  const defaults = defaultMastodonLimits();
  const statuses = isRecord(configuration.statuses) ? configuration.statuses : {};
  const media = isRecord(configuration.media_attachments) ? configuration.media_attachments : {};
  return {
    maxCharacters: positiveInt(finiteNumberField(statuses, 'max_characters'), defaults.maxCharacters),
    charactersReservedPerUrl: nonNegativeInt(
      finiteNumberField(statuses, 'characters_reserved_per_url'),
      defaults.charactersReservedPerUrl,
    ),
    maxMediaAttachments: positiveInt(
      finiteNumberField(media, 'max_media_attachments'),
      defaults.maxMediaAttachments,
    ),
    imageSizeLimit: positiveInt(finiteNumberField(media, 'image_size_limit'), defaults.imageSizeLimit),
    videoSizeLimit: positiveInt(finiteNumberField(media, 'video_size_limit'), defaults.videoSizeLimit),
    descriptionLimit: positiveInt(finiteNumberField(media, 'description_limit'), defaults.descriptionLimit),
    supportedMimeTypes: parseSupportedMimeTypes(media.supported_mime_types),
  };
}

function parseInstanceDocument(host: string, body: unknown): MastodonInstanceInfo {
  if (!isRecord(body)) {
    throw new MastodonError(
      'not_mastodon',
      'This URL did not return a Mastodon instance document. Check that it is your Mastodon server address.',
      400,
    );
  }
  const domain = stringField(body, 'domain');
  const version = stringField(body, 'version');
  const configuration = isRecord(body.configuration) ? body.configuration : null;
  if (domain === null || version === null || configuration === null) {
    throw new MastodonError(
      'not_mastodon',
      'This URL did not return a Mastodon instance document. Check that it is your Mastodon server address.',
      400,
    );
  }
  const title = stringField(body, 'title');
  return {
    host,
    title: title === null ? domain : title,
    version,
    limits: parseInstanceLimits(configuration),
  };
}

export async function fetchMastodonInstance(
  host: string,
  deps?: MastodonDeps,
): Promise<MastodonInstanceInfo> {
  const response = await pinnedRequest(
    host,
    '/api/v2/instance',
    {
      headers: { Accept: 'application/json' },
      timeoutMs: INSTANCE_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) {
    const error = responseError('/api/v2/instance', response, bodyText);
    if (error.code === 'content_rejected') {
      throw new MastodonError(
        'not_mastodon',
        'This URL did not return a Mastodon instance document. Check that it is your Mastodon server address.',
        400,
      );
    }
    throw error;
  }
  rejectHtmlSuccess('/api/v2/instance', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  return parseInstanceDocument(host, body);
}

export async function inspectMastodonInstance(
  rawHost: string,
  deps?: MastodonDeps,
): Promise<MastodonInstanceInfo> {
  const host = normalizeMastodonHost(rawHost);
  return fetchMastodonInstance(host, deps);
}

export function mastodonInstanceFromMetadata(metadata: Record<string, unknown>): string | null {
  return stringField(metadata, 'instance');
}

export function mastodonAccountMetadata(
  instance: MastodonInstanceInfo,
  profile: MastodonProfile,
): MastodonAccountMetadata {
  return {
    instance: instance.host,
    acct: profile.acct,
    display_name: profile.displayName,
    avatar: profile.avatar,
    max_characters: instance.limits.maxCharacters,
    characters_reserved_per_url: instance.limits.charactersReservedPerUrl,
    max_media_attachments: instance.limits.maxMediaAttachments,
    image_size_limit: instance.limits.imageSizeLimit,
    video_size_limit: instance.limits.videoSizeLimit,
    description_limit: instance.limits.descriptionLimit,
    supported_mime_types: instance.limits.supportedMimeTypes,
  };
}

export interface MastodonMediaValidation {
  kind: 'image' | 'video';
  productCapBytes: number;
  effectiveLimitBytes: number;
}

export function validateMastodonMedia(
  contentType: string,
  sizeBytes: number,
  limits: MastodonLimits,
): MastodonMediaValidation {
  const problem = mastodonMediaProblem(contentType, sizeBytes, limits);
  if (problem !== null) {
    throw new MastodonError('media_not_allowed', problem, 422);
  }
  const kind = mastodonMediaKind(contentType);
  if (kind === null) {
    throw new MastodonError('media_not_allowed', 'Mastodon accepts a JPEG or PNG image or an MP4 or MOV video.', 422);
  }
  const productCap = kind === 'image' ? MAX_IMAGE_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
  const instanceCap = kind === 'image' ? limits.imageSizeLimit : limits.videoSizeLimit;
  return { kind, productCapBytes: productCap, effectiveLimitBytes: Math.min(productCap, instanceCap) };
}

export function mastodonAccountProviderId(host: string, accountId: string): string {
  return `${host}:${accountId}`;
}

export function mastodonIdempotencyKey(slotId: string, accountId: string): string {
  return createHash('sha256').update(`mastodon\u0000${slotId}\u0000${accountId}`, 'utf8').digest('hex');
}

function formBody(values: Record<string, string>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) params.set(key, value);
  return params.toString();
}

export async function registerMastodonApp(
  host: string,
  redirectUri: string,
  deps?: MastodonDeps,
): Promise<MastodonAppCredentials> {
  let website = 'https://post-engineer.com';
  try {
    website = new URL(redirectUri).origin;
  } catch {
    website = 'https://post-engineer.com';
  }
  const response = await pinnedRequest(
    host,
    '/api/v1/apps',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody({
        client_name: 'Post Engineer',
        redirect_uris: redirectUri,
        scopes: MASTODON_SCOPES,
        website,
      }),
      timeoutMs: API_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) {
    const error = responseError('/api/v1/apps', response, bodyText);
    if (response.status >= 400 && response.status < 500 && error.code !== 'rate_limited') {
      throw new MastodonError(
        'registration_disabled',
        'This Mastodon instance refused to register the Post Engineer app. App registration may be disabled on this server; ask its administrator or use an instance that allows registration.',
        400,
      );
    }
    throw error;
  }
  rejectHtmlSuccess('/api/v1/apps', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('not_mastodon', 'This URL did not behave like a Mastodon instance API.', 400);
  }
  const clientId = stringField(body, 'client_id');
  const clientSecret = stringField(body, 'client_secret');
  if (clientId === null || clientSecret === null) {
    throw new MastodonError('registration_disabled', 'The Mastodon instance did not return app credentials.', 400);
  }
  return { instance: host, clientId, clientSecret };
}

export function buildMastodonAuthorizeUrl(
  host: string,
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: MASTODON_SCOPES,
    state,
  });
  return `https://${host}/oauth/authorize?${params.toString()}`;
}

export async function exchangeMastodonCode(
  input: {
    host: string;
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  },
  deps?: MastodonDeps,
): Promise<{ accessToken: string; tokenType: string }> {
  const response = await pinnedRequest(
    input.host,
    '/oauth/token',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody({
        grant_type: 'authorization_code',
        code: input.code,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: input.redirectUri,
      }),
      timeoutMs: API_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) {
    const error = responseError('/oauth/token', response, bodyText);
    if (error.code === 'rate_limited' || error.code === 'transient') throw error;
    throw new MastodonError(
      'oauth_failed',
      'Mastodon did not authorize the connection. Try connecting again from your accounts page.',
      response.status,
      error.detail === undefined ? undefined : { detail: error.detail },
    );
  }
  rejectHtmlSuccess('/oauth/token', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('oauth_failed', 'Mastodon returned an invalid authorization response.', 400);
  }
  const accessToken = stringField(body, 'access_token');
  if (accessToken === null) {
    throw new MastodonError('oauth_failed', 'Mastodon returned no access token. Try connecting again.', 400);
  }
  const tokenType = stringField(body, 'token_type');
  return { accessToken, tokenType: tokenType === null ? 'Bearer' : tokenType };
}

function parseProfile(host: string, body: Record<string, unknown>): MastodonProfile {
  const id = stringField(body, 'id');
  const username = stringField(body, 'username');
  const acctRaw = stringField(body, 'acct');
  if (id === null || username === null || acctRaw === null) {
    throw new MastodonError('invalid_response', 'Mastodon returned an incomplete account profile.', 400);
  }
  const acct = acctRaw.includes('@') ? acctRaw : `${acctRaw}@${host}`;
  const displayName = stringField(body, 'display_name');
  return {
    id,
    username,
    acct,
    displayName: displayName === null ? username : displayName,
    avatar: stringField(body, 'avatar'),
  };
}

export async function verifyMastodonCredentials(
  host: string,
  accessToken: string,
  deps?: MastodonDeps,
): Promise<MastodonProfile> {
  const response = await pinnedRequest(
    host,
    '/api/v1/accounts/verify_credentials',
    {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      timeoutMs: API_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) throw responseError('/api/v1/accounts/verify_credentials', response, bodyText);
  rejectHtmlSuccess('/api/v1/accounts/verify_credentials', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('invalid_response', 'Mastodon returned an invalid account profile.', 400);
  }
  return parseProfile(host, body);
}

function filenameOf(name: string): string {
  const base = name.replace(/[^A-Za-z0-9._-]/g, '_');
  return base === '' || base === '.' || base === '..' ? 'media' : base;
}

export function multipartFileBody(
  boundary: string,
  file: { bytes: Uint8Array; filename: string; contentType: string },
): Buffer {
  const safeName = filenameOf(file.filename);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const bytes = Buffer.from(file.bytes);
  return Buffer.concat([head, bytes, tail]);
}

export interface UploadMastodonMediaInput {
  host: string;
  accessToken: string;
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

export async function uploadMastodonMedia(
  input: UploadMastodonMediaInput,
  deps?: MastodonDeps,
): Promise<{ id: string }> {
  const boundary = `----postengineer${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
  const body = multipartFileBody(boundary, {
    bytes: input.bytes,
    filename: input.filename,
    contentType: input.contentType,
  });
  const response = await pinnedRequest(
    input.host,
    '/api/v2/media',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body,
      timeoutMs: UPLOAD_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) throw responseError('/api/v2/media', response, bodyText);
  rejectHtmlSuccess('/api/v2/media', response, bodyText);
  const parsed = parseJsonBody(response, bodyText);
  if (!isRecord(parsed)) {
    throw new MastodonError('invalid_response', 'Mastodon returned an invalid media upload response.', 502);
  }
  const id = stringField(parsed, 'id');
  if (id === null) {
    throw new MastodonError('invalid_response', 'Mastodon returned no media id.', 502);
  }
  if (response.status === 200) return { id };
  if (response.status !== 202 && response.status !== 206) return { id };
  return await waitForMastodonMedia(input.host, input.accessToken, id, deps);
}

async function waitForMastodonMedia(
  host: string,
  accessToken: string,
  mediaId: string,
  rawDeps: MastodonDeps | undefined,
): Promise<{ id: string }> {
  const deps = depsOf(rawDeps);
  const timeoutMs = rawDeps?.mediaPollTimeoutMs ?? DEFAULT_MEDIA_POLL_TIMEOUT_MS;
  let intervalMs = rawDeps?.mediaPollIntervalMs ?? DEFAULT_MEDIA_POLL_INTERVAL_MS;
  const startedAt = deps.now();
  while (deps.now() - startedAt < timeoutMs) {
    await deps.sleep(intervalMs);
    if (deps.now() - startedAt >= timeoutMs) break;
    const response = await pinnedRequest(
      host,
      `/api/v1/media/${encodeURIComponent(mediaId)}`,
      {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        timeoutMs: API_TIMEOUT_MS,
        maxBytes: MAX_JSON_BYTES,
      },
      rawDeps,
    );
    const bodyText = await response.text();
    if (!response.ok) {
      if (response.status === 404) {
        throw new MastodonError('content_rejected', 'Mastodon rejected the uploaded media.', 422);
      }
      throw responseError(`/api/v1/media/${mediaId}`, response, bodyText);
    }
    rejectHtmlSuccess(`/api/v1/media/${mediaId}`, response, bodyText);
    if (response.status === 200) return { id: mediaId };
    if (response.status !== 202 && response.status !== 206) {
      const body = parseJsonBody(response, bodyText);
      if (isRecord(body) && stringField(body, 'url') !== null) return { id: mediaId };
    }
    intervalMs = Math.min(intervalMs * 2, MAX_MEDIA_POLL_INTERVAL_MS);
  }
  throw new MastodonError(
    'media_processing_timeout',
    'Mastodon is still processing the uploaded media. The post will be retried.',
    504,
  );
}

export interface CreateMastodonStatusInput {
  host: string;
  accessToken: string;
  status: string;
  mediaIds?: readonly string[];
  idempotencyKey: string;
}

export async function createMastodonStatus(
  input: CreateMastodonStatusInput,
  deps?: MastodonDeps,
): Promise<MastodonPublishedStatus> {
  const payload: Record<string, unknown> = {
    status: input.status,
    visibility: 'public',
  };
  if (input.mediaIds !== undefined && input.mediaIds.length > 0) {
    payload.media_ids = [...input.mediaIds];
  }
  let response: Response;
  try {
    response = await pinnedRequest(
      input.host,
      '/api/v1/statuses',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': input.idempotencyKey,
        },
        body: JSON.stringify(payload),
        timeoutMs: API_TIMEOUT_MS,
        maxBytes: MAX_JSON_BYTES,
      },
      deps,
    );
  } catch (error) {
    if (error instanceof MastodonError && error.code === 'transient' && error.timedOut) {
      throw new MastodonError(
        'publish_unknown',
        'Mastodon did not confirm whether this post was created. Check your Mastodon account before trying again; retrying will reuse the same idempotency key.',
        504,
      );
    }
    throw error;
  }
  const bodyText = await response.text();
  if (!response.ok) throw responseError('/api/v1/statuses', response, bodyText);
  rejectHtmlSuccess('/api/v1/statuses', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('publish_unknown', 'Mastodon returned an unreadable status response. Check your Mastodon account before retrying.', 502);
  }
  const id = stringField(body, 'id');
  if (id === null) {
    throw new MastodonError('publish_unknown', 'Mastodon returned a status without an id. Check your Mastodon account before retrying.', 502);
  }
  return {
    id,
    url: stringField(body, 'url'),
    uri: stringField(body, 'uri'),
  };
}
