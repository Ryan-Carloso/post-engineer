import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/contracts/upload-types';
import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { isMediaKind, type MediaKind } from '@/lib/contracts/providers';
import { WordpressError } from '@/lib/errors';
import {
  WORDPRESS_JSON_MAX_BYTES,
  endpointUrl,
  resolveDeps,
  stringIdOf,
  wordpressAuthHeader,
  type WordpressAccountLimits,
  type WordpressDeps,
  type WordpressMediaInput,
  type WordpressRestRoot,
} from '@/lib/wordpress-core';
import { expectJsonObject, pinnedWordpressFetch } from '@/lib/wordpress-http';

export {
  normalizeWordpressSiteUrl,
  parseLinkHeader,
  wordpressAuthHeader,
  wordpressProviderAccountId,
} from '@/lib/wordpress-core';
export type {
  WordpressAccountLimits,
  WordpressConnectionInfo,
  WordpressDeps,
  WordpressMediaInput,
  WordpressRestRoot,
} from '@/lib/wordpress-core';
export {
  checkWordpressCredential,
  discoverWordpressRestRoot,
  fetchWordpressSiteInfo,
  testWordpressConnection,
  wordpressRestEndpoint,
} from '@/lib/wordpress-http';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function wordpressParagraphsToHtml(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (normalized === '') return '';
  return normalized
    .split(/\n\s*\n+/)
    .map((block) => block.trim())
    .filter((block) => block !== '')
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

export function wordpressImageHtml(sourceUrl: string, alt?: string): string {
  const altAttr = alt === undefined || alt.trim() === '' ? '' : ` alt="${escapeHtml(alt)}"`;
  return `<figure class="wp-block-image"><img src="${escapeHtml(sourceUrl)}"${altAttr} /></figure>`;
}

export function wordpressVideoEmbedHtml(sourceUrl: string): string {
  return `<figure class="wp-block-video"><video controls src="${escapeHtml(sourceUrl)}"></video></figure>`;
}

export function wordpressPostContentHtml(input: {
  description: string;
  mediaKind: MediaKind;
  mediaUrl?: string | null;
  imageAlt?: string | null;
}): string {
  const paragraphs = wordpressParagraphsToHtml(input.description);
  const mediaUrl =
    input.mediaUrl === undefined || input.mediaUrl === null || input.mediaUrl === ''
      ? null
      : input.mediaUrl;
  if (input.mediaKind === 'image') {
    const image = mediaUrl === null ? '' : wordpressImageHtml(mediaUrl, input.imageAlt ?? undefined);
    return [paragraphs, image].filter((part) => part !== '').join('\n');
  }
  const video = mediaUrl === null ? '' : wordpressVideoEmbedHtml(mediaUrl);
  return [paragraphs, video].filter((part) => part !== '').join('\n');
}

const WORDPRESS_IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;
const WORDPRESS_VIDEO_TYPES = ['video/mp4', 'video/quicktime'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveByteLimit(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.floor(value);
}

function mediaKindsOf(value: unknown): MediaKind[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const kinds = value.filter((kind): kind is MediaKind => isMediaKind(kind));
  return kinds.length > 0 ? [...new Set(kinds)] : undefined;
}

export function parseWordpressAccountLimits(metadata: unknown): WordpressAccountLimits {
  if (!isRecord(metadata)) return {};
  const nested = isRecord(metadata.limits) ? metadata.limits : null;
  const maxUploadBytes =
    positiveByteLimit(nested?.maxUploadBytes) ??
    positiveByteLimit(nested?.max_upload_bytes) ??
    positiveByteLimit(metadata.maxUploadBytes) ??
    positiveByteLimit(metadata.max_upload_bytes);
  const allowedMediaKinds =
    mediaKindsOf(nested?.allowedMediaKinds) ??
    mediaKindsOf(nested?.allowed_media_kinds) ??
    mediaKindsOf(metadata.allowedMediaKinds) ??
    mediaKindsOf(metadata.allowed_media_kinds);
  return {
    ...(maxUploadBytes === undefined ? {} : { maxUploadBytes }),
    ...(allowedMediaKinds === undefined ? {} : { allowedMediaKinds }),
  };
}

export function productMediaLimitBytes(kind: MediaKind): number {
  return kind === 'image' ? MAX_IMAGE_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
}

export function wordpressMediaIssue(input: WordpressMediaInput): string | null {
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    return 'media: WordPress media size could not be determined';
  }
  const limits = parseWordpressAccountLimits(input.accountMetadata);
  if (limits.allowedMediaKinds !== undefined && !limits.allowedMediaKinds.includes(input.kind)) {
    return `media: this WordPress site only accepts ${limits.allowedMediaKinds.join(' or ')} media`;
  }
  if (input.kind === 'image') {
    if (!(WORDPRESS_IMAGE_TYPES as readonly string[]).includes(input.contentType)) {
      return 'media: WordPress images must be JPEG or PNG';
    }
    const ceiling = Math.min(MAX_IMAGE_UPLOAD_BYTES, limits.maxUploadBytes ?? MAX_IMAGE_UPLOAD_BYTES);
    if (input.sizeBytes > ceiling) {
      const limitMb = Math.min(ceiling, MAX_IMAGE_UPLOAD_BYTES) / (1024 * 1024);
      return `media: image exceeds the WordPress upload limit of ${Number.isInteger(limitMb) ? limitMb : limitMb.toFixed(1)} MB`;
    }
    return null;
  }
  if (!(WORDPRESS_VIDEO_TYPES as readonly string[]).includes(input.contentType)) {
    return 'media: WordPress videos must be MP4 or MOV';
  }
  const ceiling = Math.min(MAX_VIDEO_UPLOAD_BYTES, limits.maxUploadBytes ?? MAX_VIDEO_UPLOAD_BYTES);
  if (input.sizeBytes > ceiling) {
    const limitMb = Math.min(ceiling, MAX_VIDEO_UPLOAD_BYTES) / (1024 * 1024);
    return `media: video exceeds the WordPress upload limit of ${Number.isInteger(limitMb) ? limitMb : limitMb.toFixed(1)} MB`;
  }
  return null;
}

function fallbackExtension(contentType: string): string {
  switch (contentType) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'video/quicktime':
      return 'mov';
    default:
      return 'mp4';
  }
}

