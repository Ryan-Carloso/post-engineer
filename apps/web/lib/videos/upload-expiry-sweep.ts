import { removeLateFile } from '@/lib/videos/late-upload-file';
import type { VideoUploadRow, VideoUploadStorage, VideoUploadStore } from '@/lib/videos/signed-upload';
import { uploadHoldUntil } from '@/lib/videos/upload-expiry';

type ExpiredUpload = Pick<VideoUploadRow, 'id' | 'storage_path' | 'status' | 'expires_at'>;

async function holdLiveUpload(store: VideoUploadStore, row: ExpiredUpload, now: Date): Promise<boolean> {
  const claimed = row.status === 'pending' && Date.parse(row.expires_at) === 0;
  const patch = claimed
    ? { status: 'ready' as const, expires_at: uploadHoldUntil(now) }
    : { expires_at: uploadHoldUntil(now) };
  return store.updateUpload(row.id, row.status, patch);
}

export type UploadExpiryResult = 'removed' | 'kept' | 'failed';

async function expireListedUpload(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  row: ExpiredUpload,
  live: boolean,
  now: Date,
): Promise<UploadExpiryResult> {
  if (live) {
    return (await holdLiveUpload(store, row, now)) ? 'kept' : 'failed';
  }
  try {
    if (!(await store.claimExpiredUpload(row.id, now))) return 'kept';
    const stillLive = await store.listLiveUploadIds([row.id]);
    if (stillLive.has(row.id)) {
      const restored = await store.updateUpload(row.id, 'pending', {
        status: row.status,
        expires_at: uploadHoldUntil(now),
      });
      return restored ? 'kept' : 'failed';
    }
    const { error } = await storage.remove([row.storage_path]);
    if (error !== null) return 'failed';
    await store.deleteUpload(row.id);
    return 'removed';
  } catch {
    return 'failed';
  }
}

async function expireListedUploads(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  expired: ReadonlyArray<ExpiredUpload>,
  now: Date,
): Promise<UploadExpiryResult[]> {
  const liveUploads = await store.listLiveUploadIds(expired.map((row) => row.id));
  const results: UploadExpiryResult[] = [];
  for (const row of expired) {
    results.push(await expireListedUpload(store, storage, row, liveUploads.has(row.id), now));
  }
  return results;
}

export async function sweepExpiredVideoUploads(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  now: Date,
  limit: number = 20,
): Promise<number> {
  const results = await expireListedUploads(store, storage, await store.listExpired(now, limit), now);
  return results.filter((result) => result === 'removed').length;
}

export async function expireVideoUpload(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  uploadId: string,
  now: Date,
): Promise<UploadExpiryResult | 'not_expired'> {
  const expired = await store.listExpired(now, 1, uploadId);
  if (expired.length === 0) return removeLateFile(store, storage, uploadId, now);
  const [result] = await expireListedUploads(store, storage, expired, now);
  return result;
}

