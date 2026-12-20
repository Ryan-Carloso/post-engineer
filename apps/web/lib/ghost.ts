import 'server-only';

import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';

import { GhostError } from '@/lib/errors';
import { requestPinned } from '@/lib/ssrf/pinned-request';
import { resolvePublicHost, type PublicHostLookup } from '@/lib/ssrf/resolve-public-host';

export const GHOST_ACCEPT_VERSION = 'v6.0';
const GHOST_JWT_AUDIENCE = '/admin/';
export const GHOST_JWT_TTL_SECONDS = 300;
export const GHOST_JWT_CACHE_MS = 4 * 60 * 1000;
const GHOST_REQUEST_TIMEOUT_MS = 15_000;
const GHOST_UPLOAD_TIMEOUT_MS = 60_000;
const GHOST_MAX_RESPONSE_BYTES = 2_000_000;
const GHOST_MAX_REDIRECTS = 3;

const GHOST_ADMIN_KEY_PATTERN = /^([0-9a-fA-F]{24}):([0-9a-fA-F]{64})$/;
const GHOST_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

export interface GhostAdminKey {
  readonly id: string;
  readonly secretHex: string;
}

export function parseGhostAdminKey(value: string): GhostAdminKey | null {
  const match = GHOST_ADMIN_KEY_PATTERN.exec(value.trim());
  if (!match) return null;
  return { id: match[1], secretHex: match[2] };
}

export function normalizeGhostAdminUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '' || /\s/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.search !== '' || parsed.hash !== '') return null;
  if (parsed.port !== '') return null;
  if (parsed.hostname === '') return null;

  const segments = parsed.pathname.split('/').filter((segment) => segment !== '');
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || segment.includes('\\')) return null;
  }
  const ghostIndex = segments.findIndex((segment) => segment.toLowerCase() === 'ghost');
  const baseSegments = ghostIndex === -1
    ? [...segments, 'ghost']
    : [...segments.slice(0, ghostIndex), 'ghost'];
  return `${parsed.origin}/${baseSegments.join('/')}`;
}

export function ghostPublicSiteUrl(adminBase: string): string {
  const suffix = '/ghost';
  return adminBase.endsWith(suffix) ? adminBase.slice(0, -suffix.length) : adminBase;
}

export function ghostApiUrl(adminBase: string, path: string): string {
  const clean = path.replace(/^\/+/, '');
  return `${adminBase}/api/admin/${clean}`;
}

export function resolveGhostImageUrl(adminBase: string, rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed === '') return null;
  let resolved: URL;
  try {
    resolved = new URL(trimmed, `${ghostPublicSiteUrl(adminBase)}/`);
  } catch {
    return null;
  }
  if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
  if (resolved.username !== '' || resolved.password !== '') return null;
  return resolved.toString();
}

function base64Url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

export function createGhostJwt(key: GhostAdminKey, nowMs: number = Date.now()): string {
  const iat = Math.floor(nowMs / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: key.id }));
  const payload = base64Url(JSON.stringify({ iat, exp: iat + GHOST_JWT_TTL_SECONDS, aud: GHOST_JWT_AUDIENCE }));
  const signingInput = `${header}.${payload}`;
  const secret = Buffer.from(key.secretHex, 'hex');
  const signature = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}

interface CachedGhostJwt {
  token: string;
  generatedAt: number;
}

const ghostJwtCacheStore = globalThis as unknown as { __ghostJwtCache?: Map<string, CachedGhostJwt> };
const ghostJwtCache = (): Map<string, CachedGhostJwt> => {
  if (ghostJwtCacheStore.__ghostJwtCache === undefined) ghostJwtCacheStore.__ghostJwtCache = new Map();
  return ghostJwtCacheStore.__ghostJwtCache;
};

function jwtCacheKey(key: GhostAdminKey): string {
  return crypto.createHash('sha256').update(`${key.id}:${key.secretHex}`).digest('hex');
}

