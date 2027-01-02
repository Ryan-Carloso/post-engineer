import 'server-only';

import { DevtoError, TimeoutError, ValidationError } from '@/lib/errors';
import { OUTBOUND_UPLOAD_TIMEOUT_MS, outboundFetch } from '@/lib/outbound-fetch';
import { scrubSecretValues } from '@/lib/scrub-error-text';

const DEVTO_API_BASE = 'https://dev.to/api';
export const DEVTO_API_VERSION = 'application/vnd.forem.api-v1+json';
const DEVTO_ORIGIN = 'https://dev.to';
export const DEVTO_IMAGE_MAX_BYTES = 25 * 1024 * 1024;

const DEVTO_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;
const DEVTO_DETAIL_MAX_CHARS = 300;

const DEVTO_IMAGE_CONTENT_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/jpe',
  'image/pjpeg',
  'image/gif',
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/bmp',
  'image/x-bmp',
  'image/x-ms-bmp',
  'image/dng',
  'image/x-adobe-dng',
  'image/webp',
] as const;

const DEVTO_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'jpe', 'gif', 'png', 'ico', 'bmp', 'dng', 'webp']);

export interface DevtoUser {
  id: string;
  username: string;
  name: string;
  profileImage: string;
}

export interface DevtoArticleInput {
  apiKey: string;
  title: string;
  description: string;
  mainImageUrl?: string;
  signal?: AbortSignal;
}

export interface DevtoArticleResult {
  id: string;
  url: string;
  slug: string | null;
  canonicalUrl: string | null;
}

export interface DevtoImageInput {
  apiKey: string;
  file: Blob;
  filename: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export function parseRetryAfter(value: string | null, now: number = Date.now()): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, seconds) : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return undefined;
  return Math.max(0, Math.ceil((timestamp - now) / 1000));
}

function contentTypeOf(contentType: string): string {
  const semicolon = contentType.indexOf(';');
  const base = semicolon === -1 ? contentType : contentType.slice(0, semicolon);
  return base.trim().toLowerCase();
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot < 0 || dot === filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase();
}

export function supportedDevtoImageContentType(contentType: string, filename: string): string | null {
  const normalized = contentTypeOf(contentType);
  if ((DEVTO_IMAGE_CONTENT_TYPES as readonly string[]).includes(normalized)) return normalized;
  if (normalized === '' || normalized === 'application/octet-stream') {
    const extension = extensionOf(filename);
    if (!DEVTO_IMAGE_EXTENSIONS.has(extension)) return null;
    if (extension === 'jpg' || extension === 'jpeg' || extension === 'jpe') return 'image/jpeg';
    if (extension === 'ico') return 'image/x-icon';
    if (extension === 'bmp') return 'image/bmp';
    if (extension === 'dng') return 'image/x-adobe-dng';
    return `image/${extension}`;
  }
  return null;
}

export function validateDevtoImage(file: Blob, filename: string): string {
  if (file.size > DEVTO_IMAGE_MAX_BYTES) {
    throw new DevtoError('content_rejected', 'Image exceeds the Dev.to 25 MB limit.', 413);
  }
  const contentType = supportedDevtoImageContentType(file.type, filename);
  if (contentType === null) {
    throw new DevtoError(
      'content_rejected',
      'Dev.to accepts JPEG, GIF, PNG, ICO, BMP, DNG and WebP images.',
      415,
    );
  }
  return contentType;
}

function isTimeoutLike(error: unknown): boolean {
  if (error instanceof TimeoutError) return true;
  return error instanceof Error && error.name === 'TimeoutError';
}

function isAbortLike(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

type DevtoRequestKind = 'profile' | 'upload' | 'article' | 'stats';

function statusErrorCode(status: number, kind: DevtoRequestKind): DevtoError['code'] {
  if (status === 401 || status === 403) return 'invalid_credentials';
  if (status === 429) return 'rate_limited';
  if (status === 422 || status === 400) return kind === 'profile' ? 'invalid_credentials' : 'content_rejected';
  if (status === 408 || status >= 500) return kind === 'article' ? 'publish_unknown' : 'transient';
  if (status >= 400 && status < 500) return kind === 'profile' ? 'invalid_credentials' : 'content_rejected';
  return 'transient';
}

function statusMessage(status: number, kind: DevtoRequestKind): string {
  if (status === 401 || status === 403) return `Dev.to rejected the API key (${status}).`;
  if (status === 429) return `Dev.to rate limit reached (${status}).`;
  if (kind === 'upload') return `Dev.to image upload failed (${status}).`;
  if (kind === 'article') {
    return status === 408 || status >= 500
      ? `Dev.to did not confirm the article (${status}); it may have been created.`
      : `Dev.to rejected the article (${status}).`;
  }
  if (kind === 'stats') return `Dev.to article stats request failed (${status}).`;
  return `Dev.to profile request failed (${status}).`;
}

interface DevtoRequest {
  apiKey: string;
  path: string;
  method: 'GET' | 'POST';
  kind: DevtoRequestKind;
  body?: BodyInit;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  followRedirects: boolean;
}

function devtoHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Accept: DEVTO_API_VERSION,
    'api-key': apiKey,
    ...extra,
  };
}

