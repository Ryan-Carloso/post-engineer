import { logger } from '@/lib/logger';
import { UPLOADS_BUCKET, VIDEOS_BUCKET } from '@/lib/publisher/constants';
import { URL_INGEST_PROVIDERS, type SlotMedia } from '@/lib/publisher/publish-accounts';
import type { LoadedUpload } from '@/lib/publisher/publish-slot-plan';
import { scrubErrorText, errorMessageOf } from '@/lib/publisher/scrub-error';
import { StorageNotFoundError, type PublisherStore, type VideoUploadRecord } from '@/lib/publisher/store-types';
import type { MediaCleanup, PublishSlot } from '@/lib/publisher/types';
import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/upload-types';
import type { MediaFile } from '@/lib/storage/media-file';
import { ownerScopedStoredRef } from '@/lib/upload/stored-media-path';
import { VideoUploadError, checkStoredUpload, readUploadFacts } from '@/lib/videos/signed-upload';
import { isUuid } from '@/lib/schedule-slot-id';

const UPLOAD_EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

export type FailPermanently = (reason: string) => Promise<void>;

export interface ResolvedMedia {
  media: SlotMedia;
  items: SlotMedia[];
  cleanup: MediaCleanup;
  cleanups?: MediaCleanup[];
  release?: () => Promise<void>;
}

function firstNonEmpty(...values: Array<string | null>): string | null {
  return values.find((value): value is string => value !== null && value !== '') ?? null;
}

function slotOwnsUploadClaim(slot: PublishSlot, row: VideoUploadRecord): boolean {
  if (slot.mediaClaimedAt === null || row.consumed_at === null) return false;
  const claimedAt = Date.parse(slot.mediaClaimedAt);
  const consumedAt = Date.parse(row.consumed_at);
  return !Number.isNaN(claimedAt) && claimedAt === consumedAt;
}

export function imageCleanup(slot: Pick<PublishSlot, 'mediaKind' | 'mediaRef' | 'userId'>): MediaCleanup {
  if (slot.mediaKind !== 'image') return null;
  const ref = slot.mediaRef;
  if (ref === null || slot.userId === null) return null;
  if (!ref.startsWith(`scheduled-media/${slot.userId}/`)) return null;
  if (ref.split('/').some((part) => part === '' || part === '.' || part === '..')) return null;
  return { bucket: UPLOADS_BUCKET, path: ref };
}

async function cleanupExistingMedia(
  store: PublisherStore,
  slotId: string,
  cleanup: MediaCleanup,
): Promise<void> {
  if (cleanup === null) return;
  const removed = await store.removeStorageObject(cleanup.bucket, cleanup.path);
  if (!removed) {
    logger.warn('[publisher] stored media could not be removed', {
      slotId,
      bucket: cleanup.bucket,
    });
  }
}

function resolveText(): ResolvedMedia {
  const media: SlotMedia = { name: 'post.txt', bytes: null, contentType: 'text/plain' };
  return {
    media,
    items: [media],
    cleanup: null,
  };
}

export async function resolveExistingMedia(
  store: PublisherStore,
  failPermanently: FailPermanently,
  slot: PublishSlot,
  now: Date,
  loadedUpload?: LoadedUpload,
): Promise<ResolvedMedia | null> {
  if (slot.mediaKind === 'upload') return resolveUploads(store, failPermanently, slot, now, loadedUpload);
  if (slot.mediaKind === 'image') return resolveImages(store, failPermanently, slot);
  if (slot.mediaKind === 'text') return resolveText();
  return null;
}

function slotMediaRefs(slot: PublishSlot): string[] {
  if (slot.mediaRefs.length > 0) return slot.mediaRefs;
  if (slot.mediaRef === null) return [];
  return [slot.mediaRef];
}

function extraImageContentType(ref: string): string {
  return ref.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
}

