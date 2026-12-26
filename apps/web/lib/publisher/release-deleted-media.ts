import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { syncMediaExpiry } from '@/lib/dispatch/media-expiry';
import { logger } from '@/lib/logger';
import { imageCleanup } from '@/lib/publisher/existing-media';
import { isUuid } from '@/lib/schedule-slot-id';
import { removeMedia } from '@/lib/storage/media-store';
import type { Database } from '@/lib/supabase/database.gen';
import { uploadHoldUntil } from '@/lib/videos/upload-expiry';

const REF_CHUNK_SIZE = 50;
const LOOKUP_ROW_CAP = 1000;

export type DeletedSlotMedia = Pick<
  Database['public']['Tables']['scheduled_posts']['Row'],
  'status' | 'media_kind' | 'media_ref' | 'thumbnail_upload_id'
>;

type ServiceClient = SupabaseClient<Database>;
type RefKind = 'upload' | 'image';

function collectRefs(slots: readonly DeletedSlotMedia[], userId: string): Record<RefKind, string[]> {
  const uploads = new Set<string>();
  const images = new Set<string>();
  const publishingImages = new Set<string>();
  for (const slot of slots) {
    if (slot.thumbnail_upload_id !== null) uploads.add(slot.thumbnail_upload_id);
    if (slot.media_kind === 'upload' && slot.media_ref !== null && isUuid(slot.media_ref)) uploads.add(slot.media_ref);
    const image = imageCleanup({ mediaKind: slot.media_kind, mediaRef: slot.media_ref, userId });
    if (image !== null) (slot.status === 'publishing' ? publishingImages : images).add(image.path);
  }
  return { upload: [...uploads], image: [...images].filter((path) => !publishingImages.has(path)) };
}

async function unusedRefs(service: ServiceClient, userId: string, kind: RefKind, refs: string[]): Promise<string[]> {
  const owned = service.from('scheduled_posts').select('media_ref, thumbnail_upload_id').eq('user_id', userId);
  const list = refs.join(',');
  const { data, error } = await (kind === 'upload'
    ? owned.or(`media_ref.in.(${list}),thumbnail_upload_id.in.(${list})`)
    : owned.in('media_ref', refs)
  ).limit(LOOKUP_ROW_CAP);
  if (error !== null) {
    logger.error('[persona-media] shared media check failed; stored files kept', error, { user_id: userId, refs });
    return [];
  }
  if (data.length >= LOOKUP_ROW_CAP) {
    logger.warn('[persona-media] too many posts share these files; stored files kept', { user_id: userId, refs });
    return [];
  }
  const held = new Set(data.flatMap((row) => [row.media_ref, row.thumbnail_upload_id]));
  return refs.filter((ref) => !held.has(ref));
}

async function expireConsumedUploads(service: ServiceClient, userId: string, uploadIds: string[]): Promise<void> {
  const expiresAt = uploadHoldUntil(new Date());
  const { data, error } = await service
    .from('video_uploads')
    .update({ status: 'ready', consumed_at: null, expires_at: expiresAt })
    .in('id', uploadIds)
    .eq('user_id', userId)
    .eq('status', 'consumed')
    .select('id');
  if (error !== null) {
    logger.error('[persona-media] stored uploads could not be set to expire', error, { user_id: userId, uploadIds });
    return;
  }
  await Promise.all(data.map((row) => syncMediaExpiry('video_upload', row.id, expiresAt)));
}

async function removeImages(service: ServiceClient, userId: string, paths: string[]): Promise<void> {
  const { error } = await removeMedia('uploads', paths, service);
  if (error !== null) logger.error('[persona-media] stored images could not be removed', error, { user_id: userId, paths });
}

export async function releaseDeletedSlotMedia(
  service: ServiceClient,
  userId: string,
  slots: readonly DeletedSlotMedia[],
): Promise<void> {
  const refs = collectRefs(slots, userId);
  for (const kind of ['upload', 'image'] as const) {
    for (let start = 0; start < refs[kind].length; start += REF_CHUNK_SIZE) {
      const unused = await unusedRefs(service, userId, kind, refs[kind].slice(start, start + REF_CHUNK_SIZE));
      if (unused.length === 0) continue;
      await (kind === 'upload' ? expireConsumedUploads : removeImages)(service, userId, unused);
    }
  }
}
