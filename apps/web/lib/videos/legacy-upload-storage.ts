import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { MediaOverLimitError, type MediaFile } from '@/lib/storage/spooled-media';
import { readUploadFacts, type StoredUploadFacts } from '@/lib/videos/signed-upload';

const LEGACY_VIDEO_UPLOAD_BUCKET = 'videos';

interface StorageFailure {
  message: string;
  status?: number;
  statusCode?: string;
}

export function isStorageObjectMissing(error: StorageFailure): boolean {
  return error.status === 404 || error.statusCode === '404' || /not found/i.test(error.message);
}

export interface LegacyVideoUploadStorage {
  inspect(path: string): Promise<StoredUploadFacts | null>;
  open(path: string, maxBytes: number): Promise<MediaFile | null>;
  signReadUrl(path: string, ttlSeconds: number): Promise<string>;
  remove(paths: string[]): Promise<{ error: { message: string } | null }>;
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
    async open(path, maxBytes) {
      const blob = await download(path);
      if (blob === null) return null;
      if (blob.size > maxBytes) throw new MediaOverLimitError(maxBytes);
      return { blob, release: async () => undefined };
    },
    async signReadUrl(path, ttlSeconds) {
      const { data, error } = await bucket().createSignedUrl(path, ttlSeconds);
      if (error !== null || data === null) throw new Error(error?.message ?? 'no url');
      return data.signedUrl;
    },
    async remove(paths) {
      const { error } = await bucket().remove(paths);
      return { error: error === null ? null : { message: error.message } };
    },
  };
}