async function resolveUploads(
  store: PublisherStore,
  failPermanently: FailPermanently,
  slot: PublishSlot,
  now: Date,
  loadedUpload?: LoadedUpload,
): Promise<ResolvedMedia | null> {
  const refs = slotMediaRefs(slot);
  const parsedStamp = slot.mediaClaimedAt === null ? Number.NaN : Date.parse(slot.mediaClaimedAt);
  const claimNow = Number.isNaN(parsedStamp) ? now : new Date(parsedStamp);
  const resolved: ResolvedMedia[] = [];
  try {
    for (const [index, ref] of refs.entries()) {
      const single: PublishSlot = { ...slot, mediaRef: ref };
      const item = await resolveUpload(store, failPermanently, single, claimNow, index === 0 ? loadedUpload : undefined);
      if (item === null) {
        await releaseAll(resolved);
        return null;
      }
      resolved.push(item);
    }
  } catch (error) {
    await releaseAll(resolved).catch(() => undefined);
    throw error;
  }
  const [primary] = resolved;
  if (primary === undefined) {
    await failPermanently('scheduled video upload id is missing');
    return null;
  }
  return combineResolvedMedia(resolved, primary);
}

async function releaseAll(items: ResolvedMedia[]): Promise<void> {
  const errors: unknown[] = [];
  for (const item of items) {
    try {
      await item.release?.();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'one or more media releases failed');
}

function combineResolvedMedia(resolved: ResolvedMedia[], primary: ResolvedMedia): ResolvedMedia {
  const cleanups = resolved.map((item) => item.cleanup).filter((cleanup) => cleanup !== null);
  return {
    media: primary.media,
    items: resolved.map((item) => item.media),
    cleanup: primary.cleanup,
    ...(cleanups.length === 0 ? {} : { cleanups }),
    ...(resolved.every((item) => item.release === undefined)
      ? {}
      : {
        release: async () => {
          await releaseAll(resolved);
        },
      }),
  };
}

async function resolveImages(
  store: PublisherStore,
  failPermanently: FailPermanently,
  slot: PublishSlot,
): Promise<ResolvedMedia | null> {
  const refs = slotMediaRefs(slot);
  const items: SlotMedia[] = [];
  for (const [index, ref] of refs.entries()) {
    const single: PublishSlot = {
      ...slot,
      mediaRef: ref,
      mediaContentType: index === 0 ? slot.mediaContentType : extraImageContentType(ref),
    };
    const item = await resolveImage(store, failPermanently, single);
    if (item === null) return null;
    const extension = item.media.contentType === 'image/png' ? 'png' : 'jpg';
    items.push(refs.length > 1 ? { ...item.media, name: `image-${index + 1}.${extension}` } : item.media);
  }
  const [primary] = items;
  if (primary === undefined) {
    await failPermanently('scheduled image path is invalid');
    return null;
  }
  return { media: primary, items, cleanup: null };
}

async function readOrDefer<T>(
  slot: PublishSlot,
  label: string,
  failPermanently: FailPermanently,
  read: () => Promise<T>,
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof StorageNotFoundError) {
      await failPermanently(`scheduled ${label} file is gone`);
      return null;
    }
    if (error instanceof VideoUploadError && error.status === 413) {
      await failPermanently(`scheduled ${label} file is invalid: ${error.message}`);
      return null;
    }
    logger.warn(`[publisher] scheduled ${label} download failed, retrying later`, {
      slotId: slot.id,
      reason: scrubErrorText(errorMessageOf(error), 200),
    });
    return null;
  }
}

async function removeConsumedUpload(
  store: PublisherStore,
  slot: PublishSlot,
  row: VideoUploadRecord,
  expectedClaimAt: string,
): Promise<void> {
  let current: VideoUploadRecord | null;
  try {
    current = await store.getVideoUpload(row.id);
  } catch (error) {
    logger.warn('[publisher] claimed-upload lookup failed after a claim error, leaving the bytes in place', {
      slotId: slot.id,
      reason: scrubErrorText(errorMessageOf(error), 200),
    });
    return;
  }
  if (current === null || current.status !== 'consumed' || current.user_id !== slot.userId) return;
  if (current.consumed_at === null || Date.parse(current.consumed_at) !== Date.parse(expectedClaimAt)) return;
  if (current.storage_path === null || current.storage_path === '') return;
  try {
    await cleanupExistingMedia(store, slot.id, { bucket: VIDEOS_BUCKET, path: current.storage_path });
  } catch (error) {
    logger.warn('[publisher] claimed-upload cleanup failed after a claim error', {
      slotId: slot.id,
      reason: scrubErrorText(errorMessageOf(error), 200),
    });
  }
}

