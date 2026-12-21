import type { SupabaseClient } from '@supabase/supabase-js';
import { isUuid } from '@/lib/schedule-slot-id';
import { logger } from './logger';
import type { SlotMedia, SlotMediaKind } from './slot-detail';
import { signMediaReadUrl } from './storage/media-store';
import { R2_MEDIA_BUCKET } from './storage/r2';
import { signVideoUploadReadUrl } from './videos/upload-storage';
import { displayMediaKind } from './slot-detail';
import { MEDIA_MIN_REMAINING_MS } from './polling';

type SlotMediaWithUpload = SlotMedia & { uploadId: string | null };

const SIGNED_URL_TTL_SECONDS = 48 * 60 * 60;
const PREVIEW_STATUSES = new Set(['ready', 'publishing', 'failed']);
const THUMBNAIL_STATUSES = new Set([...PREVIEW_STATUSES, 'published']);

export interface SlotMediaRow {
  media_kind: string | null;
  media_ref: string | null;
  media_content_type: string | null;
  status: string;
  media_expires_at?: string | null;
}

function failedMediaRetained(row: SlotMediaRow): boolean {
  if (row.status !== 'failed') return true;
  if (typeof row.media_expires_at !== 'string') return false;
  const expires = Date.parse(row.media_expires_at);
  return !Number.isNaN(expires) && expires > Date.now();
}

interface UploadRow {
  storage_path: string;
  user_id: string;
  status: string;
}

function isUploadRow(value: unknown): value is UploadRow {
  if (typeof value !== 'object' || value === null) return false;
  const record: Record<string, unknown> = { ...value };
  return typeof record.storage_path === 'string' && typeof record.user_id === 'string' && typeof record.status === 'string';
}

