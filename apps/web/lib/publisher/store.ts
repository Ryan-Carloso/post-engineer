import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPlanAccountLimits } from '@/lib/publisher/plan';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { EXPIRE_BATCH_LIMIT, VIDEOS_BUCKET } from '@/lib/publisher/constants';
import { loadMastodonTextLimits } from '@/lib/publisher/mastodon-account-limits';
import { retainSlotMedia } from '@/lib/publisher/retain-slot-media';
import { markVideoScriptUsed } from '@/lib/video-scripts/mark-used';
import { redactCredentialFragments } from '@/lib/scrub';
import { mediaKey, readMedia, removeMedia } from '@/lib/storage/media-store';
import { headR2Object } from '@/lib/storage/r2-objects';
import { createVideoUploadStorage, signStoredObjectReadUrl } from '@/lib/videos/upload-storage';
import { StorageNotFoundError, type ExpiredSlot, type PublisherStore, type VideoUploadRecord } from '@/lib/publisher/store-types';
import { isRecord, optionalString, parseClaimedSlot } from '@/lib/publisher/types';

export class PublisherStoreError extends Error {
  constructor(operation: string, message: string) {
    super(`[publisher-store] ${operation} failed: ${redactCredentialFragments(message)}`);
    this.name = 'PublisherStoreError';
  }
}

async function headUploadsObject(supabase: SupabaseClient, path: string): Promise<{ sizeBytes: number } | null> {
  const head = await headR2Object(mediaKey('uploads', path));
  if (head !== null) return head;
  const slash = path.lastIndexOf('/');
  const dir = slash === -1 ? '' : path.slice(0, slash);
  const name = slash === -1 ? path : path.slice(slash + 1);
  const { data, error } = await supabase.storage.from('uploads').list(dir, { search: name, limit: 100 });
  if (error !== null) throw new PublisherStoreError('head storage object', error.message);
  if (data === null) return null;
  const entry = data.find((item) => item.name === name);
  const size = entry?.metadata?.size;
  return typeof size === 'number' ? { sizeBytes: size } : null;
}

async function headVideosObject(supabase: SupabaseClient, path: string): Promise<{ sizeBytes: number } | null> {
  const facts = await createVideoUploadStorage(supabase).inspect(path);
  return facts === null ? null : { sizeBytes: facts.sizeBytes };
}

function parseUpload(raw: unknown): VideoUploadRecord | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  return {
    id: raw.id,
    user_id: typeof raw.user_id === 'string' ? raw.user_id : '',
    status: typeof raw.status === 'string' ? raw.status : '',
    storage_path: optionalString(raw.storage_path),
    declared_content_type: optionalString(raw.declared_content_type),
    detected_content_type: optionalString(raw.detected_content_type),
    size_bytes:
      typeof raw.size_bytes === 'number' && Number.isFinite(raw.size_bytes) ? raw.size_bytes : null,
    consumed_at: optionalString(raw.consumed_at),
  };
}

