import 'server-only';

import { logger } from '@/lib/logger';
import { R2_MEDIA_BUCKET, presignR2Get, r2Config, r2ObjectUrl } from '@/lib/storage/r2';

export const PUBLISH_MEDIA_BUCKET = R2_MEDIA_BUCKET;
const PUBLISH_MEDIA_PREFIX = 'publish-media';
export const PUBLISH_MEDIA_URL_TTL_SECONDS = 3600;
export const PUBLISH_MEDIA_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const PUT_TIMEOUT_MS = 120_000;
const LIST_DELETE_TIMEOUT_MS = 15_000;

const MEDIA_PATH = /^[a-z]+\/\d+_[0-9a-f]{8}\.[a-z0-9]+$/;
const ARCHIVE_PATH = /^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/final-1\.mp4$/;
const PROVIDER = /^[a-z]+$/;
const CONTENTS_BLOCK = /<Contents>([\s\S]*?)<\/Contents>/g;
const KEY_TAG = /<Key>([^<]*)<\/Key>/;
const LAST_MODIFIED_TAG = /<LastModified>([^<]*)<\/LastModified>/;

export interface PublishMediaDeps {
  fetch: typeof fetch;
  now: () => number;
}

const defaultDeps: PublishMediaDeps = { fetch: (input, init) => fetch(input, init), now: () => Date.now() };

export async function uploadPublishMedia(
  buffer: Buffer,
  path: string,
  contentType: string,
  deps: PublishMediaDeps = defaultDeps,
): Promise<string> {
  if (!MEDIA_PATH.test(path)) {
    throw new Error(`Invalid publish media path: ${path}`);
  }
  const { client, bucketUrl } = r2Config();
  const url = r2ObjectUrl(bucketUrl, `${PUBLISH_MEDIA_PREFIX}/${path}`);

  const put = await client.sign(url, {
    method: 'PUT',
    body: new Uint8Array(buffer),
    headers: { 'Content-Type': contentType, 'Content-Length': String(buffer.byteLength) },
  });
  const response = await deps.fetch(put, { signal: AbortSignal.timeout(PUT_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`Failed to upload media to R2: HTTP ${response.status}`);
  }

  return presignR2Get(`${PUBLISH_MEDIA_PREFIX}/${path}`, PUBLISH_MEDIA_URL_TTL_SECONDS);
}

export async function deletePublishMedia(path: string, deps: PublishMediaDeps = defaultDeps): Promise<void> {
  if (!MEDIA_PATH.test(path)) {
    throw new Error(`Invalid publish media path: ${path}`);
  }
  const { client, bucketUrl } = r2Config();
  const del = await client.sign(r2ObjectUrl(bucketUrl, `${PUBLISH_MEDIA_PREFIX}/${path}`), { method: 'DELETE' });
  const response = await deps.fetch(del, { signal: AbortSignal.timeout(LIST_DELETE_TIMEOUT_MS) });
  if (!response.ok) {
    logger.warn('Publish media delete failed', { metadata: { path, status: response.status } });
  }
}

export async function presignPublishMedia(objectKey: string): Promise<string> {
  if (!ARCHIVE_PATH.test(objectKey)) {
    throw new Error(`Invalid video storage path: ${objectKey}`);
  }
  return presignR2Get(objectKey, PUBLISH_MEDIA_URL_TTL_SECONDS);
}

interface ListedObject {
  key: string;
  lastModified: number;
}

function parseListing(xml: string): ListedObject[] {
  const objects: ListedObject[] = [];
  for (const block of xml.matchAll(CONTENTS_BLOCK)) {
    const key = KEY_TAG.exec(block[1])?.[1];
    const lastModified = LAST_MODIFIED_TAG.exec(block[1])?.[1];
    if (key === undefined || lastModified === undefined) continue;
    objects.push({ key, lastModified: Date.parse(lastModified) });
  }
  return objects;
}

export async function cleanupPublishMedia(provider: string, deps: PublishMediaDeps = defaultDeps): Promise<number> {
  try {
    if (!PROVIDER.test(provider)) {
      throw new Error(`Invalid publish media provider: ${provider}`);
    }
    const { client, bucketUrl } = r2Config();
    const prefix = `${PUBLISH_MEDIA_PREFIX}/${provider}/`;
    const list = await client.sign(
      `${bucketUrl}?list-type=2&max-keys=1000&prefix=${encodeURIComponent(prefix)}`,
      { method: 'GET' },
    );
    const listResponse = await deps.fetch(list, { signal: AbortSignal.timeout(LIST_DELETE_TIMEOUT_MS) });
    if (!listResponse.ok) {
      logger.warn('Publish media cleanup: failed to list objects', {
        metadata: { provider, status: listResponse.status },
      });
      return 0;
    }

    const cutoff = deps.now() - PUBLISH_MEDIA_MAX_AGE_MS;
    const stale = parseListing(await listResponse.text()).filter(
      (object) =>
        object.key.startsWith(prefix) &&
        MEDIA_PATH.test(object.key.slice(PUBLISH_MEDIA_PREFIX.length + 1)) &&
        !Number.isNaN(object.lastModified) &&
        object.lastModified < cutoff,
    );

    let removed = 0;
    for (const object of stale) {
      const del = await client.sign(r2ObjectUrl(bucketUrl, object.key), { method: 'DELETE' });
      const response = await deps.fetch(del, { signal: AbortSignal.timeout(LIST_DELETE_TIMEOUT_MS) });
      if (!response.ok) {
        logger.warn('Publish media cleanup: failed to delete object', {
          metadata: { provider, key: object.key, status: response.status },
        });
        continue;
      }
      removed += 1;
    }
    if (removed > 0) {
      logger.info('Publish media cleanup completed', { metadata: { provider, removed } });
    }
    return removed;
  } catch (error) {
    logger.warn('Publish media cleanup: unexpected error', {
      metadata: { provider, error: error instanceof Error ? error.message : String(error) },
    });
    return 0;
  }
}