function requestFailure(error: unknown, kind: DevtoRequestKind): DevtoError {
  if (error instanceof DevtoError) return error;
  if (isTimeoutLike(error) || isAbortLike(error)) {
    if (kind === 'article') {
      return new DevtoError(
        'publish_unknown',
        'Dev.to did not answer in time; the article may have been created.',
        504,
      );
    }
    return new DevtoError('transient', `Dev.to request did not complete (${kind}).`, 504);
  }
  return new DevtoError('transient', `Dev.to request failed (${kind}).`, 502);
}

async function fetchDevto(input: DevtoRequest): Promise<Response> {
  const method = input.method;
  const body = input.body;
  const canRedirect = input.followRedirects && method === 'GET';
  let currentUrl = `${DEVTO_API_BASE}${input.path}`;
  const currentHeaders = devtoHeaders(input.apiKey, input.headers);
  const timeoutMs = input.timeoutMs === undefined ? DEVTO_TIMEOUT_MS : input.timeoutMs;
  try {
    for (let redirects = 0; ; redirects += 1) {
      const init: RequestInit = { method, headers: currentHeaders, redirect: 'manual' };
      if (body !== undefined) init.body = body;
      if (input.signal !== undefined) init.signal = input.signal;
      const response = await outboundFetch(currentUrl, init, timeoutMs);
      if (!isRedirect(response.status)) return response;
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (!canRedirect || location === null || redirects >= MAX_REDIRECTS) {
        throw new DevtoError('invalid_response', 'Dev.to returned an unexpected redirect.', 502);
      }
      const target = new URL(location, currentUrl);
      if (target.origin !== DEVTO_ORIGIN) {
        throw new DevtoError('invalid_response', 'Dev.to redirected to an unexpected host.', 502);
      }
      currentUrl = target.toString();
    }
  } catch (error) {
    throw requestFailure(error, input.kind);
  }
}

function upstreamReason(text: string): string | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(body)) return null;
  const errors = Array.isArray(body.errors) ? body.errors : [];
  const listed = errors.filter((item): item is string => typeof item === 'string').join('; ');
  for (const candidate of [body.error, body.message, listed]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim();
  }
  return null;
}

async function failureDetail(response: Response, message: string, apiKey: string): Promise<string> {
  const reason = upstreamReason(await response.text().catch(() => ''));
  if (reason === null || reason.includes(apiKey)) return message;
  return `${message} ${scrubSecretValues(reason)}`.slice(0, DEVTO_DETAIL_MAX_CHARS);
}

async function parseDevtoResponse(
  response: Response,
  kind: DevtoRequestKind,
  apiKey: string,
): Promise<{ status: number; data: unknown }> {
  if (!response.ok) {
    const retryAfter = response.status === 429 ? parseRetryAfter(response.headers.get('retry-after')) : undefined;
    const code = statusErrorCode(response.status, kind);
    const message = statusMessage(response.status, kind);
    throw new DevtoError(code, message, response.status, retryAfter, await failureDetail(response, message, apiKey));
  }

  try {
    const text = await response.text();
    return { status: response.status, data: text === '' ? null : JSON.parse(text) };
  } catch {
    if (kind === 'article') {
      throw new DevtoError(
        'publish_unknown',
        'Dev.to returned an unreadable article response; the article may have been created.',
        502,
      );
    }
    throw new DevtoError('invalid_response', `Dev.to returned an unreadable response (${kind}).`, 502);
  }
}

async function requestDevto(input: DevtoRequest): Promise<{ status: number; data: unknown }> {
  const response = await fetchDevto(input);
  return parseDevtoResponse(response, input.kind, input.apiKey);
}

