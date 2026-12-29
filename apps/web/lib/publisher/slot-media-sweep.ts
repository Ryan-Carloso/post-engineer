import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { imageCleanup } from '@/lib/publisher/existing-media';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import { LIVE_UPLOAD_SLOT_STATUSES } from '@/lib/videos/scheduled-upload-slots';
import { removeMedia } from '@/lib/storage/media-store';
import { isUuid } from '@/lib/schedule-slot-id';

const SLOT_MEDIA_SWEEP_LIMIT = 50;

const PURGEABLE_STATUSES = ['published', 'failed', 'cancelled', 'expired'] as const;

interface ExpiringRow {
  id: string;
  user_id: string | null;
  media_kind: string | null;
  media_ref: string | null;
  media_refs: string[] | null;
  thumbnail_upload_id: string | null;
}

export type SlotMediaExpiryResult = 'removed' | 'failed';

async function removeImageObject(
  supabase: SupabaseClient,
  refs: SlotMediaRefs,
  path: string,
  now: Date,
): Promise<boolean> {
  const used = await usedByAnotherSlot(supabase, refs, path, now);
  if (used !== false) return used === true;
  let lastError: { message: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await removeMedia('uploads', [path], supabase);
    if (error === null) return true;
    lastError = error;
  }
  logger.error('[scheduler/slot-media-sweep] stored image could not be removed', lastError, { path });
  return false;
}

async function usedByAnotherSlot(
  supabase: SupabaseClient,
  refs: SlotMediaRefs,
  ref: string,
  now: Date,
): Promise<boolean | 'unknown'> {
  const others = supabase
    .from('scheduled_posts')
    .select('id')
    .eq('user_id', refs.userId)
    .neq('id', refs.slotId)
    .or(`status.in.(${LIVE_UPLOAD_SLOT_STATUSES.join(',')}),media_expires_at.gt.${now.toISOString()}`);
  const { data, error } = await (isUuid(ref)
    ? others.or(`media_ref.eq.${ref},thumbnail_upload_id.eq.${ref},media_refs.cs.{${ref}}`)
    : others.or(`media_ref.eq.${encodeURIComponent(ref)},media_refs.cs.{${JSON.stringify(ref)}}`)
  ).limit(1);
  if (error === null) return data.length > 0;
  logger.error('[scheduler/slot-media-sweep] shared media check failed; stored file kept', error, {
    slotId: refs.slotId,
  });
  return 'unknown';
}

async function removeUploadObject(
  supabase: SupabaseClient,
  refs: SlotMediaRefs,
  uploadId: string,
  now: Date,
): Promise<boolean> {
  if (!isUuid(uploadId)) {
    logger.warn('[scheduler/slot-media-sweep] upload ref is not an upload id; stored object not removed', { upload_id: uploadId });
    return true;
  }
  const { data, error } = await supabase
    .from('video_uploads')
    .select('storage_path, user_id')
    .eq('id', uploadId)
    .maybeSingle();
  if (error !== null) {
    logger.error('[scheduler/slot-media-sweep] upload lookup failed', error, { upload_id: uploadId });
    return false;
  }
  if (typeof data !== 'object' || data === null) return true;
  const row: Record<string, unknown> = { ...data };
  const path = safeStoragePath(row);
  if (path === null) return true;
  if (refs.userId === null || row.user_id !== refs.userId) return true;
  const used = await usedByAnotherSlot(supabase, refs, uploadId, now);
  if (used !== false) return used === true;
  const { error: removeError } = await createVideoUploadStorage(supabase).remove([path]);
  if (removeError === null) return true;
  logger.error('[scheduler/slot-media-sweep] stored upload could not be removed', removeError, { upload_id: uploadId });
  return false;
}

function safeStoragePath(row: Record<string, unknown>): string | null {
  const path = row.storage_path;
  if (typeof path !== 'string' || path === '') return null;
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return null;
  return path;
}

