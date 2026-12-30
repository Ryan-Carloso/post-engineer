import type { SupabaseClient } from '@supabase/supabase-js';

import { isTitleProvider } from '@/lib/contracts/providers';
import { ValidationError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { assertWordpressAccountConstraints, mediaConstraintFactsFromUpload } from '@/lib/publisher/account-constraints';
import { PublishPlanError, loadPlanAccountLimits } from '@/lib/publisher/plan';
import { validatePublishExistingPlan } from '@/app/api/media/publish-existing/plan-validation';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import { uploadHoldUntil } from '@/lib/videos/upload-expiry';
import { UPLOAD_SLOT_REFERENCE_INDEX, uploadAlreadyScheduledError } from '@/lib/videos/upload-slot-reference';
import type { PublishUploadedInput } from '@/lib/videos/publish-uploaded';
import { VideoUploadError, assertUploadFitsProviders, loadOwnedUpload, rejectIfExpired, verifyStoredUpload, type VideoUploadRow, type VideoUploadStorage, type VideoUploadStore } from '@/lib/videos/signed-upload';
import { scheduleAccountColumns } from '@/app/api/media/publish-existing/account-columns';
import { violatedConstraint } from '@/app/api/media/publish-existing/constraint-violations';
import { loadMastodonAccountLimits, validateMastodonMediaLimitsForAccounts, type MastodonLimitsByAccount } from '@/lib/publisher/mastodon-limits';
import { buildSlotRows } from '@/app/api/media/publish-existing/slot-rows';

export interface DirectSlotDeps {
  supabase: SupabaseClient;
  store: VideoUploadStore;
  storage: VideoUploadStorage;
  syncDispatch: (slotId: string) => Promise<unknown>;
  seedNative: (slotId: string) => Promise<unknown>;
  clock: () => Date;
  newId: () => string;
}

export interface DirectSlot {
  id: string;
  slotAt: string;
  status: 'ready';
}

export function directSlotText(input: PublishUploadedInput): { title: string | null; description: string } {
  const title = input.title?.trim() ? input.title.trim() : null;
  const description = input.description?.trim() ? input.description.trim() : '';
  const caption = input.caption?.trim() ? input.caption.trim() : '';
  if (isTitleProvider(input.provider)) return { title, description };
  if (input.provider === 'pinterest') return { title, description: description === '' ? caption : description };
  return { title, description: caption };
}

function planField(input: PublishUploadedInput, message: string): string {
  if (message.includes('tag')) return 'tags';
  if (message.includes('board')) return 'boardId';
  if (message.includes('description')) return isTitleProvider(input.provider) || input.provider === 'pinterest' ? 'description' : 'caption';
  if (message.includes('media')) return 'uploadId';
  if (message.includes('account')) return 'accountIds';
  if (message.includes('title')) return 'title';
  return 'provider';
}

function accountRecord(provider: SocialProvider, accountIds: string[]): Record<SocialProvider, string[]> {
  return Object.fromEntries(SOCIAL_PROVIDERS.map((name) => [name, name === provider ? accountIds : []])) as Record<SocialProvider, string[]>;
}

async function validateDirectPlan(
  deps: DirectSlotDeps,
  userId: string,
  input: PublishUploadedInput,
  text: { title: string | null; description: string },
  row: VideoUploadRow,
  mastodonAccountLimits?: MastodonLimitsByAccount,
): Promise<void> {
  const accountIds = accountRecord(input.provider, input.accountIds);
  try {
    const accountLimits = await loadPlanAccountLimits(deps.supabase, userId, {
      providers: [input.provider],
      accountIds,
    });
    validatePublishExistingPlan({
      userId,
      personaId: input.personaId,
      providers: [input.provider],
      accountIds,
      accountLimits,
      pinterestBoardId: input.boardId?.trim() ? input.boardId.trim() : null,
      title: text.title ?? '',
      description: text.description,
      youtubeTags: input.provider === 'youtube' ? (input.tags ?? null) : null,
      youtubePrivacy: input.provider === 'youtube' ? (input.privacyStatus ?? null) : null,
      mediaKind: 'upload',
      mediaRef: input.uploadId,
      mediaContentType: row.detected_content_type ?? row.declared_content_type ?? null,
      mediaSizeBytes: row.size_bytes,
      requireMedia: true,
      ...(mastodonAccountLimits === undefined ? {} : { mastodonAccountLimits }),
    });
  } catch (error) {
    if (error instanceof PublishPlanError) throw new ValidationError(error.message, planField(input, error.message));
    throw error;
  }
}

function validateDirectMedia(
  input: PublishUploadedInput,
  row: VideoUploadRow,
  mastodonAccountLimits?: MastodonLimitsByAccount,
): void {
  if (mastodonAccountLimits === undefined) return;
  const contentType = row.detected_content_type ?? row.declared_content_type;
  try {
    if (contentType === null || row.size_bytes === null) {
      throw new PublishPlanError('mastodon publish media type or size could not be confirmed');
    }
    validateMastodonMediaLimitsForAccounts(input.accountIds, mastodonAccountLimits, {
      contentType,
      sizeBytes: row.size_bytes,
    });
  } catch (error) {
    if (error instanceof PublishPlanError) throw new ValidationError(error.message, planField(input, error.message));
    throw error;
  }
}

async function loadPublishableUpload(deps: DirectSlotDeps, userId: string, input: PublishUploadedInput, now: Date): Promise<VideoUploadRow> {
  const row = await loadOwnedUpload(deps.store, userId, input.uploadId, 'media');
  if (row.status === 'consumed') {
    throw new VideoUploadError('This video upload was already used to publish.', 409, 'VIDEO_UPLOAD_CONSUMED');
  }
  await rejectIfExpired(deps.storage, row, now);
  if (row.status === 'pending') {
    throw new VideoUploadError('This video upload is not completed yet. Complete it before publishing.', 409, 'VIDEO_UPLOAD_NOT_READY');
  }
  assertUploadFitsProviders(row, [input.provider]);
  await verifyStoredUpload(deps.storage, row);
  return row;
}

async function insertSchedule(deps: DirectSlotDeps, userId: string, input: PublishUploadedInput, scheduleId: string, slotAt: string): Promise<void> {
  const { error } = await deps.supabase.from('schedules').insert({
    id: scheduleId,
    user_id: userId,
    persona_id: input.personaId,
    providers: [input.provider],
    ...scheduleAccountColumns({ [input.provider]: input.accountIds }),
    pinterest_board_id: input.provider === 'pinterest' && input.boardId?.trim() ? input.boardId.trim() : null,
    days_of_week: null,
    start_hour: null,
    end_hour: null,
    posts_per_day: 1,
    times: [slotAt.slice(11, 16)],
    timezone: 'UTC',
    scheduled_at: null,
    active: true,
    publish_mode: 'asap',
  });
  if (error) throw new Error(`direct publish schedule insert failed: ${error.message}`);
}

async function insertSlot(
  deps: DirectSlotDeps,
  userId: string,
  input: PublishUploadedInput,
  row: VideoUploadRow,
  scheduleId: string,
  slotAt: string,
  text: { title: string | null; description: string },
): Promise<string> {
  const [slotRow] = buildSlotRows({
    slots: [{ slotAtISO: slotAt, dayIndex: 0, timeIndex: 0 }],
    title: text.title ?? '',
    description: text.description,
    scheduleId,
    userId,
    firstComment: input.firstComment ?? null,
    youtubeTags: input.provider === 'youtube' ? input.tags : undefined,
    youtubePrivacy: input.provider === 'youtube' ? input.privacyStatus : undefined,
    thumbnailUploadId: undefined,
    scheduleMode: 'site',
  });
  const { data, error } = await deps.supabase
    .from('scheduled_posts')
    .insert({
      ...slotRow,
      title: text.title,
      status: 'ready',
      media_kind: 'upload',
      media_ref: row.id,
      media_refs: [row.id],
      media_content_type: row.detected_content_type ?? row.declared_content_type ?? 'video/mp4',
    })
    .select('id')
    .single();
  if (error || data === null) {
    const removed = await deps.supabase.from('schedules').delete().eq('id', scheduleId).eq('user_id', userId);
    if (removed.error) logger.error('[publish-by-id] schedule cleanup failed', removed.error, { schedule_id: scheduleId, user_id: userId });
    if (violatedConstraint(error) === UPLOAD_SLOT_REFERENCE_INDEX) throw uploadAlreadyScheduledError();
    throw new Error(`direct publish slot insert failed: ${error?.message ?? 'no row returned'}`);
  }
  return String((data as { id: unknown }).id);
}

async function syncDispatchQuietly(deps: DirectSlotDeps, slotId: string, logId: string): Promise<void> {
  try {
    await deps.syncDispatch(slotId);
  } catch (error) {
    logger.warn('[publish-by-id] slot dispatch sync failed', {
      logId,
      metadata: { slotId, error: error instanceof Error ? error.message : String(error) },
    });
  }
}

export async function queueDirectPublish(
  deps: DirectSlotDeps,
  userId: string,
  input: PublishUploadedInput,
  logId: string,
): Promise<DirectSlot> {
  const text = directSlotText(input);
  let mastodonAccountLimits: MastodonLimitsByAccount | undefined;
  if (input.provider === 'mastodon') {
    try {
      mastodonAccountLimits = await loadMastodonAccountLimits(deps.supabase, userId, input.accountIds);
    } catch (error) {
      if (error instanceof PublishPlanError) throw new ValidationError(error.message, planField(input, error.message));
      throw error;
    }
  }
  const now = deps.clock();
  const row = await loadPublishableUpload(deps, userId, input, now);
  validateDirectMedia(input, row, mastodonAccountLimits);
  await validateDirectPlan(deps, userId, input, text, row, mastodonAccountLimits);
  if (input.provider === 'wordpress') {
    try {
      await assertWordpressAccountConstraints(
        deps.supabase,
        userId,
        'wordpress',
        input.accountIds,
        mediaConstraintFactsFromUpload(row),
      );
    } catch (error) {
      if (error instanceof PublishPlanError) throw new ValidationError(error.message, planField(input, error.message));
      throw error;
    }
  }
  const slotAt = now.toISOString();
  const extended = await deps.store.updateUpload(row.id, 'ready', {
    expires_at: uploadHoldUntil(now),
  });
  if (!extended) {
    throw new VideoUploadError('This video upload was already used to publish.', 409, 'VIDEO_UPLOAD_CONSUMED');
  }
  const scheduleId = deps.newId();
  await insertSchedule(deps, userId, input, scheduleId, slotAt);
  const slotId = await insertSlot(deps, userId, input, row, scheduleId, slotAt, text);
  await deps.seedNative(slotId);
  await syncDispatchQuietly(deps, slotId, logId);
  logger.info('[publish-by-id] slot queued', { logId, metadata: { slotId, upload_id: row.id, provider: input.provider } });
  return { id: slotId, slotAt, status: 'ready' };
}