async function claimStampMissing(store: PublisherStore, slot: PublishSlot, claimedAt: string): Promise<boolean> {
  let persisted: string | null;
  try {
    persisted = await store.getSlotMediaClaimedAt(slot.id);
  } catch (error) {
    logger.warn('[publisher] claim-stamp lookup failed after a stamp error, leaving the bytes in place', {
      slotId: slot.id,
      reason: scrubErrorText(errorMessageOf(error), 200),
    });
    return false;
  }
  if (persisted === null) return true;
  const persistedAt = Date.parse(persisted);
  const claimed = Date.parse(claimedAt);
  return Number.isNaN(persistedAt) || Number.isNaN(claimed) || persistedAt !== claimed;
}

function uploadStorageRef(slot: Pick<PublishSlot, 'userId'>, path: string): SlotMedia['storageRef'] {
  if (slot.userId === null) return undefined;
  return ownerScopedStoredRef('videos', path, slot.userId);
}

function uploadNeedsBytes(slot: PublishSlot, path: string): boolean {
  if (uploadStorageRef(slot, path) === undefined) return true;
  return slot.schedule.providers.some((provider) => !URL_INGEST_PROVIDERS.has(provider));
}

async function resolveUpload(
  store: PublisherStore,
  failPermanently: FailPermanently,
  slot: PublishSlot,
  now: Date,
  loadedUpload: LoadedUpload,
): Promise<ResolvedMedia | null> {
  const mediaRef = slot.mediaRef;
  if (mediaRef === null) {
    await failPermanently('scheduled video upload id is missing');
    return null;
  }
  if (!isUuid(mediaRef)) {
    await failPermanently(`scheduled video upload id is not valid (media: ${mediaRef})`);
    return null;
  }
  const row = loadedUpload === undefined ? await store.getVideoUpload(mediaRef) : loadedUpload;
  if (row === null) {
    await failPermanently(`scheduled video upload not found (upload: ${mediaRef})`);
    return null;
  }
  if (row.user_id !== slot.userId) {
    await failPermanently(`scheduled video upload belongs to another user (upload: ${mediaRef})`);
    return null;
  }
  const alreadyClaimed = row.status === 'consumed' && slotOwnsUploadClaim(slot, row);
  if (!alreadyClaimed && row.status !== 'ready') {
    await failPermanently(`scheduled video upload is no longer ready (upload status: ${row.status})`);
    return null;
  }
  if (row.storage_path === null || row.storage_path === '') {
    await failPermanently('scheduled video upload has no stored file');
    return null;
  }
  const path = row.storage_path;
  const needsBytes = uploadNeedsBytes(slot, path);
  const inspectVideoUpload = store.inspectVideoUpload;
  if (!needsBytes && inspectVideoUpload !== undefined) {
    return resolveUploadByUrl(store, failPermanently, slot, row, path, inspectVideoUpload, alreadyClaimed, now);
  }
  const file = await readOrDefer(slot, 'upload', failPermanently, () => store.openVideoUpload(path, MAX_VIDEO_UPLOAD_BYTES));
  if (file === null) return null;
  let resolved: ResolvedMedia | null = null;
  try {
    const facts = await readUploadFacts(file.blob);
    resolved = await claimOpenedUpload(store, failPermanently, slot, row, { path, file, facts, alreadyClaimed, now });
    return resolved;
  } finally {
    if (resolved === null) await file.release();
  }
}

async function resolveUploadByUrl(
  store: PublisherStore,
  failPermanently: FailPermanently,
  slot: PublishSlot,
  row: VideoUploadRecord,
  path: string,
  inspectVideoUpload: NonNullable<PublisherStore['inspectVideoUpload']>,
  alreadyClaimed: boolean,
  now: Date,
): Promise<ResolvedMedia | null> {
  const facts = await readOrDefer(slot, 'upload', failPermanently, async () => {
    const inspected = await inspectVideoUpload(path);
    if (inspected === null) throw new StorageNotFoundError(VIDEOS_BUCKET);
    return inspected;
  });
  if (facts === null) return null;
  if (facts.sizeBytes > MAX_VIDEO_UPLOAD_BYTES) {
    await failPermanently('scheduled upload file is invalid: video exceeds the maximum size');
    return null;
  }
  return claimOpenedUpload(store, failPermanently, slot, row, { path, file: null, facts, alreadyClaimed, now });
}

