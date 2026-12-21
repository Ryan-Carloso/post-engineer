import 'server-only';

import crypto from 'node:crypto';

import { GhostError } from '@/lib/errors';
import {
  GHOST_IMAGE_MAX_BYTES,
  GHOST_UPLOAD_TIMEOUT_MS,
  mergeDeps,
  resolveGhostImageUrl,
  resolveGhostPostUrl,
  type GhostAdminKey,
  type GhostFetchDeps,
} from '@/lib/ghost-core';
import { requestAuthorizedJson } from '@/lib/ghost-transport';

export {
  GHOST_ACCEPT_VERSION,
  GHOST_JWT_CACHE_MS,
  GHOST_JWT_TTL_SECONDS,
  createGhostJwt,
  ghostApiUrl,
  ghostJwtFor,
  ghostPublicSiteUrl,
  normalizeGhostAdminUrl,
  parseGhostAdminKey,
  resolveGhostImageUrl,
  resolveGhostPostUrl,
} from '@/lib/ghost-core';
export type { GhostAdminKey, GhostFetchDeps } from '@/lib/ghost-core';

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

function extractGhostImageUrl(payload: Record<string, unknown>): unknown {
  if (Array.isArray(payload.images) && payload.images.length > 0 && isRecord(payload.images[0])) {
    return payload.images[0].url;
  }
  if (typeof payload.url === 'string') return payload.url;
  return undefined;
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
  const rawUrl = extractGhostImageUrl(payload);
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

function buildGhostPost(input: GhostPostInput): Record<string, unknown> {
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
  return post;
}

function ghostPostFailure(error: GhostError): GhostError {
  if (error.code === 'timeout') {
    return new GhostError('publish_unknown', 'Ghost post creation outcome is unknown.', error.statusCode);
  }
  if (error.code === 'transient' && (error.requestSent || error.statusCode >= 500)) {
    return new GhostError('publish_unknown', 'Ghost post creation outcome is unknown.', error.statusCode);
  }
  if (error.code === 'invalid_response' && error.statusCode >= 200 && error.statusCode < 300) {
    return new GhostError('publish_unknown', 'Ghost post creation outcome is unknown.', error.statusCode);
  }
  return error;
}

async function requestGhostPost(
  adminBase: string,
  key: GhostAdminKey,
  post: Record<string, unknown>,
  deps: GhostFetchDeps,
): Promise<unknown> {
  try {
    return await requestAuthorizedJson(
      adminBase,
      key,
      'POST',
      'posts/?source=html',
      {
        body: JSON.stringify({ posts: [post] }),
        contentType: 'application/json',
      },
      deps,
    );
  } catch (error) {
    if (error instanceof GhostError) throw ghostPostFailure(error);
    throw error;
  }
}

function parseGhostPublishedPost(payload: unknown, adminBase: string): GhostPublishedPost {
  if (!isRecord(payload) || !Array.isArray(payload.posts) || payload.posts.length === 0 || !isRecord(payload.posts[0])) {
    throw new GhostError('publish_unknown', 'Ghost post creation returned an invalid response.', 200);
  }
  const created = payload.posts[0];
  const id = typeof created.id === 'string' ? created.id.trim() : '';
  const rawUrl = typeof created.url === 'string' ? created.url.trim() : '';
  if (id === '' || rawUrl === '') {
    throw new GhostError('publish_unknown', 'Ghost post creation response is missing the post id or URL.', 200);
  }
  const url = resolveGhostPostUrl(adminBase, rawUrl);
  if (url === null) {
    throw new GhostError('publish_unknown', 'Ghost post creation returned an unusable URL.', 200);
  }
  return { id, url };
}

export async function publishGhostPost(
  adminBase: string,
  key: GhostAdminKey,
  input: GhostPostInput,
  deps?: Partial<GhostFetchDeps>,
): Promise<GhostPublishedPost> {
  const post = buildGhostPost(input);
  const resolvedDeps = mergeDeps(deps);
  const payload = await requestGhostPost(adminBase, key, post, resolvedDeps);
  return parseGhostPublishedPost(payload, adminBase);
}