export function ghostJwtFor(key: GhostAdminKey, nowMs: number, forceNew = false): string {
  const cache = ghostJwtCache();
  const cacheKey = jwtCacheKey(key);
  const existing = cache.get(cacheKey);
  if (!forceNew && existing !== undefined && nowMs - existing.generatedAt < GHOST_JWT_CACHE_MS) {
    return existing.token;
  }
  const token = createGhostJwt(key, nowMs);
  cache.set(cacheKey, { token, generatedAt: nowMs });
  return token;
}

export interface GhostFetchDeps {
  lookup: PublicHostLookup;
  request: typeof requestPinned;
  now: () => number;
}

const defaultLookup: PublicHostLookup = (hostname, options) => dnsLookup(hostname, options);

const defaultDeps: GhostFetchDeps = {
  lookup: defaultLookup,
  request: requestPinned,
  now: () => Date.now(),
};

function mergeDeps(overrides: Partial<GhostFetchDeps> | undefined): GhostFetchDeps {
  return {
    lookup: overrides?.lookup ?? defaultDeps.lookup,
    request: overrides?.request ?? defaultDeps.request,
    now: overrides?.now ?? defaultDeps.now,
  };
}

function isJsonContentType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const type = contentType.split(';')[0].trim().toLowerCase();
  return type === 'application/json' || type.endsWith('+json');
}

function looksLikeHtml(contentType: string | null, text: string): boolean {
  if (contentType !== null) {
    const type = contentType.split(';')[0].trim().toLowerCase();
    if (type === 'text/html' || type === 'application/xhtml+xml') return true;
  }
  const start = text.trimStart().slice(0, 64).toLowerCase();
  return start.startsWith('<!doctype html') || start.startsWith('<html') || start.startsWith('<head') || start.startsWith('<body');
}

function retryAfterSeconds(value: string | null): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(1, Math.ceil((date - Date.now()) / 1000));
}

interface RawGhostResponse {
  status: number;
  headers: Headers;
  text: string;
}