async function signScheduledImageUrl(service: SupabaseClient, path: string, slotId: string): Promise<string | null> {
  try {
    return await signMediaReadUrl('uploads', path, SIGNED_URL_TTL_SECONDS, service, {
      minRemainingMs: MEDIA_MIN_REMAINING_MS,
    });
  } catch (error) {
    logger.warn('[post-detail] media preview signing failed', {
      slotId,
      bucket: 'uploads',
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

async function signUploadObjectUrl(service: SupabaseClient, path: string, slotId: string): Promise<string | null> {
  try {
    return await signVideoUploadReadUrl(path, SIGNED_URL_TTL_SECONDS, service, MEDIA_MIN_REMAINING_MS);
  } catch (error) {
    logger.warn('[post-detail] media preview signing failed', {
      slotId,
      bucket: R2_MEDIA_BUCKET,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export async function signUploadPreviewUrl(
  service: SupabaseClient,
  slotId: string,
  userId: string,
  uploadId: string,
  options: { allowConsumed?: boolean } = {},
): Promise<string | null> {
  const { data, error } = await service
    .from('video_uploads')
    .select('storage_path, user_id, status')
    .eq('id', uploadId)
    .maybeSingle();
  if (error !== null) {
    logger.warn('[post-detail] media upload lookup failed', { slotId, error: error.message });
    return null;
  }
  if (!isUploadRow(data) || data.user_id !== userId) return null;
  if (data.status === 'consumed' && options.allowConsumed !== true) return null;
  return signUploadObjectUrl(service, data.storage_path, slotId);
}

export async function resolveCustomThumbnailUrl(
  service: SupabaseClient,
  slotId: string,
  userId: string,
  row: { thumbnail_upload_id: string | null; status: string },
): Promise<string | null> {
  if (typeof row.thumbnail_upload_id !== 'string' || row.thumbnail_upload_id.length === 0) return null;
  if (!THUMBNAIL_STATUSES.has(row.status)) return null;
  try {
    return await signUploadPreviewUrl(service, slotId, userId, row.thumbnail_upload_id, {
      allowConsumed: row.status === 'published',
    });
  } catch (error) {
    logger.warn('[post-detail] thumbnail preview lookup failed', {
      slotId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export interface SlotMediaBatchItem {
  slotId: string;
  row: SlotMediaRow;
}

interface PreparedSlotMedia {
  slotId: string;
  row: SlotMediaRow;
  media: SlotMedia | null;
  uploadId: string | null;
  imageRef: string | null;
}

function prepareSlotMedia(
  item: SlotMediaBatchItem,
  userId: string,
  previewStatuses: ReadonlySet<string>,
): PreparedSlotMedia {
  const { slotId, row } = item;
  if (row.media_kind === 'text') {
    return {
      slotId,
      row,
      media: { kind: 'text', url: null, contentType: null },
      uploadId: null,
      imageRef: null,
    };
  }
  const storageKind: SlotMediaKind | null =
    row.media_kind === 'upload' || row.media_kind === 'image' ? row.media_kind : null;
  if (storageKind === null || typeof row.media_ref !== 'string' || row.media_ref.length === 0) {
    return { slotId, row, media: null, uploadId: null, imageRef: null };
  }
  const kind = displayMediaKind(storageKind, row.media_content_type);
  if (kind === null) return { slotId, row, media: null, uploadId: null, imageRef: null };
  const uploadId = storageKind === 'upload' && isUuid(row.media_ref) ? row.media_ref : null;
  const media: SlotMediaWithUpload = {
    kind,
    url: null,
    contentType: row.media_content_type ?? null,
    uploadId,
  };
  if (!previewStatuses.has(row.status) || !failedMediaRetained(row)) {
    return { slotId, row, media, uploadId: null, imageRef: null };
  }
  if (storageKind === 'image') {
    const prefix = `scheduled-media/${userId}/`;
    if (!row.media_ref.startsWith(prefix)) return { slotId, row, media, uploadId: null, imageRef: null };
    const rest = row.media_ref.slice(prefix.length);
    if (rest.includes('..') || rest.includes('\\')) {
      return { slotId, row, media, uploadId: null, imageRef: null };
    }
    return { slotId, row, media, uploadId: null, imageRef: row.media_ref };
  }
  return { slotId, row, media, uploadId, imageRef: null };
}

export async function resolveSlotMedia(
  service: SupabaseClient,
  slotId: string,
  userId: string,
  row: SlotMediaRow,
  previewStatuses: ReadonlySet<string> = PREVIEW_STATUSES,
): Promise<SlotMedia | null> {
  const storageKind: SlotMediaKind | null =
    row.media_kind === 'upload' || row.media_kind === 'image' ? row.media_kind : null;
  if (storageKind === null || typeof row.media_ref !== 'string' || row.media_ref.length === 0) return null;
  const kind = displayMediaKind(storageKind, row.media_content_type);
  if (kind === null) return null;
  const uploadId = storageKind === 'upload' && isUuid(row.media_ref) ? row.media_ref : null;
  const media: SlotMediaWithUpload = {
    kind,
    url: null,
    contentType: row.media_content_type ?? null,
    uploadId,
  };
  if (!previewStatuses.has(row.status) || !failedMediaRetained(row)) return media;
  try {
    if (storageKind === 'image') {
      const prefix = `scheduled-media/${userId}/`;
      if (!row.media_ref.startsWith(prefix)) return media;
      const rest = row.media_ref.slice(prefix.length);
      if (rest.includes('..') || rest.includes('\\')) return media;
      media.url = await signScheduledImageUrl(service, row.media_ref, slotId);
      return media;
    }
    if (uploadId === null) return media;
    media.url = await signUploadPreviewUrl(service, slotId, userId, uploadId, {
      allowConsumed: row.status === 'failed',
    });
    return media;
  } catch (error) {
    logger.warn('[post-detail] media preview lookup failed', {
      slotId,
      error: error instanceof Error ? error.message : String(error),
    });
    return media;
  }
}

function cachedSign(
  cache: Map<string, Promise<string | null>>,
  key: string,
  sign: () => Promise<string | null>,
): Promise<string | null> {
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const signing = sign();
  cache.set(key, signing);
  return signing;
}

async function loadBatchUploads(
  service: SupabaseClient,
  uploadIds: string[],
): Promise<{ uploadsById: Map<string, UploadRow>; lookupFailed: boolean }> {
  const uploadsById = new Map<string, UploadRow>();
  if (uploadIds.length === 0) return { uploadsById, lookupFailed: false };
  try {
    const { data, error } = await service
      .from('video_uploads')
      .select('id, storage_path, user_id, status')
      .in('id', uploadIds);
    if (error !== null) {
      logger.warn('[post-detail] media upload lookup failed', {
        uploadCount: uploadIds.length,
        error: error.message,
      });
      return { uploadsById, lookupFailed: true };
    }
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (typeof entry !== 'object' || entry === null) continue;
        const record: Record<string, unknown> = { ...entry };
        if (typeof record.id !== 'string' || !isUploadRow(entry)) continue;
        uploadsById.set(record.id, entry);
      }
    }
    return { uploadsById, lookupFailed: false };
  } catch (error) {
    logger.warn('[post-detail] media upload lookup failed', {
      uploadCount: uploadIds.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return { uploadsById, lookupFailed: true };
  }
}

async function resolvePreparedSlotMedia(
  service: SupabaseClient,
  userId: string,
  entry: PreparedSlotMedia,
  uploadsById: Map<string, UploadRow>,
  imageSignCache: Map<string, Promise<string | null>>,
  uploadSignCache: Map<string, Promise<string | null>>,
): Promise<SlotMedia | null> {
  if (entry.media === null) return null;
  const media = entry.media;
  try {
    const imageRef = entry.imageRef;
    if (imageRef !== null) {
      media.url = await cachedSign(imageSignCache, imageRef, () =>
        signScheduledImageUrl(service, imageRef, entry.slotId),
      );
      return media;
    }
    if (entry.uploadId === null) return media;
    const upload = uploadsById.get(entry.uploadId);
    if (upload === undefined || upload.user_id !== userId) return media;
    if (upload.status === 'consumed' && entry.row.status !== 'failed') return media;
    media.url = await cachedSign(uploadSignCache, upload.storage_path, () =>
      signUploadObjectUrl(service, upload.storage_path, entry.slotId),
    );
    return media;
  } catch (error) {
    logger.warn('[post-detail] media preview lookup failed', {
      slotId: entry.slotId,
      error: error instanceof Error ? error.message : String(error),
    });
    return media;
  }
}

export async function resolveSlotMediaBatch(
  service: SupabaseClient,
  userId: string,
  items: SlotMediaBatchItem[],
  previewStatuses: ReadonlySet<string> = PREVIEW_STATUSES,
): Promise<(SlotMedia | null)[]> {
  const prepared = items.map((item) => prepareSlotMedia(item, userId, previewStatuses));

  const uploadIds = [...new Set(prepared.flatMap((entry) => (entry.uploadId !== null ? [entry.uploadId] : [])))];
  const { uploadsById, lookupFailed } = await loadBatchUploads(service, uploadIds);
  if (lookupFailed) {
    return Promise.all(items.map((item) => resolveSlotMedia(service, item.slotId, userId, item.row, previewStatuses)));
  }
  const imageSignCache = new Map<string, Promise<string | null>>();
  const uploadSignCache = new Map<string, Promise<string | null>>();

  return Promise.all(
    prepared.map((entry) =>
      resolvePreparedSlotMedia(service, userId, entry, uploadsById, imageSignCache, uploadSignCache),
    ),
  );
}
