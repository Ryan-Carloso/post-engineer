import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 512 * 1024;
const TARGET_EDGE_PX = 256;
const FETCH_TIMEOUT_MS = 2500;
const MAX_REDIRECTS = 2;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

const ALLOWED_IMAGE_HOST_SUFFIXES = [
  'ggpht.com',
  'googleusercontent.com',
  'ytimg.com',
  'cdninstagram.com',
  'fbcdn.net',
  'fbsbx.com',
  'bsky.app',
  'licdn.com',
  'pinimg.com',
  'fanvue.com',
  'supabase.co',
  'r2.dev',
  'r2.cloudflarestorage.com',
  'post-engineer.com',
];

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);

export interface LoadedImage {
  data: string;
  mimeType: string;
  bytes: number;
}

export interface LoadImageOptions {
  baseUrl?: string;
}

interface CacheEntry {
  expiresAt: number;
  image: LoadedImage;
}

const cache = new Map<string, CacheEntry>();

export function clearImageCache(): void {
  cache.clear();
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '');
}

function baseUrlOf(value: string | undefined): URL | null {
  if (value === undefined) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function hostAllowed(host: string, base: URL | null): boolean {
  if (base !== null && host === normalizeHost(base.hostname)) return true;
  return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function resolveHttpUrl(raw: string, base: URL | null): URL | null {
  let url: URL;
  try {
    url = base === null ? new URL(raw) : new URL(raw, base);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  const host = normalizeHost(url.hostname);
  const sameLocalOrigin =
    url.protocol === 'http:' &&
    base !== null &&
    base.protocol === 'http:' &&
    host === normalizeHost(base.hostname) &&
    url.port === base.port;
  if (sameLocalOrigin) return url;
  if (isIP(host) !== 0) return null;
  return url.protocol === 'https:' && hostAllowed(host, base) ? url : null;
}

function decodeDataUrl(raw: string): Buffer | null {
  const match = /^data:image\/(?:png|jpe?g|webp|gif);base64,([a-z0-9+/=\s]+)$/i.exec(raw);
  if (match === null) return null;
  const buffer = Buffer.from(match[1].replace(/\s/g, ''), 'base64');
  if (buffer.length === 0 || buffer.length > MAX_SOURCE_BYTES) return null;
  return buffer;
}

async function readBounded(response: Response): Promise<Buffer | null> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && Number(contentLength) > MAX_SOURCE_BYTES) return null;
  if (response.body === null) return null;
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_SOURCE_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return total === 0 ? null : Buffer.concat(chunks, total);
}

async function fetchBytes(initial: URL, base: URL | null): Promise<Buffer | null> {
  let current = initial;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        accept: 'image/*',
        'user-agent': 'Mozilla/5.0 (compatible; PostEngineer/1.0; +https://post-engineer.com)',
      },
      signal,
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location === null) return null;
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return null;
      }
      const validated = resolveHttpUrl(next.toString(), base);
      if (validated === null) return null;
      current = validated;
      continue;
    }
    if (!response.ok) return null;
    return readBounded(response);
  }
  return null;
}

async function toJpeg(buffer: Buffer): Promise<LoadedImage | null> {
  try {
    const { default: sharp } = await import('sharp');
    const metadata = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 }).metadata();
    if (metadata.format === undefined || !ALLOWED_FORMATS.has(metadata.format)) return null;
    const output = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: TARGET_EDGE_PX, height: TARGET_EDGE_PX, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    if (output.length === 0 || output.length > MAX_OUTPUT_BYTES) return null;
    return { data: output.toString('base64'), mimeType: 'image/jpeg', bytes: output.length };
  } catch {
    return null;
  }
}

function cacheGet(key: string): LoadedImage | null {
  const entry = cache.get(key);
  if (entry === undefined) return null;
  if (entry.expiresAt > Date.now()) return entry.image;
  cache.delete(key);
  return null;
}

function cacheSet(key: string, image: LoadedImage): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, image });
}

export async function loadImage(rawUrl: string, options: LoadImageOptions = {}): Promise<LoadedImage | null> {
  const raw = text(rawUrl);
  if (raw === null) return null;
  if (raw.toLowerCase().startsWith('data:')) {
    const key = `data:${createHash('sha256').update(raw).digest('hex')}`;
    const cached = cacheGet(key);
    if (cached !== null) return cached;
    const buffer = decodeDataUrl(raw);
    if (buffer === null) return null;
    const image = await toJpeg(buffer);
    if (image === null) return null;
    cacheSet(key, image);
    return image;
  }
  const base = baseUrlOf(options.baseUrl);
  const url = resolveHttpUrl(raw, base);
  if (url === null) return null;
  const key = url.toString();
  const cached = cacheGet(key);
  if (cached !== null) return cached;
  const buffer = await fetchBytes(url, base).catch(() => null);
  if (buffer === null) return null;
  const image = await toJpeg(buffer);
  if (image === null) return null;
  cacheSet(key, image);
  return image;
}