async function sendPinned(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  options: { timeoutMs: number; maxBytes: number },
  deps: GhostFetchDeps,
): Promise<RawGhostResponse> {
  let currentUrl = url;
  let redirects = 0;
  const originalOrigin = new URL(url).origin;
  while (true) {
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
    const resolved = await resolvePublicHost(parsed.hostname, deps.lookup);
    if (!resolved.ok) {
      if (resolved.reason === 'not-public') {
        throw new GhostError('url_not_allowed', 'Ghost Admin API host is not a public address.');
      }
      throw new GhostError('transient', 'Ghost Admin API host could not be resolved.');
    }
    let response: Response;
    try {
      response = await deps.request(parsed.toString(), resolved.addresses, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        timeoutMs: options.timeoutMs,
        maxBytes: options.maxBytes,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('timeout') || (error instanceof Error && error.name === 'TimeoutError')) {
        throw new GhostError('timeout', 'Ghost Admin API request timed out.');
      }
      throw new GhostError('transient', 'Ghost Admin API request failed.');
    }
    if (response.status >= 300 && response.status < 400) {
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
      currentUrl = next.toString();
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

function classifyFailure(response: RawGhostResponse): GhostError {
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
  if (response.status === 429) {
    return new GhostError(
      'rate_limited',
      'Ghost rate limited the request.',
      429,
      retryAfterSeconds(response.headers.get('retry-after')),
    );
  }
  if (response.status >= 500) {
    return new GhostError('transient', 'Ghost Admin API is temporarily unavailable.', response.status);
  }
  return new GhostError('invalid_response', `Ghost Admin API returned status ${response.status}.`, response.status);
}

async function requestAuthorizedJson(
  adminBase: string,
  key: GhostAdminKey,
  method: 'GET' | 'POST',
  path: string,
  options: { body?: string | Uint8Array; contentType?: string; timeoutMs?: number; maxBytes?: number },
  deps: GhostFetchDeps,
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? GHOST_REQUEST_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? GHOST_MAX_RESPONSE_BYTES;
  const headersFor = (jwt: string): Record<string, string> => ({
    Accept: 'application/json',
    'Accept-Version': GHOST_ACCEPT_VERSION,
    Authorization: `Ghost ${jwt}`,
    ...(options.contentType === undefined ? {} : { 'Content-Type': options.contentType }),
  });

  let jwt = ghostJwtFor(key, deps.now(), false);
  let response = await sendPinned(ghostApiUrl(adminBase, path), method, headersFor(jwt), options.body, { timeoutMs, maxBytes }, deps);
  if (response.status === 401 && !isHtmlFailure(response)) {
    jwt = ghostJwtFor(key, deps.now(), true);
    response = await sendPinned(ghostApiUrl(adminBase, path), method, headersFor(jwt), options.body, { timeoutMs, maxBytes }, deps);
    if (response.status === 401 && !isHtmlFailure(response)) {
      throw new GhostError('unauthorized', 'Ghost Admin API rejected the credentials.', 401);
    }
  }
  if (response.status < 200 || response.status >= 300) {
    throw classifyFailure(response);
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface GhostSiteInfo {
  title: string;
  url: string;
  icon?: string;
}

function parseGhostSite(payload: unknown, adminBase: string): GhostSiteInfo {
  if (!isRecord(payload)) {
    throw new GhostError('invalid_response', 'Ghost site response is not an object.');
  }
  const site = isRecord(payload.site) ? payload.site : payload;
  const title = typeof site.title === 'string' ? site.title.trim() : '';
  const rawUrl = typeof site.url === 'string' ? site.url.trim() : '';
  if (title === '' || rawUrl === '') {
    throw new GhostError('invalid_response', 'Ghost site response is missing site identity.');
  }
  let siteUrl: URL;
  try {
    siteUrl = new URL(rawUrl);
  } catch {
    throw new GhostError('invalid_response', 'Ghost site response has an invalid site URL.');
  }
  if (siteUrl.protocol !== 'https:' && siteUrl.protocol !== 'http:') {
    throw new GhostError('invalid_response', 'Ghost site response has an invalid site URL.');
  }
  const icon = typeof site.icon === 'string' && site.icon.trim() !== ''
    ? resolveGhostImageUrl(adminBase, site.icon) ?? undefined
    : undefined;
  return { title, url: siteUrl.toString(), ...(icon === undefined ? {} : { icon }) };
}

export async function fetchGhostSite(
  adminBase: string,
  key: GhostAdminKey,
  deps?: Partial<GhostFetchDeps>,
): Promise<GhostSiteInfo> {
  const resolvedDeps = mergeDeps(deps);
  const payload = await requestAuthorizedJson(adminBase, key, 'GET', 'site/', {}, resolvedDeps);
  return parseGhostSite(payload, adminBase);
}

export interface GhostImageInput {
  data: Uint8Array;
  filename: string;
  contentType: 'image/jpeg' | 'image/png';
}

function buildMultipartImage(input: GhostImageInput): { body: Buffer; contentType: string } {
  const boundary = `----postEngineerGhost${crypto.randomBytes(12).toString('hex')}`;
  const safeFilename = input.filename.replace(/["\r\n\\]/g, '_');
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${safeFilename}"\r\n` +
      `Content-Type: ${input.contentType}\r\n\r\n`,
    'utf8',
  );
  const mid = Buffer.from(
    `\r\n--${boundary}\r\n` +
      `Content-Disposition: form-data; name="purpose"\r\n\r\n` +
      `image\r\n` +
      `--${boundary}--\r\n`,
    'utf8',
  );
  return {
    body: Buffer.concat([head, Buffer.from(input.data), mid]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

export async function uploadGhostImage(
  adminBase: string,
  key: GhostAdminKey,
  input: GhostImageInput,
  deps?: Partial<GhostFetchDeps>,
): Promise<string> {
  if (input.data.byteLength === 0) {
    throw new GhostError('content_rejected', 'Ghost image upload is empty.', 400);
  }
  if (input.data.byteLength > GHOST_IMAGE_MAX_BYTES) {
    throw new GhostError('too_large', 'Ghost image exceeds the 8 MB limit.', 413);
  }
  const resolvedDeps = mergeDeps(deps);
  const multipart = buildMultipartImage(input);
  const payload = await requestAuthorizedJson(
    adminBase,
    key,
    'POST',
    'images/upload/',
    {
      body: multipart.body,
      contentType: multipart.contentType,
      timeoutMs: GHOST_UPLOAD_TIMEOUT_MS,
    },
    resolvedDeps,
  );
  if (!isRecord(payload)) {
    throw new GhostError('invalid_response', 'Ghost image upload returned an invalid response.');
  }
  let rawUrl: unknown;
  if (Array.isArray(payload.images) && payload.images.length > 0 && isRecord(payload.images[0])) {
    rawUrl = payload.images[0].url;
  } else if (typeof payload.url === 'string') {
    rawUrl = payload.url;
  }
  if (typeof rawUrl !== 'string') {
    throw new GhostError('invalid_response', 'Ghost image upload did not return a URL.');
  }
  const absolute = resolveGhostImageUrl(adminBase, rawUrl);
  if (absolute === null) {
    throw new GhostError('invalid_response', 'Ghost image upload returned an unusable URL.');
  }
  return absolute;
}

function escapeGhostHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildGhostPostHtml(description: string): string {
  const cleaned = Array.from(description.replace(/\r\n?/g, '\n'))
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code === 9 || code === 10 || (code >= 32 && code !== 127);
    })
    .join('')
    .trim();
  if (cleaned === '') return '';
  const blocks = cleaned.split(/\n[ \t]*\n+/);
  const paragraphs: string[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    if (lines.length === 0) continue;
    paragraphs.push(`<p>${lines.map(escapeGhostHtml).join('<br>')}</p>`);
  }
  return paragraphs.join('\n');
}

export interface GhostPostInput {
  title: string;
  html: string;
  featureImage?: string;
}

export interface GhostPublishedPost {
  id: string;
  url: string;
}

export async function publishGhostPost(
  adminBase: string,
  key: GhostAdminKey,
  input: GhostPostInput,
  deps?: Partial<GhostFetchDeps>,
): Promise<GhostPublishedPost> {
  const title = input.title.trim();
  if (title === '') {
    throw new GhostError('content_rejected', 'Ghost posts require a title.', 400);
  }
  if (input.html.trim() === '') {
    throw new GhostError('content_rejected', 'Ghost posts require HTML content.', 400);
  }
  const post: Record<string, unknown> = {
    title,
    html: input.html,
    status: 'published',
    visibility: 'public',
  };
  if (input.featureImage !== undefined && input.featureImage !== '') {
    post.feature_image = input.featureImage;
  }
  const resolvedDeps = mergeDeps(deps);
  let payload: unknown;
  try {
    payload = await requestAuthorizedJson(
      adminBase,
      key,
      'POST',
      'posts/?source=html',
      {
        body: JSON.stringify({ posts: [post] }),
        contentType: 'application/json',
      },
      resolvedDeps,
    );
  } catch (error) {
    if (error instanceof GhostError) {
      if (error.code === 'timeout' || (error.code === 'invalid_response' && error.statusCode >= 200 && error.statusCode < 300)) {
        throw new GhostError('publish_unknown', 'Ghost post creation outcome is unknown.', error.statusCode);
      }
      throw error;
    }
    throw error;
  }
  if (!isRecord(payload) || !Array.isArray(payload.posts) || payload.posts.length === 0 || !isRecord(payload.posts[0])) {
    throw new GhostError('publish_unknown', 'Ghost post creation returned an invalid response.', 200);
  }
  const created = payload.posts[0];
  const id = typeof created.id === 'string' ? created.id.trim() : '';
  const rawUrl = typeof created.url === 'string' ? created.url.trim() : '';
  if (id === '' || rawUrl === '') {
    throw new GhostError('publish_unknown', 'Ghost post creation response is missing the post id or URL.', 200);
  }
  const url = resolveGhostImageUrl(adminBase, rawUrl);
  if (url === null) {
    throw new GhostError('publish_unknown', 'Ghost post creation returned an unusable URL.', 200);
  }
  return { id, url };
}