export interface SlotMediaRefs {
  slotId: string;
  userId: string | null;
  mediaKind: string | null;
  mediaRef: string | null;
  mediaRefs?: string[];
  thumbnailUploadId: string | null;
}

function allMediaRefs(refs: SlotMediaRefs): string[] {
  if (refs.mediaRefs !== undefined && refs.mediaRefs.length > 0) return refs.mediaRefs;
  if (refs.mediaRef === null) return [];
  return [refs.mediaRef];
}

export async function purgeSlotMedia(supabase: SupabaseClient, refs: SlotMediaRefs, now: Date): Promise<boolean> {
  let ok = true;
  const allRefs = allMediaRefs(refs);
  for (const ref of allRefs) {
    const image = imageCleanup({ mediaKind: refs.mediaKind, mediaRef: ref, userId: refs.userId });
    if (image !== null && !(await removeImageObject(supabase, refs, image.path, now))) ok = false;
    if (refs.mediaKind === 'upload') {
      if (!(await removeUploadObject(supabase, refs, ref, now))) ok = false;
    }
  }
  if (refs.thumbnailUploadId !== null) {
    if (!(await removeUploadObject(supabase, refs, refs.thumbnailUploadId, now))) ok = false;
  }
  return ok;
}

function refsOf(row: ExpiringRow): SlotMediaRefs {
  return {
    slotId: row.id,
    userId: row.user_id,
    mediaKind: row.media_kind,
    mediaRef: row.media_ref,
    mediaRefs: Array.isArray(row.media_refs) ? row.media_refs.filter((ref): ref is string => typeof ref === 'string') : [],
    thumbnailUploadId: row.thumbnail_upload_id,
  };
}

function expiringMedia(supabase: SupabaseClient, nowIso: string) {
  return supabase
    .from('scheduled_posts')
    .select('id, user_id, media_kind, media_ref, media_refs, thumbnail_upload_id')
    .in('status', [...PURGEABLE_STATUSES])
    .lte('media_expires_at', nowIso);
}

async function expireListedSlot(
  supabase: SupabaseClient,
  row: ExpiringRow,
  nowIso: string,
): Promise<SlotMediaExpiryResult> {
  if (!(await purgeSlotMedia(supabase, refsOf(row), new Date(nowIso)))) return 'failed';
  const { error } = await supabase
    .from('scheduled_posts')
    .update({
      media_expires_at: null,
      media_kind: null,
      media_ref: null,
      media_refs: [],
      media_content_type: null,
      thumbnail_upload_id: null,
    })
    .eq('id', row.id)
    .lte('media_expires_at', nowIso);
  if (error) {
    logger.error('[scheduler/slot-media-sweep] expired slot media could not be marked removed', error, {
      slotId: row.id,
    });
    return 'failed';
  }
  return 'removed';
}

export async function sweepExpiredSlotMedia(
  supabase: SupabaseClient,
  now: Date,
  limit: number = SLOT_MEDIA_SWEEP_LIMIT,
): Promise<number> {
  const nowIso = now.toISOString();
  const { data, error } = await expiringMedia(supabase, nowIso)
    .order('media_expires_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(limit);
  if (error) throw new Error(`expired slot media could not be listed: ${error.message}`);

  let removed = 0;
  for (const row of (data ?? []) as ExpiringRow[]) {
    if ((await expireListedSlot(supabase, row, nowIso)) === 'removed') removed += 1;
  }
  return removed;
}

export async function expireSlotMedia(
  supabase: SupabaseClient,
  slotId: string,
  now: Date,
): Promise<SlotMediaExpiryResult | 'not_expired'> {
  const nowIso = now.toISOString();
  const { data, error } = await expiringMedia(supabase, nowIso).eq('id', slotId).maybeSingle();
  if (error) throw new Error(`expired slot media could not be read: ${error.message}`);
  if (data === null) return 'not_expired';
  return expireListedSlot(supabase, data as ExpiringRow, nowIso);
}
