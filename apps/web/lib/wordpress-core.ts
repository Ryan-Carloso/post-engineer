import { lookup as dnsLookup } from 'node:dns/promises';

import type { MediaKind } from '@/lib/contracts/providers';
import { WordpressError, type WordpressErrorOptions } from '@/lib/errors';
import { dropHtmlBlocks } from '@/lib/html-blocks';
import {
  RESPONSE_OVERFLOW_HEADER,
  requestPinned,
  type PinnedRequestOptions,
} from '@/lib/ssrf/pinned-request';
import type { PublicHostLookup } from '@/lib/ssrf/resolve-public-host';

const WORDPRESS_API_REL = 'https://api.w.org/';
const WORDPRESS_JSON_TIMEOUT_MS = 20_000;
const WORDPRESS_UPLOAD_TIMEOUT_MS = 5 * 60_000;
const WORDPRESS_DISCOVERY_TIMEOUT_MS = 15_000;
export const WORDPRESS_MAX_REDIRECTS = 5;
export const WORDPRESS_JSON_MAX_BYTES = 1_000_000;
export const WORDPRESS_FRONT_MAX_BYTES = 512_000;
const WORDPRESS_DETAIL_MAX_CHARS = 300;
export const WORDPRESS_USER_AGENT = 'PostEngineer/1.0 (+https://post-engineer.com)';
export const WORDPRESS_URL_MAX_LENGTH = 2048;

type WordpressRequest = (
  url: string,
  addresses: readonly string[],
  options: PinnedRequestOptions,
) => Promise<Response>;

export type WordpressErrorContext = 'credential' | 'site' | 'media' | 'post';

export interface WordpressDeps {
  lookup?: PublicHostLookup;
  request?: WordpressRequest;
  timeoutMs?: number;
  uploadTimeoutMs?: number;
  discoveryTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface ResolvedDeps {
  lookup: PublicHostLookup;
  request: WordpressRequest;
  timeoutMs: number;
  uploadTimeoutMs: number;
  discoveryTimeoutMs: number;
  signal?: AbortSignal;
}

function defaultLookup(hostname: string): Promise<ReadonlyArray<{ address: string }>> {
  return dnsLookup(hostname, { all: true });
}

export function resolveDeps(deps: WordpressDeps | undefined): ResolvedDeps {
  return {
    lookup: deps?.lookup ?? defaultLookup,
    request: deps?.request ?? requestPinned,
    timeoutMs: deps?.timeoutMs ?? WORDPRESS_JSON_TIMEOUT_MS,
    uploadTimeoutMs: deps?.uploadTimeoutMs ?? WORDPRESS_UPLOAD_TIMEOUT_MS,
    discoveryTimeoutMs: deps?.discoveryTimeoutMs ?? WORDPRESS_DISCOVERY_TIMEOUT_MS,
    ...(deps?.signal === undefined ? {} : { signal: deps.signal }),
  };
}

export interface WordpressRestRoot {
  siteBase: string;
  restUrl: string;
  queryMode: boolean;
}

export interface WordpressSiteInfo {
  siteBase: string;
  siteUrl: string;
  home: string;
  siteName: string | null;
}

export interface WordpressUserInfo {
  id: string;
  username: string;
  name: string;
  avatar?: string;
}

export interface WordpressConnectionInfo {
  restRoot: WordpressRestRoot;
  siteUrl: string;
  home: string;
  siteName: string | null;
  providerAccountId: string;
  userId: string;
  username: string;
  name: string;
  avatar?: string;
}

export interface WordpressAccountLimits {
  maxUploadBytes?: number;
  allowedMediaKinds?: readonly MediaKind[];
}

export interface WordpressMediaInput {
  kind: MediaKind;
  contentType: string;
  sizeBytes: number;
  accountMetadata?: Record<string, unknown> | null;
}

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

export function invalidUrl(message = 'Enter a valid WordPress site URL.'): WordpressError {
  return new WordpressError('invalid_url', message);
}

export function stringIdOf(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  return '';
}

export function normalizeWordpressSiteUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') throw invalidUrl('WordPress site URL is required.');
  if (trimmed.length > WORDPRESS_URL_MAX_LENGTH) throw invalidUrl('WordPress site URL is too long.');
  const withScheme = SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw invalidUrl();
  }
  if (parsed.protocol === 'http:') {
    throw new WordpressError(
      'insecure_url',
      'WordPress requires HTTPS. Use an https:// site URL (Application Passwords cannot be sent over HTTP).',
    );
  }
  if (parsed.protocol !== 'https:') throw invalidUrl();
  if (parsed.username !== '' || parsed.password !== '') {
    throw invalidUrl('The WordPress site URL must not include a username or password.');
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw invalidUrl('Enter only the WordPress site URL, without query parameters or fragments.');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new WordpressError('port_blocked', 'WordPress sites must use the standard HTTPS port (443).');
  }
  const path = stripTrailingSlashes(parsed.pathname);
  return `${parsed.origin}${path}`;
}

