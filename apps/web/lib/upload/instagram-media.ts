import 'server-only';

import crypto from 'crypto';
import { ValidationError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { MAX_FILE_SIZE, parseMediaUpload } from '@/lib/media/upload-schema';
import { stageExtraImageUrls } from '@/lib/upload/extra-media';
import { presignPublishMedia, uploadPublishMedia } from '@/lib/upload/publish-media';
import { resolveStoredPublishMedia } from '@/lib/upload/publish-media-file';

function getExtension(mimeType: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
  };
  return map[mimeType] || 'bin';
}

interface InstagramPublishMedia {
  publicUrl: string;
  detectedType: string;
  storagePath: string;
  fileSize: number;
  usedArchive: boolean;
}

async function resolveStoredInstagramMedia(
  formData: FormData,
  ownerUserId: string,
  rawFile: FormDataEntryValue | null,
  storagePathRaw: FormDataEntryValue | null,
): Promise<InstagramPublishMedia | null> {
  const storedFields = {
    path: formData.get('storedMediaPath'),
    bucket: formData.get('storedMediaBucket'),
    kind: formData.get('storedMediaKind'),
  };
  const hasStored = storedFields.path !== null || storedFields.bucket !== null || storedFields.kind !== null;
  if (hasStored && rawFile instanceof File) {
    throw new ValidationError('Send either a file or storedMediaPath, not both', 'storedMediaPath');
  }
  if (hasStored && storagePathRaw !== null) {
    throw new ValidationError('Send either videoStoragePath or storedMediaPath, not both', 'storedMediaPath');
  }
  const stored = await resolveStoredPublishMedia(storedFields, ownerUserId);
  if (stored === null) return null;
  if (!stored.ok) {
    throw new ValidationError(stored.error, 'storedMediaPath');
  }
  const storedPathField = formData.get('storedMediaPath');
  if (typeof storedPathField !== 'string') {
    throw new ValidationError('storedMediaPath must be a string', 'storedMediaPath');
  }
  return {
    publicUrl: stored.url,
    detectedType: stored.kind === 'video' ? 'video/mp4' : 'image/jpeg',
    storagePath: storedPathField.trim(),
    fileSize: 0,
    usedArchive: true,
  };
}

async function resolveArchivedInstagramMedia(
  storagePathRaw: FormDataEntryValue | null,
  ownerUserId: string,
  rawFile: FormDataEntryValue | null,
): Promise<InstagramPublishMedia | null> {
  if (storagePathRaw === null) return null;
  if (typeof storagePathRaw !== 'string' || storagePathRaw.trim() === '') {
    throw new ValidationError('videoStoragePath must be a string', 'videoStoragePath');
  }
  if (rawFile instanceof File) {
    throw new ValidationError('Send either a file or videoStoragePath, not both', 'videoStoragePath');
  }
  const objectKey = storagePathRaw.trim();
  if (!objectKey.startsWith(`${ownerUserId}/`)) {
    throw new ValidationError('videoStoragePath must belong to this user', 'videoStoragePath');
  }
  return {
    publicUrl: await presignPublishMedia(objectKey),
    detectedType: 'video/mp4',
    storagePath: objectKey,
    fileSize: 0,
    usedArchive: true,
  };
}

export async function resolveInstagramPublishMedia(
  formData: FormData,
  ownerUserId: string,
  rawFile: FormDataEntryValue | null,
  logId: string,
): Promise<InstagramPublishMedia> {
  const storagePathRaw = formData.get('videoStoragePath');
  const stored = await resolveStoredInstagramMedia(formData, ownerUserId, rawFile, storagePathRaw);
  if (stored !== null) return stored;
  const archived = await resolveArchivedInstagramMedia(storagePathRaw, ownerUserId, rawFile);
  if (archived !== null) return archived;
  let file: File | null = null;
  let buffer: Buffer = Buffer.alloc(0);
  if (rawFile instanceof File) {
    file = rawFile;
    if (file.size <= MAX_FILE_SIZE) {
      buffer = Buffer.from(await file.arrayBuffer());
    }
  }
  const parsed = parseMediaUpload(file, buffer);
  if (!parsed.success) {
    logger.warn('Media upload rejected during validation', {
      logId,
      endpoint: '/api/upload-content',
      metadata: { issues: parsed.issues },
    });
    throw new ValidationError(parsed.issues[0]?.code ?? 'FILE_REQUIRED', 'file');
  }
  const timestamp = Date.now();
  const random = crypto.randomBytes(4).toString('hex');
  const extension = getExtension(parsed.detectedType);
  const storagePath = `instagram/${timestamp}_${random}.${extension}`;
  return {
    publicUrl: await uploadPublishMedia(parsed.buffer, storagePath, parsed.detectedType),
    detectedType: parsed.detectedType,
    storagePath,
    fileSize: parsed.buffer.length,
    usedArchive: false,
  };
}

export async function instagramCarouselUrls(
  formData: FormData,
  ownerUserId: string,
  publicUrl: string,
  isVideo: boolean,
): Promise<string[] | undefined> {
  if (isVideo) {
    const extraFiles = formData.getAll('file').filter((entry): entry is File => entry instanceof File).slice(1);
    if (extraFiles.length > 0) {
      throw new ValidationError('Carousel posts accept images only', 'file');
    }
    const storedExtras = await stageExtraImageUrls(formData, 'instagram', ownerUserId, 'file');
    if (!storedExtras.ok) throw new ValidationError(storedExtras.error, 'file');
    if (storedExtras.urls.length > 0) {
      throw new ValidationError('Carousel posts accept images only', 'file');
    }
    return undefined;
  }
  const extras = await stageExtraImageUrls(formData, 'instagram', ownerUserId, 'file');
  if (!extras.ok) throw new ValidationError(extras.error, 'file');
  return extras.urls.length > 0 ? [publicUrl, ...extras.urls] : undefined;
}

