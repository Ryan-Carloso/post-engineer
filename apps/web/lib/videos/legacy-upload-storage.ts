import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { isStorageObjectMissing } from '@/lib/storage/legacy-errors';
import { MediaOverLimitError, readToMediaFile, type MediaFile } from '@/lib/storage/media-file';
import { UPLOAD_HEADER_BYTES, type StoredUploadFacts } from '@/lib/videos/signed-upload';

const LEGACY_VIDEO_UPLOAD_BUCKET = 'videos';
const RANGE_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const SERVER_READ_URL_TTL_SECONDS = 60;

export interface LegacyVideoUploadStorage {
  inspect(path: string): Promise<StoredUploadFacts | null>;
  open(path: string, maxBytes: number): Promise<MediaFile | null>;
  signReadUrl(path: string, ttlSeconds: number): Promise<string>;
  remove(paths: string[]): Promise<{ error: { message: string } | null }>;
}

async function readCapped(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      chunks.push(value.subarray(0, Math.max(0, maxBytes - (received - value.byteLength))));
      if (received >= maxBytes) {
        await reader.cancel();
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).subarray(0, maxBytes);
}

function totalFromRangeHeader(response: Response): number | null {
  const range = response.headers.get('content-range');
  const fromRange = range?.match(/\/(\d+)\s*$/)?.[1];
  if (fromRange !== undefined) return Number(fromRange);
  const length = response.headers.get('content-length');
  return length === null ? null : Number(length);
}

export function createLegacyVideoUploadStorage(client: () => SupabaseClient): LegacyVideoUploadStorage {
  const bucket = () => client().storage.from(LEGACY_VIDEO_UPLOAD_BUCKET);
  const serverReadUrl = async (path: string): Promise<string | null> => {
    const { data, error } = await bucket().createSignedUrl(path, SERVER_READ_URL_TTL_SECONDS);
    if (error === null && data !== null) return data.signedUrl;
    if (error !== null && isStorageObjectMissing(error)) return null;
    throw new Error(`legacy storage sign failed: ${error?.message ?? 'no url'}`);
  };
  return {
    async inspect(path) {
      const signedUrl = await serverReadUrl(path);
      if (signedUrl === null) return null;
      const head = await fetch(signedUrl, { method: 'HEAD', signal: AbortSignal.timeout(RANGE_TIMEOUT_MS) });
      if (head.status === 404) return null;
      if (!head.ok) throw new Error(`legacy storage head failed: HTTP ${head.status}`);
      const sizeBytes = totalFromRangeHeader(head) ?? -1;
      if (sizeBytes < 0) throw new Error('legacy storage head returned no size');
      if (sizeBytes === 0) return { sizeBytes: 0, header: Buffer.alloc(0) };
      const ranged = await fetch(signedUrl, {
        headers: { Range: `bytes=0-${UPLOAD_HEADER_BYTES - 1}` },
        signal: AbortSignal.timeout(RANGE_TIMEOUT_MS),
      });
      if (ranged.status === 404) return null;
      if (!ranged.ok && ranged.status !== 206) throw new Error(`legacy storage range read failed: HTTP ${ranged.status}`);
      if (ranged.body === null) throw new Error('legacy storage range read returned no body');
      return { sizeBytes, header: await readCapped(ranged.body, UPLOAD_HEADER_BYTES) };
    },
    async open(path, maxBytes) {
      const signedUrl = await serverReadUrl(path);
      if (signedUrl === null) return null;
      const response = await fetch(signedUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (response.status === 404) return null;
      if (!response.ok || response.body === null) {
        await response.body?.cancel();
        throw new Error(`legacy storage download failed: HTTP ${response.status}`);
      }
      if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
        await response.body.cancel();
        throw new MediaOverLimitError(maxBytes);
      }
      return readToMediaFile(response.body, maxBytes);
    },
    async signReadUrl(path, ttlSeconds) {
      const { data, error } = await bucket().createSignedUrl(path, ttlSeconds);
      if (error !== null || data === null || !data.signedUrl) throw new Error(error?.message ?? 'no url');
      return data.signedUrl;
    },
    async remove(paths) {
      const { error } = await bucket().remove(paths);
      return { error: error === null ? null : { message: error.message } };
    },
  };
}
