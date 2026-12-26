import 'server-only';

import { personaAssetPath } from '@/lib/persona-photo';
import { putMedia } from '@/lib/storage/media-store';
import {
  MAX_PERSONA_PHOTO_BYTES,
  VideoUploadError,
  extensionFor,
  loadOwnedUpload,
  rejectIfExpired,
  verifyStoredUpload,
  type VideoUploadStorage,
  type VideoUploadStore,
} from '@/lib/videos/signed-upload';

export interface PersonaPhotoDeps {
  store: VideoUploadStore;
  storage: VideoUploadStorage;
  putPhoto: (path: string, bytes: Uint8Array, contentType: string) => Promise<void>;
}

export function defaultPersonaPhotoPut(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  return putMedia('personas', path, bytes, contentType);
}

export async function takePersonaPhotoUpload(
  deps: PersonaPhotoDeps,
  userId: string,
  personaId: string,
  uploadId: string,
  now: Date,
): Promise<{ photoPath: string; sourcePath: string }> {
  const { store, storage } = deps;
  const row = await loadOwnedUpload(store, userId, uploadId, 'persona_photo');
  if (row.status === 'consumed') {
    throw new VideoUploadError('This photo upload was already used.', 409, 'VIDEO_UPLOAD_CONSUMED');
  }
  await rejectIfExpired(storage, row, now);
  if (row.status === 'pending') {
    throw new VideoUploadError('This photo upload is not completed yet. Complete it first.', 409, 'VIDEO_UPLOAD_NOT_READY');
  }
  const verified = await verifyStoredUpload(storage, row);
  const claimed = await store.updateUpload(row.id, 'ready', { status: 'consumed', consumed_at: now.toISOString() });
  if (!claimed) throw new VideoUploadError('This photo upload was already used.', 409, 'VIDEO_UPLOAD_CONSUMED');
  const file = await storage.open(row.storage_path, MAX_PERSONA_PHOTO_BYTES);
  if (file === null) {
    throw new VideoUploadError('No uploaded photo was found for this upload. Upload it again.', 400, 'VIDEO_UPLOAD_FILE_MISSING');
  }
  try {
    const photoPath = personaAssetPath(userId, personaId, `photo-${row.id}.${extensionFor(verified.detectedType)}`);
    await deps.putPhoto(photoPath, new Uint8Array(await file.blob.arrayBuffer()), verified.detectedType);
    return { photoPath, sourcePath: row.storage_path };
  } finally {
    await file.release();
  }
}