export function createPublisherStore(supabase: SupabaseClient = createSupabaseServiceClient()): PublisherStore {
  return {
    async claimNextSlot(now, leaseSeconds) {
      const { data, error } = await supabase.rpc('claim_next_publish_slot', {
        p_now: now.toISOString(),
        p_lease: `${leaseSeconds} seconds`,
      });
      if (error) throw new PublisherStoreError('claim_next_publish_slot', error.message);
      if (data === null || data === undefined) return null;
      return parseClaimedSlot(data);
    },

    async expireInactiveReadySlots(now) {
      const { data, error } = await supabase.rpc('expire_inactive_ready_slots', {
        p_now: now.toISOString(),
        p_limit: EXPIRE_BATCH_LIMIT,
      });
      if (error) throw new PublisherStoreError('expire_inactive_ready_slots', error.message);
      if (!Array.isArray(data)) return [];
      return data.filter(isRecord).flatMap((row): ExpiredSlot[] =>
        typeof row.id === 'string'
          ? [
            {
              id: row.id,
              userId: optionalString(row.user_id),
              mediaKind: optionalString(row.media_kind),
              mediaRef: optionalString(row.media_ref),
            },
          ]
          : [],
      );
    },

    async personaBoundAccounts(personaId) {
      const { data, error } = await supabase
        .from('persona_default_accounts')
        .select('provider, provider_account_id')
        .eq('persona_id', personaId);
      if (error) throw new PublisherStoreError('persona_default_accounts read', error.message);
      const bound: Record<string, string[]> = {};
      for (const row of data ?? []) {
        if (typeof row.provider !== 'string' || typeof row.provider_account_id !== 'string') continue;
        if (row.provider_account_id === '') continue;
        (bound[row.provider] ??= []).push(row.provider_account_id);
      }
      return bound;
    },

    async mastodonTextLimits(userId, accountIds) {
      return loadMastodonTextLimits(supabase, userId, accountIds);
    },

    async accountPublishLimits(userId, schedule) {
      return loadPlanAccountLimits(supabase, userId, schedule);
    },

    async updateSlot(slotId, fields) {
      const { error } = await supabase.from('scheduled_posts').update(fields).eq('id', slotId);
      if (error) throw new PublisherStoreError('scheduled_posts update', error.message);
    },

    async getSlotMediaClaimedAt(slotId) {
      const { data, error } = await supabase.from('scheduled_posts').select('media_claimed_at').eq('id', slotId).maybeSingle();
      if (error) throw new PublisherStoreError('scheduled_posts read', error.message);
      if (data === null) return null;
      return typeof data.media_claimed_at === 'string' ? data.media_claimed_at : null;
    },

    async getVideoUpload(uploadId) {
      const { data, error } = await supabase.from('video_uploads').select('*').eq('id', uploadId).maybeSingle();
      if (error) throw new PublisherStoreError('video_uploads read', error.message);
      return parseUpload(data);
    },

    async claimVideoUpload(uploadId, now) {
      const { data, error } = await supabase
        .from('video_uploads')
        .update({ status: 'consumed', consumed_at: now.toISOString() })
        .eq('id', uploadId)
        .eq('status', 'ready')
        .select('*');
      if (error) throw new PublisherStoreError('video_uploads claim', error.message);
      return data === null || data.length === 0 ? null : parseUpload(data[0]);
    },

    async downloadStorageObject(bucket, path) {
      let bytes: Uint8Array<ArrayBuffer> | null;
      try {
        bytes = await readMedia('uploads', path, supabase);
      } catch (error) {
        throw new PublisherStoreError('storage download', error instanceof Error ? error.message : String(error));
      }
      if (bytes === null) throw new StorageNotFoundError(bucket);
      return bytes;
    },

    async openVideoUpload(path, maxBytes) {
      const file = await createVideoUploadStorage(supabase).open(path, maxBytes);
      if (file === null) throw new StorageNotFoundError(VIDEOS_BUCKET);
      return file;
    },

    async inspectVideoUpload(path) {
      const storage = createVideoUploadStorage(supabase);
      return storage.inspectRanged ? storage.inspectRanged(path) : storage.inspect(path);
    },

    async headStorageObject(bucket, path) {
      if (bucket === 'uploads') return headUploadsObject(supabase, path);
      if (bucket === 'videos') return headVideosObject(supabase, path);
      throw new PublisherStoreError('head storage object', `unsupported bucket "${bucket}"`);
    },

    async signStoredMediaUrl(bucket, path, ttlSeconds) {
      if (bucket !== 'videos' && bucket !== 'uploads') {
        throw new PublisherStoreError('sign stored media url', `unsupported bucket "${bucket}"`);
      }
      return signStoredObjectReadUrl(bucket, path, ttlSeconds, supabase);
    },

    async removeStorageObject(bucket, path) {
      if (bucket === VIDEOS_BUCKET) return (await createVideoUploadStorage(supabase).remove([path])).error === null;
      return (await removeMedia('uploads', [path], supabase)).error === null;
    },

    async retainSlotMedia(slotId, now) {
      await retainSlotMedia(supabase, slotId, now);
    },

    async markScriptUsed(scriptId, userId) {
      await markVideoScriptUsed(supabase, userId, scriptId, 'publisher');
    },
  };
}
