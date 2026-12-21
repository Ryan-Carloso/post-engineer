import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';

import { requestPinned } from '@/lib/ssrf/pinned-request';
import type { PublicHostLookup } from '@/lib/ssrf/resolve-public-host';

export const GHOST_ACCEPT_VERSION = 'v6.0';
const GHOST_JWT_AUDIENCE = '/admin/';
export const GHOST_JWT_TTL_SECONDS = 300;
export const GHOST_JWT_CACHE_MS = 4 * 60 * 1000;
export const GHOST_REQUEST_TIMEOUT_MS = 15_000;
export const GHOST_UPLOAD_TIMEOUT_MS = 60_000;
export const GHOST_MAX_RESPONSE_BYTES = 2_000_000;
export const GHOST_MAX_REDIRECTS = 3;
export const GHOST_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

const GHOST_ADMIN_KEY_PATTERN = /^([0-9a-fA-F]{24}):([0-9a-fA-F]{64})$/;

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

function resolveGhostUrl(adminBase: string, rawUrl: string, protocols: string[]): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed === '') return null;
  let resolved: URL;
  try {
    resolved = new URL(trimmed, `${ghostPublicSiteUrl(adminBase)}/`);
  } catch {
    return null;
  }
  if (!protocols.includes(resolved.protocol)) return null;
  if (resolved.username !== '' || resolved.password !== '') return null;
  return resolved.toString();
}

export function resolveGhostImageUrl(adminBase: string, rawUrl: string): string | null {
  return resolveGhostUrl(adminBase, rawUrl, ['https:', 'http:']);
}

export function resolveGhostPostUrl(adminBase: string, rawUrl: string): string | null {
  return resolveGhostUrl(adminBase, rawUrl, ['https:']);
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
  for (const [entryKey, entry] of cache) {
    if (nowMs - entry.generatedAt >= GHOST_JWT_CACHE_MS) cache.delete(entryKey);
  }
  const token = createGhostJwt(key, nowMs);
  cache.set(cacheKey, { token, generatedAt: nowMs });
  return token;
}

export interface GhostFetchDeps {
  lookup: PublicHostLookup;
  request: typeof requestPinned;
  now: () => number;
  signal?: AbortSignal;
}

const defaultLookup: PublicHostLookup = (hostname, options) => dnsLookup(hostname, options);

const defaultDeps: GhostFetchDeps = {
  lookup: defaultLookup,
  request: requestPinned,
  now: () => Date.now(),
};

export function mergeDeps(overrides: Partial<GhostFetchDeps> | undefined): GhostFetchDeps {
  return {
    lookup: overrides?.lookup ?? defaultDeps.lookup,
    request: overrides?.request ?? defaultDeps.request,
    now: overrides?.now ?? defaultDeps.now,
    ...(overrides?.signal === undefined ? {} : { signal: overrides.signal }),
  };
}

export function isJsonContentType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const type = contentType.split(';')[0].trim().toLowerCase();
  return type === 'application/json' || type.endsWith('+json');
}

export function looksLikeHtml(contentType: string | null, text: string): boolean {
  if (contentType !== null) {
    const type = contentType.split(';')[0].trim().toLowerCase();
    if (type === 'text/html' || type === 'application/xhtml+xml') return true;
  }
  const start = text.trimStart().slice(0, 64).toLowerCase();
  return start.startsWith('<!doctype html') || start.startsWith('<html') || start.startsWith('<head') || start.startsWith('<body');
}

export function retryAfterSeconds(value: string | null, nowMs: number): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return seconds > 0 ? seconds : undefined;
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  const seconds = Math.ceil((date - nowMs) / 1000);
  return seconds > 0 ? seconds : undefined;
}