export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end -= 1;
  return value.slice(0, end);
}

function wordpressPathOf(siteBase: string): string {
  return stripTrailingSlashes(new URL(siteBase).pathname);
}

export function wordpressProviderAccountId(siteBase: string, userId: string | number): string {
  const base = normalizeWordpressSiteUrl(siteBase);
  const id = String(userId).trim();
  if (id === '') throw invalidUrl('WordPress user id is required.');
  return `${base}:${id}`;
}

export function wordpressAuthHeader(username: string, applicationPassword: string): string {
  const cleanUser = username.trim();
  const cleanPassword = applicationPassword.replace(/\s+/g, '');
  const encoded = Buffer.from(`${cleanUser}:${cleanPassword}`, 'utf8').toString('base64');
  return `Basic ${encoded}`;
}

export function sameOrigin(left: string, right: string): boolean {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
}

interface LinkEntry {
  url: string;
  rel: string | null;
}

function relCaptureOf(match: RegExpExecArray): string {
  if (match[1] !== undefined) return match[1];
  if (match[2] !== undefined) return match[2];
  return '';
}

export function parseLinkHeader(value: string): LinkEntry[] {
  const entries: LinkEntry[] = [];
  for (const part of value.split(/,(?=\s*<)/)) {
    const match = /^\s*<([^>]*)>(.*)$/.exec(part);
    if (match === null) continue;
    const params = match[2] === undefined ? '' : match[2];
    const relMatch = /(?:^|;)\s*rel\s*=\s*(?:"([^"]*)"|([^;\s,]+))/i.exec(params);
    const rel = relMatch === null ? null : relCaptureOf(relMatch).trim();
    entries.push({ url: match[1], rel });
  }
  return entries;
}

export function restRootFromLink(siteBase: string, linkValue: string, responseUrl: string): WordpressRestRoot | null {
  const apiLinks = parseLinkHeader(linkValue).filter(
    (entry) => entry.rel !== null && entry.rel.split(/\s+/).some((token) => token === WORDPRESS_API_REL),
  );
  if (apiLinks.length === 0) return null;
  const chosen = apiLinks[0];
  let candidate: URL;
  try {
    candidate = new URL(chosen.url, responseUrl);
  } catch {
    throw new WordpressError(
      'invalid_rest_link',
      'The site returned an invalid WordPress REST API link. Check the site URL and try again.',
    );
  }
  if (candidate.protocol !== 'https:') {
    throw new WordpressError(
      'insecure_url',
      'The site advertised a REST API over HTTP. WordPress requires HTTPS.',
    );
  }
  if (candidate.username !== '' || candidate.password !== '') {
    throw new WordpressError(
      'invalid_rest_link',
      'The site returned an unsafe WordPress REST API link. Check the site URL and try again.',
    );
  }
  if (!sameOrigin(candidate.toString(), siteBase)) {
    throw new WordpressError(
      'cross_origin_redirect',
      'The site advertised a WordPress REST API on another domain. Use the URL of the WordPress installation itself (or adjust the Link header).',
    );
  }
  const basePath = wordpressPathOf(siteBase);
  if (basePath !== '' && !candidate.pathname.startsWith(`${basePath}/`) && candidate.pathname !== basePath) {
    throw new WordpressError(
      'invalid_rest_link',
      'The site advertised a WordPress REST API outside the configured site path. Check the site URL.',
    );
  }
  candidate.search = '';
  candidate.hash = '';
  const restUrl = candidate.toString().endsWith('/') ? candidate.toString() : `${candidate.toString()}/`;
  return { siteBase, restUrl, queryMode: false };
}

