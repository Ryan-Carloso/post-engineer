import 'server-only';

import crypto from 'crypto';
import { MAX_IMAGE_UPLOAD_BYTES, resolveStoredPublishMedia, sniffPublishMedia } from '@/lib/upload/publish-media-file';
import { deletePublishMedia, uploadPublishMedia } from '@/lib/upload/publish-media';
import { isSocialProvider, providerMaxMediaItems } from '@/lib/contracts/providers';
import { logger } from '@/lib/logger';

function maxExtraImages(provider: string): number {
  if (!isSocialProvider(provider)) return 0;
  return Math.max(0, providerMaxMediaItems(provider) - 1);
}

export type ExtraImageUrls = { ok: true; urls: string[] } | { ok: false; error: string };

async function storedExtraUrls(formData: FormData, provider: string, ownerUserId: string): Promise<ExtraImageUrls | null> {
  const storedPaths = formData
    .getAll('storedMediaPaths')
    .filter((entry): entry is string => typeof entry === 'string' && entry !== '');
  if (storedPaths.length === 0) return null;
  const paths = storedPaths.slice(0, maxExtraImages(provider));
  const buckets = formData.getAll('storedMediaBuckets').slice(0, maxExtraImages(provider));
  if (paths.length !== buckets.length) {
    return { ok: false, error: 'storedMediaPaths and storedMediaBuckets must be sent together' };
  }
  const urls: string[] = [];
  for (const [index, path] of paths.entries()) {
    const resolved = await resolveStoredPublishMedia(
      { path, bucket: buckets[index] ?? null, kind: 'image' },
      ownerUserId,
    );
    if (resolved === null) return { ok: false, error: 'storedMediaPaths entries must be stored media' };
    if (!resolved.ok) return { ok: false, error: resolved.error };
    if (resolved.kind !== 'image') return { ok: false, error: 'Carousel posts accept images only' };
    urls.push(resolved.url);
  }
  return { ok: true, urls };
}

export function hasExtraMedia(formData: FormData, mediaField: string): boolean {
  const storedPaths = formData.getAll('storedMediaPaths').filter((entry) => typeof entry === 'string' && entry !== '');
  if (storedPaths.length > 0) return true;
  return formData.getAll(mediaField).filter((entry): entry is File => entry instanceof File).length > 1;
}

export type CarouselUrls = { ok: true; urls: string[] | undefined } | { ok: false; error: string };

export async function stageCarouselUrls(
  formData: FormData,
  provider: string,
  ownerUserId: string,
  mediaField: string,
  primaryUrl: string,
  enabled: boolean,
): Promise<CarouselUrls> {
  if (!enabled) return { ok: true, urls: undefined };
  const extras = await stageExtraImageUrls(formData, provider, ownerUserId, mediaField);
  if (!extras.ok) return extras;
  return { ok: true, urls: extras.urls.length > 0 ? [primaryUrl, ...extras.urls] : undefined };
}

export async function stageExtraImageUrls(
  formData: FormData,
  provider: string,
  ownerUserId: string,
  mediaField: string,
): Promise<ExtraImageUrls> {
  const stored = await storedExtraUrls(formData, provider, ownerUserId);
  if (stored !== null) return stored;
  const files = formData
    .getAll(mediaField)
    .filter((entry): entry is File => entry instanceof File)
    .slice(1, 1 + maxExtraImages(provider));
  const urls: string[] = [];
  const paths: string[] = [];
  const cleanup = async (): Promise<void> => {
    for (const path of paths) {
      try {
        await deletePublishMedia(path);
      } catch (error) {
        logger.warn('carousel extra cleanup failed', {
          metadata: { path, error: error instanceof Error ? error.message : String(error) },
        });
      }
    }
  };
  const fail = async (error: string): Promise<ExtraImageUrls> => {
    await cleanup();
    return { ok: false, error };
  };
  try {
    for (const file of files) {
      const media = sniffPublishMedia(Buffer.from(await file.arrayBuffer()), file.type);
      if (media === null || media.kind !== 'image') {
        return fail('Carousel posts accept JPEG or PNG images only');
      }
      if (media.buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
        return fail(`Image exceeds the ${MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024)} MB limit`);
      }
      const storagePath = `${provider}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${media.extension}`;
      urls.push(await uploadPublishMedia(media.buffer, storagePath, media.contentType));
      paths.push(storagePath);
    }
  } catch (error) {
    await cleanup();
    throw error;
  }
  return { ok: true, urls };
}
