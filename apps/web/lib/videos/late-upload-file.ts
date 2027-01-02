import type { UploadExpiryResult, VideoUploadStorage, VideoUploadStore } from '@/lib/videos/signed-upload';

export async function removeLateFile(
  store: VideoUploadStore,
  storage: VideoUploadStorage,
  uploadId: string,
  now: Date,
): Promise<UploadExpiryResult | 'not_expired'> {
  const row = await store.getUpload(uploadId);
  if (row === null || row.status !== 'consumed' || Date.parse(row.expires_at) > now.getTime()) return 'not_expired';
  if (await store.isReferencedByPost(uploadId)) return 'kept';
  const { error } = await storage.remove([row.storage_path]);
  return error === null ? 'removed' : 'failed';
}
