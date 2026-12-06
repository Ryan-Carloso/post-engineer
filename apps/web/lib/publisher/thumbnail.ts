import { YOUTUBE_THUMBNAIL_MAX_BYTES, isThumbnailWarningCode } from '@/lib/contracts/thumbnail';
import { logger } from '@/lib/logger';
import { VIDEOS_BUCKET } from '@/lib/publisher/constants';
import type { SlotMedia } from '@/lib/publisher/publish-accounts';
import { errorMessageOf, scrubErrorText } from '@/lib/publisher/scrub-error';
import type { PublisherStore } from '@/lib/publisher/store-types';
import type { ThumbnailNotice } from '@/lib/publisher/owner-mail';
import type { AccountOutcome, MediaCleanup, PublishSlot } from '@/lib/publisher/types';
import { checkThumbnailBytes } from '@/lib/upload/youtube-thumbnail';

export interface ResolvedThumbnail {
  media: SlotMedia | null;
  unavailable: boolean;
}

export interface SlotThumbnail extends ResolvedThumbnail {
  uploadId: string | null;
  cleanup: MediaCleanup;
}

const NO_THUMBNAIL: SlotThumbnail = { media: null, unavailable: false, uploadId: null, cleanup: null };

function unavailable(slot: PublishSlot, reason: string, found: Pick<SlotThumbnail, 'uploadId' | 'cleanup'> = { uploadId: null, cleanup: null }): SlotThumbnail {
  logger.warn('[publisher] slot thumbnail unavailable, publishing without it', { slotId: slot.id, reason });
  return { media: null, unavailable: true, ...found };
}

export function thumbnailNotices(outcomes: AccountOutcome[]): ThumbnailNotice[] {
  const notices: ThumbnailNotice[] = [];
  for (const outcome of outcomes) {
    if (outcome.status !== 'published') continue;
    const code = (outcome.warnings ?? []).find(isThumbnailWarningCode);
    if (code !== undefined) notices.push({ provider: outcome.provider, accountId: outcome.accountId, code });
  }
  return notices;
}

async function readUploadBytes(store: PublisherStore, path: string): Promise<Uint8Array<ArrayBuffer>> {
  const file = await store.openVideoUpload(path, YOUTUBE_THUMBNAIL_MAX_BYTES);
  try {
    return new Uint8Array(await file.blob.arrayBuffer());
  } finally {
    await file.release();
  }
}

export async function resolveSlotThumbnail(store: PublisherStore, slot: PublishSlot): Promise<SlotThumbnail> {
  const uploadId = slot.thumbnailUploadId;
  if (uploadId === undefined || !slot.schedule.providers.includes('youtube')) return NO_THUMBNAIL;
  try {
    const row = await store.getVideoUpload(uploadId);
    if (row === null || row.user_id !== slot.userId) return unavailable(slot, 'thumbnail upload not found');
    if (row.status === 'pending') return unavailable(slot, 'thumbnail upload is not completed');
    if (row.storage_path === null || row.storage_path === '') return unavailable(slot, 'thumbnail upload has no stored file');
    const found = { uploadId, cleanup: { bucket: VIDEOS_BUCKET, path: row.storage_path } };
    const bytes = await readUploadBytes(store, row.storage_path);
    const contentType = row.detected_content_type ?? row.declared_content_type ?? '';
    const checked = checkThumbnailBytes(Buffer.from(bytes), contentType);
    if (!checked.ok) return unavailable(slot, checked.error, found);
    const name = checked.value.contentType === 'image/png' ? 'thumbnail.png' : 'thumbnail.jpg';
    return { media: { name, bytes, contentType: checked.value.contentType }, unavailable: false, ...found };
  } catch (error) {
    return unavailable(slot, scrubErrorText(errorMessageOf(error), 200));
  }
}

export async function discardSlotThumbnail(
  store: PublisherStore,
  slotId: string,
  thumbnail: SlotThumbnail,
  now: Date,
): Promise<void> {
  const { uploadId, cleanup } = thumbnail;
  if (uploadId === null || cleanup === null) return;
  try {
    if (!(await store.removeStorageObject(cleanup.bucket, cleanup.path))) {
      logger.warn('[publisher] slot thumbnail could not be removed', { slotId, bucket: cleanup.bucket });
      return;
    }
    await store.claimVideoUpload(uploadId, now);
  } catch (error) {
    logger.warn('[publisher] slot thumbnail cleanup failed', { slotId, reason: scrubErrorText(errorMessageOf(error), 200) });
  }
}