function filenameForMedia(filenameRaw: string, kind: MediaKind, contentType: string): string {
  const fallbackExt = fallbackExtension(contentType);
  const parts = filenameRaw.split(/[\\/]/);
  const last = parts[parts.length - 1];
  const base = last === undefined ? '' : last;
  const safe = base.replace(/["\r\n\0]/g, '').trim();
  if (safe === '') return `media.${fallbackExt}`;
  return /\.[a-z0-9]{2,5}$/i.test(safe) ? safe : `${safe}.${fallbackExt}`;
}

function multipartBody(input: {
  field: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
  altText?: string;
}): { body: Buffer; contentType: string; disposition: string } {
  const boundary = `----PostEngineerWordpress${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const safeFilename = input.filename.replace(/["\r\n]/g, '');
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${input.field}"; filename="${safeFilename}"\r\n` +
      `Content-Type: ${input.contentType}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const parts: Buffer[] = [];
  if (input.altText !== undefined && input.altText !== '') {
    parts.push(
      Buffer.from(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="alt_text"\r\n\r\n` +
          `${input.altText}\r\n`,
        'utf8',
      ),
    );
  }
  parts.push(head, Buffer.from(input.bytes), tail);
  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
    disposition: `attachment; filename="${safeFilename}"`,
  };
}

export interface WordpressUploadedMedia {
  id: string;
  sourceUrl: string;
  mediaType: 'image' | 'file';
}

