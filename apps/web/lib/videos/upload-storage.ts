import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logger } from '@/lib/logger';
import { R2NotConfiguredError, presignR2Get } from '@/lib/storage/r2';
import { deleteR2Object, getR2Object, headR2Object, presignR2Put, readR2ObjectStart } from '@/lib/storage/r2-objects';
import { signMediaReadUrl } from '@/lib/storage/media-store';
import { MediaOverLimitError, readToMediaFile } from '@/lib/storage/media-file';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { cachedSignedUrl, effectiveMinRemainingMs } from '@/lib/signed-url-cache';
import { createLegacyVideoUploadStorage, type LegacyVideoUploadStorage } from '@/lib/videos/legacy-upload-storage';
import {
  UPLOAD_HEADER_BYTES,
  VideoUploadError,
  tooLarge,
  type VideoUploadStorage,
} from '@/lib/videos/signed-upload';

const STORAGE_NOT_CONFIGURED_CODE = 'STORAGE_NOT_CONFIGURED';
const STORAGE_FAILED_CODE = 'VIDEO_UPLOAD_STORAGE_FAILED';

function uploadStorageError(error: unknown): VideoUploadError {
  if (error instanceof VideoUploadError) return error;
  if (error instanceof R2NotConfiguredError) {
    return new VideoUploadError('Media storage is not configured on this server.', 503, STORAGE_NOT_CONFIGURED_CODE);
  }
  if (error instanceof MediaOverLimitError) return tooLarge('video/mp4');
  logger.error('[video-upload-storage] storage request failed', error);
  return new VideoUploadError('Media storage is unavailable. Try again.', 502, STORAGE_FAILED_CODE);
}

async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw uploadStorageError(error);
  }
}

function legacyStorage(client?: SupabaseClient): LegacyVideoUploadStorage {
  return createLegacyVideoUploadStorage(() => client ?? createSupabaseServiceClient());
}

export function createVideoUploadStorage(client?: SupabaseClient): VideoUploadStorage {
  const legacy = legacyStorage(client);
  return {
    createSignedUploadUrl: (path, contentType, ttlMs) =>
      guarded(async () => {
        const signedUrl = await presignR2Put(path, contentType, Math.ceil(ttlMs / 1000));
        return { signedUrl, token: new URL(signedUrl).searchParams.get('X-Amz-Signature') ?? '' };
      }),
    inspect: (path) =>
      guarded(async () => {
        const head = await headR2Object(path);
        if (head === null) return legacy.inspect(path);
        if (head.sizeBytes === 0) return { sizeBytes: 0, header: Buffer.alloc(0) };
        const header = await readR2ObjectStart(path, UPLOAD_HEADER_BYTES);
        return header === null ? null : { sizeBytes: head.sizeBytes, header };
      }),
    inspectRanged: (path) =>
      guarded(async () => {
        const head = await headR2Object(path);
        if (head === null) return legacy.inspectRanged ? legacy.inspectRanged(path) : legacy.inspect(path);
        if (head.sizeBytes === 0) return { sizeBytes: 0, header: Buffer.alloc(0) };
        const header = await readR2ObjectStart(path, UPLOAD_HEADER_BYTES);
        return header === null ? null : { sizeBytes: head.sizeBytes, header };
      }),
    open: (path, maxBytes) =>
      guarded(async () => {
        const response = await getR2Object(path);
        if (response === null) return legacy.open(path, maxBytes);
        if (response.body === null) throw new Error('R2 download returned no body');
        return readToMediaFile(response.body, maxBytes);
      }),
    async remove(paths) {
      try {
        await Promise.all(paths.map((path) => deleteR2Object(path)));
        return await legacy.remove(paths);
      } catch (error) {
        return { error: { message: error instanceof Error ? error.message : String(error) } };
      }
    },
  };
}

export async function signVideoUploadReadUrl(
  path: string,
  ttlSeconds: number,
  client: SupabaseClient,
  minRemainingMs?: number,
): Promise<string> {
  const effectiveMinRemaining = effectiveMinRemainingMs(ttlSeconds, minRemainingMs);
  return cachedSignedUrl(client, `videos:${path}:${ttlSeconds}:${effectiveMinRemaining}`, ttlSeconds, async () => {
    if ((await headR2Object(path)) !== null) return presignR2Get(path, ttlSeconds);
    return legacyStorage(client).signReadUrl(path, ttlSeconds);
  }, effectiveMinRemaining);
}

export async function signStoredObjectReadUrl(
  bucket: 'videos' | 'uploads',
  path: string,
  ttlSeconds: number,
  client?: SupabaseClient,
): Promise<string> {
  if (bucket === 'videos') {
    return signVideoUploadReadUrl(path, ttlSeconds, client ?? createSupabaseServiceClient());
  }
  return signMediaReadUrl('uploads', path, ttlSeconds, client);
}
