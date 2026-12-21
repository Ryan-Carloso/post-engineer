import type { PublishSlot, PublishSchedule } from '@/lib/publisher/types';
import type { MastodonTextLimitsByAccount } from '@/lib/publisher/mastodon-account-limits';
import type { AccountPublishLimits } from '@/lib/publisher/account-limits';
import type { MediaFile } from '@/lib/storage/media-file';

export interface VideoUploadRecord {
  id: string;
  user_id: string;
  status: string;
  storage_path: string | null;
  declared_content_type: string | null;
  detected_content_type: string | null;
  size_bytes: number | null;
  consumed_at: string | null;
}

export interface ExpiredSlot {
  id: string;
  userId: string | null;
  mediaKind: string | null;
  mediaRef: string | null;
}

export class StorageNotFoundError extends Error {
  constructor(bucket: string) {
    super(`storage object not found in ${bucket}`);
    this.name = 'StorageNotFoundError';
  }
}

export interface PublisherStore {
  claimNextSlot(now: Date, leaseSeconds: number): Promise<PublishSlot | null>;
  expireInactiveReadySlots(now: Date): Promise<ExpiredSlot[]>;
  personaBoundAccounts(personaId: string): Promise<Record<string, string[]>>;
  mastodonTextLimits?(userId: string | null, accountIds: readonly string[]): Promise<MastodonTextLimitsByAccount>;
  accountPublishLimits?(
    userId: string,
    schedule: Pick<PublishSchedule, 'providers' | 'accountIds'>,
  ): Promise<Record<string, AccountPublishLimits>>;
  updateSlot(slotId: string, fields: Record<string, unknown>): Promise<void>;
  getSlotMediaClaimedAt(slotId: string): Promise<string | null>;
  getVideoUpload(uploadId: string): Promise<VideoUploadRecord | null>;
  claimVideoUpload(uploadId: string, now: Date): Promise<VideoUploadRecord | null>;
  downloadStorageObject(bucket: string, path: string): Promise<Uint8Array<ArrayBuffer>>;
  openVideoUpload(path: string, maxBytes: number): Promise<MediaFile>;
  inspectVideoUpload?(path: string): Promise<{ sizeBytes: number; header: Buffer } | null>;
  headStorageObject?(bucket: string, path: string): Promise<{ sizeBytes: number } | null>;
  signStoredMediaUrl?(bucket: string, path: string, ttlSeconds: number): Promise<string>;
  removeStorageObject(bucket: string, path: string): Promise<boolean>;
  retainSlotMedia(slotId: string, now: Date): Promise<void>;
  markScriptUsed(scriptId: string, userId: string): Promise<void>;
}