export function queryRoot(siteBase: string): WordpressRestRoot {
  return { siteBase, restUrl: `${siteBase}/`, queryMode: true };
}

export function endpointUrl(restRoot: WordpressRestRoot, path: string, query: Record<string, string> = {}): string {
  const cleanPath = path.replace(/^\/+/, '');
  const url = restRoot.queryMode
    ? new URL(restRoot.restUrl)
    : new URL(`${restRoot.restUrl}${cleanPath}`);
  if (restRoot.queryMode) url.searchParams.set('rest_route', `/${cleanPath}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.toString();
}

export function isHtmlResponse(response: Response, bodyText: string): boolean {
  const rawContentType = response.headers.get('content-type');
  const contentType = rawContentType === null ? '' : rawContentType;
  if (contentType.toLowerCase().includes('text/html')) return true;
  const head = bodyText.trimStart().slice(0, 64).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head') || head.startsWith('<body');
}

function stripHtmlTags(value: string): string {
  let out = '';
  let inTag = false;
  for (const char of value) {
    if (char === '<') {
      inTag = true;
      out += ' ';
      continue;
    }
    if (char === '>') {
      inTag = false;
      continue;
    }
    if (!inTag) out += char;
  }
  return out;
}

function stripHtmlToText(value: string): string {
  return stripHtmlTags(dropHtmlBlocks(value, ['script', 'style'])).replace(/\s+/g, ' ').trim();
}

function truncateDetail(value: string): string {
  const clean = stripHtmlToText(value);
  if (clean.length <= WORDPRESS_DETAIL_MAX_CHARS) return clean;
  return `${clean.slice(0, WORDPRESS_DETAIL_MAX_CHARS - 1)}…`;
}

function retryAfterSeconds(response: Response): number | undefined {
  const raw = response.headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

interface WordpressErrorBody {
  code?: string;
  message?: string;
}

function parseErrorBody(text: string): WordpressErrorBody {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const record = parsed as Record<string, unknown>;
    return {
      ...(typeof record.code === 'string' ? { code: record.code } : {}),
      ...(typeof record.message === 'string' ? { message: record.message } : {}),
    };
  } catch {
    return {};
  }
}

function httpFailureOptions(
  response: Response,
  bodyText: string,
  html: boolean,
  context: WordpressErrorContext,
): { detail: string | undefined; options: WordpressErrorOptions } {
  const body = parseErrorBody(bodyText);
  let rawDetail = bodyText;
  if (html) {
    rawDetail = '';
  } else if (body.message !== undefined) {
    rawDetail = body.message;
  }
  const detail = rawDetail.trim() === '' ? undefined : truncateDetail(rawDetail);
  const providerCode = html || body.code === undefined ? undefined : body.code.slice(0, 80);
  const retryAfter = retryAfterSeconds(response);
  const ambiguous = (context === 'post' || context === 'media') && (response.status === 408 || response.status >= 500);
  return {
    detail,
    options: {
      statusCode: response.status,
      ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter }),
      ...(providerCode === undefined ? {} : { providerCode }),
      ...(detail === undefined ? {} : { detail }),
      ...(ambiguous ? { ambiguous: true } : {}),
    },
  };
}

function serverFailure(
  context: WordpressErrorContext,
  html: boolean,
  bodyText: string,
  detail: string | undefined,
  options: WordpressErrorOptions,
): WordpressError {
  if (context === 'media') {
    let mediaLimitText = '';
    if (html) {
      mediaLimitText = stripHtmlToText(bodyText);
    } else if (detail !== undefined) {
      mediaLimitText = detail;
    }
    if (
      /upload_max_filesize|post_max_size|too large|exceeds|maximum upload|file size|allowed size/i.test(
        mediaLimitText,
      )
    ) {
      return new WordpressError(
        'media_rejected',
        'The site rejected the media upload because of its size or type. Use a smaller image (up to 8 MB) or video (up to 200 MB), or increase the site upload limit.',
        { ...options, ambiguous: false },
      );
    }
  }
  return new WordpressError(
    'server_error',
    'The WordPress site reported a server error. The publish will be retried.',
    options,
  );
}

function rejectionFailure(
  status: number,
  context: WordpressErrorContext,
  html: boolean,
  bodyText: string,
  detail: string | undefined,
  options: WordpressErrorOptions,
): WordpressError {
  if (status === 403) {
    return new WordpressError(
      'permission_denied',
      context === 'credential'
        ? 'WordPress refused access to the REST API. The user may lack permission, or a security plugin is blocking Application Passwords/REST.'
        : 'The WordPress user does not have permission for this action. Check that the user can publish posts and upload media.',
      options,
    );
  }
  if (status === 404 || status === 405) {
    return new WordpressError(
      'rest_disabled',
      'The WordPress REST API was not found at this site. Check the site URL and that the REST API is enabled (not blocked by a plugin or security rule).',
      options,
    );
  }
  if (status === 413) {
    if (context === 'media') {
      return new WordpressError(
        'media_rejected',
        'The site refused the file as too large. Use a smaller image (up to 8 MB) or video (up to 200 MB), or increase the site upload limit.',
        options,
      );
    }
    return new WordpressError(
      'content_rejected',
      'WordPress rejected the post because it is too large for this site. Shorten the content or increase the site upload limit.',
      options,
    );
  }
  if (status === 429) {
    return new WordpressError(
      'rate_limited',
      'WordPress is rate limiting requests. The publish will be retried.',
      options,
    );
  }
  if (status === 408 || status >= 500) {
    return serverFailure(context, html, bodyText, detail, options);
  }
  if (status === 400 || status === 422) {
    return new WordpressError(
      context === 'media' ? 'media_rejected' : 'content_rejected',
      context === 'media'
        ? 'WordPress rejected the media file. Check its format and size.'
        : 'WordPress rejected the post content. Check the title and content and try again.',
      options,
    );
  }
  if (html) {
    return new WordpressError(
      'rest_disabled',
      'The site returned an HTML page instead of the WordPress REST API. Check the site URL and whether a security plugin or WAF is blocking the REST API.',
      options,
    );
  }
  return new WordpressError(
    'invalid_response',
    `WordPress returned an unexpected response (${status}). Check the site URL and REST API configuration.`,
    options,
  );
}

export function mapHttpFailure(
  response: Response,
  bodyText: string,
  context: WordpressErrorContext,
): WordpressError {
  const status = response.status;
  const html = isHtmlResponse(response, bodyText);
  const { detail, options } = httpFailureOptions(response, bodyText, html, context);
  if (status === 401) {
    return new WordpressError(
      'invalid_credential',
      'WordPress rejected the username or Application Password. Check the credentials (remove spaces from the password) and try again.',
      options,
    );
  }
  if (
    status === 413 &&
    context === 'post' &&
    response.headers.get(RESPONSE_OVERFLOW_HEADER) === '1'
  ) {
    return new WordpressError(
      'invalid_response',
      'WordPress returned a response that was too large to read. The post may still have been created; check WordPress before retrying.',
      { ...options, ambiguous: true },
    );
  }
  return rejectionFailure(status, context, html, bodyText, detail, options);
}