export async function uploadWordpressMedia(input: {
  restRoot: WordpressRestRoot;
  username: string;
  applicationPassword: string;
  bytes: Uint8Array;
  contentType: string;
  kind: MediaKind;
  filename?: string;
  altText?: string;
  deps?: WordpressDeps;
}): Promise<WordpressUploadedMedia> {
  const resolvedDeps = resolveDeps(input.deps);
  const filename = filenameForMedia(input.filename === undefined ? '' : input.filename, input.kind, input.contentType);
  const multipart = multipartBody({
    field: 'file',
    filename,
    contentType: input.contentType,
    bytes: input.bytes,
    ...(input.kind === 'image' && input.altText !== undefined && input.altText !== ''
      ? { altText: input.altText }
      : {}),
  });
  const url = endpointUrl(input.restRoot, 'wp/v2/media');
  const result = await pinnedWordpressFetch(
    url,
    {
      method: 'POST',
      headers: {
        authorization: wordpressAuthHeader(input.username, input.applicationPassword),
        'content-type': multipart.contentType,
        'content-disposition': multipart.disposition,
      },
      body: multipart.body,
      timeoutMs: resolvedDeps.uploadTimeoutMs,
      maxBytes: WORDPRESS_JSON_MAX_BYTES,
    },
    resolvedDeps,
    'media',
  );
  const body = await expectJsonObject(result, 'media');
  const id = stringIdOf(body.id);
  const sourceUrl = typeof body.source_url === 'string' ? body.source_url : '';
  if (id === '' || sourceUrl === '') {
    throw new WordpressError(
      'invalid_response',
      'WordPress uploaded the media but did not return its id and URL.',
      { statusCode: 200 },
    );
  }
  return {
    id,
    sourceUrl,
    mediaType: input.kind === 'image' ? 'image' : 'file',
  };
}

export interface WordpressCreatedPost {
  id: string;
  link: string;
}

export async function createWordpressPost(input: {
  restRoot: WordpressRestRoot;
  username: string;
  applicationPassword: string;
  title: string;
  content: string;
  featuredMediaId?: string;
  deps?: WordpressDeps;
}): Promise<WordpressCreatedPost> {
  const resolvedDeps = resolveDeps(input.deps);
  const title = input.title.trim();
  if (title === '') {
    throw new WordpressError('content_rejected', 'title: WordPress publish requires a non-empty title');
  }
  const payload: Record<string, unknown> = {
    title,
    content: input.content,
    status: 'publish',
  };
  if (input.featuredMediaId !== undefined && input.featuredMediaId !== '') {
    const numeric = Number(input.featuredMediaId);
    payload.featured_media = Number.isInteger(numeric) && numeric > 0 ? numeric : input.featuredMediaId;
  }
  const url = endpointUrl(input.restRoot, 'wp/v2/posts');
  const result = await pinnedWordpressFetch(
    url,
    {
      method: 'POST',
      headers: {
        authorization: wordpressAuthHeader(input.username, input.applicationPassword),
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      maxBytes: WORDPRESS_JSON_MAX_BYTES,
    },
    resolvedDeps,
    'post',
  );
  const body = await expectJsonObject(result, 'post');
  const id = stringIdOf(body.id);
  const link = typeof body.link === 'string' ? body.link : '';
  if (id === '' || link === '') {
    throw new WordpressError(
      'invalid_response',
      'WordPress did not return the published post id and link.',
      { statusCode: 200, ambiguous: true },
    );
  }
  return { id, link };
}

export function wordpressErrorStatus(error: WordpressError): number {
  if (error.statusCode >= 400 && error.statusCode <= 599) return error.statusCode;
  if (error.code === 'timeout') return 504;
  if (error.code === 'invalid_credential') return 401;
  if (error.code === 'permission_denied') return 403;
  if (error.code === 'rest_disabled') return 404;
  if (error.code === 'rate_limited') return 429;
  if (error.code === 'invalid_url' || error.code === 'insecure_url' || error.code === 'unsafe_host' || error.code === 'port_blocked') return 400;
  return 502;
}
