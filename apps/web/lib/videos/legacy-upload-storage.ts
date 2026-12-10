import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { isStorageObjectMissing } from '@/lib/storage/legacy-errors';
import { MediaOverLimitError, type MediaFile } from '@/lib/storage/spooled-media';
import { UPLOAD_HEADER_BYTES, readUploadFacts, type StoredUploadFacts } from '@/lib/videos/signed-upload';

const LEGACY_VIDEO_UPLOAD_BUCKET = 'videos';
const RANGE_TIMEOUT_MS = 15_000;

export interface LegacyVideoUploadStorage {
  inspect(path: string): Promise<StoredUploadFacts | null>;
  inspectRanged?(path: string): Promise<StoredUploadFacts | null>;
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
  const download = async (path: string): Promise<Blob | null> => {
    const { data, error } = await bucket().download(path);
    if (error === null) return data;
    if (isStorageObjectMissing(error)) return null;
    throw new Error(`legacy storage download failed: ${error.message}`);
  };
  return {
    async inspect(path) {
      const blob = await download(path);
      return blob === null ? null : readUploadFacts(blob);
    },
    async inspectRanged(path) {
      const { data, error } = await bucket().createSignedUrl(path, 60);
      if (error !== null || data === null) {
        if (error !== null && isStorageObjectMissing(error)) return null;
        throw new Error(`legacy storage sign failed: ${error?.message ?? 'no url'}`);
      }
      const head = await fetch(data.signedUrl, { method: 'HEAD', signal: AbortSignal.timeout(RANGE_TIMEOUT_MS) });
      if (head.status === 404) return null;
      if (!head.ok) throw new Error(`legacy storage head failed: HTTP ${head.status}`);
      const sizeBytes = totalFromRangeHeader(head) ?? -1;
      if (sizeBytes < 0) throw new Error('legacy storage head returned no size');
      if (sizeBytes === 0) return { sizeBytes: 0, header: Buffer.alloc(0) };
      const ranged = await fetch(data.signedUrl, {
        headers: { Range: `bytes=0-${UPLOAD_HEADER_BYTES - 1}` },
        signal: AbortSignal.timeout(RANGE_TIMEOUT_MS),
      });
      if (ranged.status === 404) return null;
      if (!ranged.ok && ranged.status !== 206) throw new Error(`legacy storage range read failed: HTTP ${ranged.status}`);
      if (ranged.body === null) throw new Error('legacy storage range read returned no body');
      return { sizeBytes, header: await readCapped(ranged.body, UPLOAD_HEADER_BYTES) };
    },
    async open(path, maxBytes) {
      const blob = await download(path);
      if (blob === null) return null;
      if (blob.size > maxBytes) throw new MediaOverLimitError(maxBytes);
      return { blob, release: async () => undefined };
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
