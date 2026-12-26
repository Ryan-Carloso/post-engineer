import crypto from 'crypto';
import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { PUBLISH_MEDIA_URL_TTL_SECONDS, presignPublishMedia, uploadPublishMedia } from '@/lib/upload/publish-media';
import { storedPathBelongs } from '@/lib/upload/stored-media-path';
import { signStoredObjectReadUrl } from '@/lib/videos/upload-storage';

export { MAX_IMAGE_UPLOAD_BYTES };

export type PublishMediaFile =
  | { kind: 'video'; contentType: 'video/mp4' | 'video/quicktime'; extension: 'mp4' | 'mov'; buffer: Buffer }
  | { kind: 'image'; contentType: 'image/jpeg' | 'image/png'; extension: 'jpg' | 'png'; buffer: Buffer };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function sniffPublishMedia(buffer: Buffer, declaredType: string): PublishMediaFile | null {
  if (buffer.length >= 8 && buffer.subarray(4, 8).toString('latin1') === 'ftyp') {
    return declaredType === 'video/quicktime'
      ? { kind: 'video', contentType: 'video/quicktime', extension: 'mov', buffer }
      : { kind: 'video', contentType: 'video/mp4', extension: 'mp4', buffer };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: 'image', contentType: 'image/jpeg', extension: 'jpg', buffer };
  }
  if (buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return { kind: 'image', contentType: 'image/png', extension: 'png', buffer };
  }
  return null;
}

export type DetectedPublishMedia =
  | { kind: 'video'; contentType: 'video/mp4' | 'video/quicktime'; extension: 'mp4' | 'mov' }
  | { kind: 'image'; contentType: 'image/jpeg' | 'image/png'; extension: 'jpg' | 'png' };

export async function detectPublishMedia(file: File): Promise<DetectedPublishMedia | null> {
  const sniffed = sniffPublishMedia(Buffer.from(await file.slice(0, PNG_SIGNATURE.length).arrayBuffer()), file.type);
  if (sniffed === null) return null;
  if (sniffed.kind === 'video') {
    return { kind: 'video', contentType: sniffed.contentType, extension: sniffed.extension };
  }
  return { kind: 'image', contentType: sniffed.contentType, extension: sniffed.extension };
}

export type StagedPublishMedia =
  | { ok: true; kind: 'video' | 'image'; url: string; usedArchive: boolean }
  | { ok: false; error: string };

export interface StoredPublishMediaFields {
  path: FormDataEntryValue | null;
  bucket: FormDataEntryValue | null;
  kind: FormDataEntryValue | null;
}

function storedFieldText(value: FormDataEntryValue | null): string | null {
  if (value === null) return null;
  return typeof value === 'string' ? value.trim() : '';
}

export async function resolveStoredPublishMedia(
  fields: StoredPublishMediaFields,
  ownerUserId: string,
): Promise<StagedPublishMedia | null> {
  const path = storedFieldText(fields.path);
  const bucket = storedFieldText(fields.bucket);
  const kind = storedFieldText(fields.kind);
  if (path === null && bucket === null && kind === null) return null;
  if (path === null || path === '' || bucket === null || bucket === '' || kind === null || kind === '') {
    return { ok: false, error: 'storedMediaPath, storedMediaBucket and storedMediaKind must be sent together' };
  }
  if (bucket !== 'videos' && bucket !== 'uploads') {
    return { ok: false, error: 'storedMediaBucket must be "videos" or "uploads"' };
  }
  if (kind !== 'video' && kind !== 'image') {
    return { ok: false, error: 'storedMediaKind must be "video" or "image"' };
  }
  if (!storedPathBelongs(bucket, path, ownerUserId)) {
    return { ok: false, error: 'storedMediaPath is invalid or does not belong to this user' };
  }
  const url = await signStoredObjectReadUrl(bucket, path, PUBLISH_MEDIA_URL_TTL_SECONDS);
  return { ok: true, kind, url, usedArchive: true };
}

export interface StagePublishMediaInput {
  provider: 'threads' | 'facebook';
  label: string;
  rawFile: FormDataEntryValue | null;
  storagePathRaw: FormDataEntryValue | null;
  ownerUserId: string;
  maxVideoBytes: number;
  maxVideoLabel: string;
}

export async function stageFormPublishMedia(
  input: StagePublishMediaInput & { stored: StoredPublishMediaFields },
): Promise<StagedPublishMedia> {
  const { path, bucket, kind } = input.stored;
  const hasStored = path !== null || bucket !== null || kind !== null;
  if (hasStored && input.rawFile instanceof File) {
    return { ok: false, error: 'Send either a file or storedMediaPath, not both' };
  }
  if (hasStored && input.storagePathRaw !== null) {
    return { ok: false, error: 'Send either videoStoragePath or storedMediaPath, not both' };
  }
  const stored = await resolveStoredPublishMedia(input.stored, input.ownerUserId);
  return stored ?? stagePublishMedia(input);
}

export async function stagePublishMedia(input: StagePublishMediaInput): Promise<StagedPublishMedia> {
  const { rawFile, storagePathRaw, ownerUserId } = input;
  if (storagePathRaw !== null) {
    if (typeof storagePathRaw !== 'string' || storagePathRaw.trim() === '') {
      return { ok: false, error: 'videoStoragePath must be a string' };
    }
    if (rawFile instanceof File) return { ok: false, error: 'Send either a file or videoStoragePath, not both' };
    const objectKey = storagePathRaw.trim();
    if (!objectKey.startsWith(`${ownerUserId}/`)) return { ok: false, error: 'videoStoragePath must belong to this user' };
    return { ok: true, kind: 'video', url: await presignPublishMedia(objectKey), usedArchive: true };
  }
  if (!(rawFile instanceof File)) return { ok: false, error: 'A video or image file is required' };
  if (rawFile.size > input.maxVideoBytes) return { ok: false, error: `Video exceeds the ${input.label} ${input.maxVideoLabel} limit` };
  const media = sniffPublishMedia(Buffer.from(await rawFile.arrayBuffer()), rawFile.type);
  if (media === null) return { ok: false, error: 'File must be an MP4 or MOV video, or a JPEG or PNG image' };
  if (media.kind === 'image' && media.buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    return { ok: false, error: `Image exceeds the ${MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024)} MB limit` };
  }
  const storagePath = `${input.provider}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${media.extension}`;
  const url = await uploadPublishMedia(media.buffer, storagePath, media.contentType);
  return { ok: true, kind: media.kind, url, usedArchive: false };
}