interface OpenedUpload {
  path: string;
  file: MediaFile | null;
  facts: { sizeBytes: number; header: Buffer };
  alreadyClaimed: boolean;
  now: Date;
}

async function claimOpenedUpload(
  store: PublisherStore,
  failPermanently: FailPermanently,
  slot: PublishSlot,
  row: VideoUploadRecord,
  { path, file, facts, alreadyClaimed, now }: OpenedUpload,
): Promise<ResolvedMedia | null> {
  const checked = checkStoredUpload(row.declared_content_type, facts);
  if (!checked.ok) {
    await failPermanently(`scheduled upload file is invalid: ${checked.error.message}`);
    return null;
  }
  let claimed: VideoUploadRecord | null;
  try {
    claimed = alreadyClaimed ? row : await store.claimVideoUpload(row.id, now);
  } catch (error) {
    await removeConsumedUpload(store, slot, row, now.toISOString());
    throw error;
  }
  if (claimed === null) {
    await failPermanently('scheduled video upload was already used');
    return null;
  }
  if (!alreadyClaimed && claimed.consumed_at !== null && claimed.consumed_at !== '') {
    try {
      await store.updateSlot(slot.id, { media_claimed_at: claimed.consumed_at });
    } catch (error) {
      if (await claimStampMissing(store, slot, claimed.consumed_at)) {
        await removeConsumedUpload(store, slot, row, claimed.consumed_at);
      }
      throw error;
    }
  }
  const contentType = firstNonEmpty(row.declared_content_type, row.detected_content_type) ?? 'video/mp4';
  const extension = UPLOAD_EXTENSIONS[contentType] ?? 'mp4';
  const media: SlotMedia = {
    name: `${row.id}.${extension}`,
    bytes: file?.blob ?? null,
    contentType,
    storageRef: uploadStorageRef(slot, path),
  };
  return {
    media,
    items: [media],
    cleanup: { bucket: VIDEOS_BUCKET, path },
    release: file?.release,
  };
}

async function resolveImage(
  store: PublisherStore,
  failPermanently: FailPermanently,
  slot: PublishSlot,
): Promise<ResolvedMedia | null> {
  if (imageCleanup(slot) === null || slot.mediaRef === null) {
    await failPermanently('scheduled image path is invalid');
    return null;
  }
  const contentType = slot.mediaContentType ?? 'image/jpeg';
  const extension = contentType === 'image/png' ? 'png' : 'jpg';
  const ref = slot.mediaRef;
  const storageRef =
    slot.userId !== null && ref.startsWith(`scheduled-media/${slot.userId}/`)
      ? { bucket: 'uploads' as const, path: ref }
      : undefined;
  const needsBytes = slot.schedule.providers.some((provider) => !URL_INGEST_PROVIDERS.has(provider));
  const headStorageObject = store.headStorageObject;
  if (!needsBytes && storageRef !== undefined && headStorageObject !== undefined) {
    const present = await readOrDefer(slot, 'image', failPermanently, async () => {
      const head = await headStorageObject(UPLOADS_BUCKET, ref);
      if (head === null) throw new StorageNotFoundError(UPLOADS_BUCKET);
      return head;
    });
    if (present === null) return null;
    const media: SlotMedia = { name: `image.${extension}`, bytes: null, contentType, storageRef };
    return { media, items: [media], cleanup: null };
  }
  const bytes = await readOrDefer(slot, 'image', failPermanently, () => store.downloadStorageObject(UPLOADS_BUCKET, ref));
  if (bytes === null) return null;
  const media: SlotMedia = { name: `image.${extension}`, bytes, contentType, storageRef };
  return { media, items: [media], cleanup: null };
}