export async function getDevtoUser(apiKey: string, signal?: AbortSignal): Promise<DevtoUser> {
  const { data } = await requestDevto({
    apiKey,
    path: '/users/me',
    method: 'GET',
    kind: 'profile',
    followRedirects: true,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!isRecord(data)) {
    throw new DevtoError('invalid_response', 'Dev.to returned an invalid user profile.', 502);
  }
  const id = data.id;
  const username = data.username;
  const name = data.name;
  const profileImage = data.profile_image;
  if (
    typeof id !== 'number' ||
    !Number.isInteger(id) ||
    id <= 0 ||
    typeof username !== 'string' ||
    username.trim() === '' ||
    !(typeof name === 'string' || name === null || name === undefined) ||
    !(typeof profileImage === 'string' || profileImage === null || profileImage === undefined)
  ) {
    throw new DevtoError('invalid_response', 'Dev.to returned an invalid user profile.', 502);
  }
  return {
    id: String(id),
    username: username.trim(),
    name: typeof name === 'string' && name.trim() !== '' ? name.trim() : username.trim(),
    profileImage: typeof profileImage === 'string' ? profileImage : '',
  };
}

const DEVTO_STATS_PAGE_SIZE = 100;
const DEVTO_STATS_MAX_PAGES = 10;

export async function fetchDevtoArticleStats(apiKey: string, articleId: string): Promise<Record<string, unknown>> {
  for (let page = 1; page <= DEVTO_STATS_MAX_PAGES; page += 1) {
    const { data } = await requestDevto({
      apiKey,
      path: `/articles/me/published?page=${page}&per_page=${DEVTO_STATS_PAGE_SIZE}`,
      method: 'GET',
      kind: 'stats',
      followRedirects: true,
    });
    if (!Array.isArray(data)) {
      throw new DevtoError('invalid_response', 'Dev.to returned an invalid article list.', 502);
    }
    const article: unknown = data.find((entry: unknown) => isRecord(entry) && String(entry.id) === articleId);
    if (isRecord(article)) return article;
    if (data.length < DEVTO_STATS_PAGE_SIZE) break;
  }
  throw new DevtoError('invalid_response', 'Dev.to no longer lists this article.', 404);
}

export async function uploadDevtoImage(input: DevtoImageInput & { signal?: AbortSignal }): Promise<{ url: string }> {
  const contentType = validateDevtoImage(input.file, input.filename);
  const filename = input.filename.trim() === '' ? 'image' : input.filename;
  const form = new FormData();
  form.append('image', new Blob([input.file], { type: contentType }), filename);
  const { data } = await requestDevto({
    apiKey: input.apiKey,
    path: '/images',
    method: 'POST',
    kind: 'upload',
    body: form,
    timeoutMs: OUTBOUND_UPLOAD_TIMEOUT_MS,
    followRedirects: false,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!isRecord(data) || typeof data.url !== 'string' || data.url.trim() === '') {
    throw new DevtoError('invalid_response', 'Dev.to returned an invalid image upload response.', 502);
  }
  let parsed: URL;
  try {
    parsed = new URL(data.url);
  } catch {
    throw new DevtoError('invalid_response', 'Dev.to returned an invalid image URL.', 502);
  }
  if (parsed.protocol !== 'https:') {
    throw new DevtoError('invalid_response', 'Dev.to returned an invalid image URL.', 502);
  }
  return { url: parsed.toString() };
}

const MARKDOWN_ESCAPED = new Set([
  '\\',
  '`',
  '*',
  '_',
  '[',
  ']',
  '(',
  ')',
  '#',
  '+',
  '-',
  '.',
  '!',
  '|',
  '~',
  ':',
]);

function escapeMarkdownChar(char: string): string {
  if (char === '&') return '&amp;';
  if (char === '<') return '&lt;';
  if (char === '>') return '&gt;';
  if (char === '{') return '&#123;';
  if (char === '}') return '&#125;';
  if (MARKDOWN_ESCAPED.has(char)) return `\\${char}`;
  return char;
}

function escapeMarkdownLine(line: string): string {
  let output = '';
  for (const char of line) output += escapeMarkdownChar(char);
  return output;
}

export function buildDevtoBodyMarkdown(description: string): string {
  const normalized = description.replace(/\r\n?/g, '\n').trim();
  if (normalized === '') return '';
  return normalized
    .split(/\n[ \t]*\n+/)
    .map((block) =>
      block
        .split('\n')
        .map((line) => escapeMarkdownLine(line.trim()))
        .join('\n'),
    )
    .map((block) => block.trim())
    .filter((block) => block !== '')
    .join('\n\n');
}

export async function createDevtoArticle(input: DevtoArticleInput): Promise<DevtoArticleResult> {
  const title = input.title.trim();
  if (title === '') throw new ValidationError('A title is required for Dev.to.', 'title');
  const bodyMarkdown = buildDevtoBodyMarkdown(input.description);
  if (bodyMarkdown === '') throw new ValidationError('A description is required for Dev.to.', 'description');
  const article: Record<string, unknown> = {
    title,
    body_markdown: bodyMarkdown,
    published: true,
  };
  if (input.mainImageUrl !== undefined && input.mainImageUrl !== '') {
    article.main_image = input.mainImageUrl;
  }
  const { data } = await requestDevto({
    apiKey: input.apiKey,
    path: '/articles',
    method: 'POST',
    kind: 'article',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ article }),
    followRedirects: false,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!isRecord(data)) {
    throw new DevtoError(
      'publish_unknown',
      'Dev.to returned an unreadable article response; the article may have been created.',
      502,
    );
  }
  const id = data.id;
  const url = data.url;
  let parsed: URL | null = null;
  if (typeof url === 'string' && url !== '') {
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
  }
  if (
    typeof id !== 'number' ||
    !Number.isInteger(id) ||
    id <= 0 ||
    parsed === null ||
    parsed.protocol !== 'https:'
  ) {
    throw new DevtoError(
      'publish_unknown',
      'Dev.to returned an invalid article response; the article may have been created.',
      502,
    );
  }
  return {
    id: String(id),
    url: parsed.toString(),
    slug: typeof data.slug === 'string' ? data.slug : null,
    canonicalUrl: typeof data.canonical_url === 'string' ? data.canonical_url : null,
  };
}
