import { after, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { syncMetricsAlarm } from '@/lib/metrics/metrics-alarm';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { SCHEDULE_ACCOUNT_COLUMNS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import { reachableByOperation, statusSources } from '@/lib/contracts/slot-lifecycle';
import { isUserAccountErrorCode } from '@/lib/upload/account-error-codes';
import { allAccountsPublished } from '@/lib/publisher/media-retention';
import { retainSlotMedia } from '@/lib/publisher/retain-slot-media';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { youtubePublishOptions } from '@/lib/publisher/text';
import {
  VIDEO_UPLOAD_TTL_MS,
  VideoUploadError,
  type VideoUploadRow,
  createSupabaseVideoUploadStore,
} from '@/lib/videos/signed-upload';
import { readThumbnailUpload } from '@/lib/videos/thumbnail-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import { markVideoScriptUsed } from '@/lib/video-scripts/mark-used';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import {
  asapScopeKey,
  claimAsapLedger,
  hasGrantedAccounts,
  PartialPublishError,
  publishHeldMedia,
  releaseAsapLedger,
  type AsapLedger,
  type ProviderPublish,
} from '@/app/api/media/publish-existing/asap';
import type { PublishExistingContext } from '@/app/api/media/publish-existing/context';
import { ExistingMediaError } from '@/app/api/media/publish-existing/media-resolve';
import { readMedia } from '@/lib/storage/media-store';
import type { HeldPublishExistingRequest } from '@/app/api/media/publish-existing/schema';
import type { Provider } from '@/app/api/media/publish-existing/providers-validation';
import { PublishPlanError } from '@/lib/publisher/plan';
import { fieldForPlanError } from '../owned-slot';
import { validateStoredPublishSlot } from '@/lib/publisher/required-fields';

const HELD_PUBLISH_LEASE_MS = 30 * 60 * 1000;

export interface HeldSlot {
  id: string;
  schedule_id: string;
  status: string;
  title: string | null;
  description: string | null;
  slot_at: string;
  media_ref: string | null;
  media_kind: string | null;
  media_content_type: string | null;
  first_comment: string | null;
  youtube_tags: string[] | null;
  youtube_privacy: string | null;
  thumbnail_upload_id: string | null;
  script_id: string | null;
}

interface PublishScheduleRow {
  id: string;
  user_id: string;
  persona_id: string | null;
  providers: string[] | null;
  pinterest_board_id: string | null;
  [column: string]: unknown;
}

type SlotOutcome = Record<string, unknown>;

function toSlotOutcomes(publishes: ProviderPublish[]): SlotOutcome[] {
  const outcomes: SlotOutcome[] = [];
  for (const publish of publishes) {
    for (const result of publish.results) {
      const code = result.success ? null : (result.errorCode ?? 'publish_unknown');
      const outcome: SlotOutcome = {
        provider: publish.provider,
        accountId: result.accountId,
        status: result.success ? 'published' : 'failed',
        code,
        requiresUser: result.success ? false : isUserAccountErrorCode(code ?? 'publish_unknown'),
        notice: null,
        error: result.success ? null : (result.error ?? null),
      };
      for (const field of ['videoUrl', 'permalink', 'postId', 'videoId'] as const) {
        const value = result[field];
        if (typeof value === 'string' && value.length > 0) outcome[field] = value;
      }
      outcomes.push(outcome);
    }
  }
  return outcomes;
}

async function keepHeldMedia(client: SupabaseClient, slotId: string, userId: string): Promise<void> {
  try {
    await retainSlotMedia(client, slotId, new Date());
  } catch (error) {
    logger.error('[api/schedule/slots] held slot media could not be kept for a retry', error, { slotId, userId });
  }
}

function heldFailureReason(outcomes: SlotOutcome[]): string {
  const failed = outcomes.find((outcome) => outcome.status === 'failed');
  const reason = typeof failed?.error === 'string' && failed.error !== '' ? failed.error : 'publish reported account failure';
  return scrubErrorText(`publish failed: ${reason}`, 200);
}

async function loadPublishSchedule(
  supabase: SupabaseClient,
  scheduleId: string,
  userId: string,
  route: string,
): Promise<PublishScheduleRow | NextResponse> {
  const columns = ['id', 'user_id', 'persona_id', 'providers', 'pinterest_board_id', ...Object.values(SCHEDULE_ACCOUNT_COLUMNS)].join(', ');
  const { data: schedule, error } = await supabase
    .from('schedules')
    .select(columns)
    .eq('id', scheduleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[api/schedule/slots] publish schedule lookup failed', error, { scheduleId, userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  if (!schedule) {
    return apiErrorResponse(404, 'Slot not found.', { route });
  }
  return schedule as unknown as PublishScheduleRow;
}

async function resolveHeldMedia(
  supabase: SupabaseClient,
  userId: string,
  slot: HeldSlot,
): Promise<{ uploadRow: NonNullable<PublishExistingContext['uploadRow']>; image: null } | { uploadRow: null; image: NonNullable<PublishExistingContext['image']> }> {
  if (slot.media_kind === 'upload' && slot.media_ref !== null) {
    const store = createSupabaseVideoUploadStore();
    const uploadRow = await store.getUpload(slot.media_ref);
    if (uploadRow === null || uploadRow.user_id !== userId) {
      throw new VideoUploadError('Video upload not found.', 404, 'VIDEO_UPLOAD_NOT_FOUND');
    }
    return { uploadRow, image: null };
  }
  if (slot.media_kind === 'image' && slot.media_ref !== null) {
    const contentType = slot.media_content_type;
    if (contentType !== 'image/jpeg' && contentType !== 'image/png') {
      throw new ExistingMediaError(formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), 500, 'MEDIA_CONTENT_TYPE_UNKNOWN');
    }
    const bytes = await readMedia('uploads', slot.media_ref, supabase);
    if (bytes === null) {
      throw new VideoUploadError('The stored image for this post is missing. Schedule the post again with the image.', 400, 'VIDEO_UPLOAD_FILE_MISSING');
    }
    return { uploadRow: null, image: { buffer: Buffer.from(bytes), contentType } };
  }
  throw new VideoUploadError('This slot has no uploaded media.', 400, 'VIDEO_UPLOAD_NOT_FOUND');
}

async function resolveHeldThumbnail(
  slot: HeldSlot,
  userId: string,
): Promise<{ row: VideoUploadRow | null; media: YoutubeThumbnail | null }> {
  if (slot.thumbnail_upload_id === null) return { row: null, media: null };
  try {
    const row = await createSupabaseVideoUploadStore().getUpload(slot.thumbnail_upload_id);
    if (row === null || row.user_id !== userId) throw new VideoUploadError('Thumbnail upload not found.', 404, 'VIDEO_UPLOAD_NOT_FOUND');
    return { row, media: await readThumbnailUpload(createVideoUploadStorage(), row) };
  } catch (error) {
    logger.warn('[api/schedule/slots] held slot thumbnail could not be read, publishing without it', {
      slotId: slot.id,
      userId,
      reason: scrubErrorText(error instanceof Error ? error.message : String(error), 200),
    });
    return { row: null, media: null };
  }
}

function mediaErrorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof PublishPlanError) {
    return apiErrorResponse(409, error.message, {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: fieldForPlanError(error.message),
    });
  }
  if (error instanceof ExistingMediaError || error instanceof VideoUploadError) {
    return apiErrorResponse(error.status, error.message, { route, code: error.code });
  }
  return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
    route,
    code: ERROR_CODES.INTERNAL_ERROR,
  });
}

function heldYoutubeOptions(slot: HeldSlot): { tags: string[]; privacyStatus: string } {
  return youtubePublishOptions(slot.title ?? '', slot.youtube_tags, slot.youtube_privacy);
}

async function validateHeldPlan(
  serviceClient: SupabaseClient,
  slot: HeldSlot,
  schedule: PublishScheduleRow,
  userId: string,
  route: string,
): Promise<NextResponse | null> {
  try {
    await validateStoredPublishSlot(serviceClient, slot, schedule);
    return null;
  } catch (error) {
    if (error instanceof PublishPlanError) {
      return apiErrorResponse(409, error.message, {
        route,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: fieldForPlanError(error.message),
      });
    }
    logger.error('[api/schedule/slots] held publish plan validation failed', error, { slotId: slot.id, userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

async function noteHeldPublished(serviceClient: SupabaseClient, userId: string, slot: HeldSlot): Promise<void> {
  if (slot.script_id !== null) await markVideoScriptUsed(serviceClient, userId, slot.script_id, 'api/schedule/slots');
  after(() => syncMetricsAlarm(userId));
}

function heldPersonaId(schedule: PublishScheduleRow): string | null {
  return schedule.persona_id;
}

export async function publishHeldSlot(options: {
  request: Request;
  serviceClient: SupabaseClient;
  userId: string;
  slot: HeldSlot;
  route: string;
}): Promise<NextResponse> {
  const { request, serviceClient, userId, slot, route } = options;
  const scheduleOrError = await loadPublishSchedule(serviceClient, slot.schedule_id, userId, route);
  if (scheduleOrError instanceof NextResponse) return scheduleOrError;
  const schedule = scheduleOrError;
  const planFailure = await validateHeldPlan(serviceClient, slot, schedule, userId, route);
  if (planFailure !== null) return planFailure;
  const knownProviders = SOCIAL_PROVIDERS as ReadonlyArray<string>;
  const providers = (schedule.providers ?? []).filter((provider): provider is Provider => knownProviders.includes(provider));
  const accountIds = {} as Record<Provider, string[]>;
  for (const [provider, column] of Object.entries(SCHEDULE_ACCOUNT_COLUMNS) as Array<[Provider, string]>) {
    const value = schedule[column];
    accountIds[provider] = Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  }

  if (slot.media_kind === 'upload' && slot.media_ref !== null) {
    const uploadStore = createSupabaseVideoUploadStore();
    const extended = await uploadStore.updateUpload(slot.media_ref, 'ready', {
      expires_at: new Date(Date.now() + VIDEO_UPLOAD_TTL_MS).toISOString(),
    });
    if (!extended) {
      return apiErrorResponse(409, errorMessage(ERROR_CODES.VIDEO_UPLOAD_CONSUMED), {
        route,
        code: ERROR_CODES.VIDEO_UPLOAD_CONSUMED,
      });
    }
  }

  let media: Awaited<ReturnType<typeof resolveHeldMedia>>;
  let aiLabel = false;
  try {
    media = await resolveHeldMedia(serviceClient, userId, slot);
    if (schedule.persona_id !== null) {
      const { data: personaRow, error: personaError } = await serviceClient
        .from('personas')
        .select('ai_label')
        .eq('id', schedule.persona_id)
        .eq('user_id', userId)
        .maybeSingle();
      if (personaError) throw personaError;
      aiLabel = (personaRow as { ai_label?: unknown } | null)?.ai_label === true;
    }
  } catch (error) {
    if (error instanceof ExistingMediaError || error instanceof VideoUploadError) {
      return mediaErrorResponse(error, route);
    }
    logger.error('[api/schedule/slots] held media lookup failed', error, { slotId: slot.id, userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }

  const heldThumbnail = await resolveHeldThumbnail(slot, userId);
  const input: HeldPublishExistingRequest = {
    media:
      slot.media_kind === 'upload' && slot.media_ref !== null
        ? { kind: 'upload', uploadId: slot.media_ref }
        : { kind: 'image', imageData: '', contentType: media.image?.contentType ?? 'image/jpeg' },
    title: slot.title ?? '',
    description: slot.description ?? '',
    personaId: heldPersonaId(schedule),
    publishing: {
      mode: 'asap',
      providers,
      accounts: undefined,
      schedule: undefined,
      pinterestBoardId: schedule.pinterest_board_id,
    },
    ...heldYoutubeOptions(slot),
    caption: undefined,
    firstComment: slot.first_comment ?? null,
    promptVersionId: undefined,
    thumbnailUploadId: slot.thumbnail_upload_id ?? undefined,
    scriptId: slot.script_id ?? undefined,
    idempotencyKey: undefined,
  };
  const ctx: PublishExistingContext = {
    aiLabel,
    holdsAtGate: true,
    route,
    supabase: serviceClient,
    userId,
    request,
    input,
    accountIds,
    reconnectWarning: null,
    copyWarning: null,
    uploadRow: media.uploadRow,
    image: media.image,
    thumbnailRow: heldThumbnail.row,
    thumbnail: heldThumbnail.media,
    logId: logger.generateLogId(),
    startTime: Date.now(),
  };

  let ledger: AsapLedger | null = null;
  try {
    ledger = await claimAsapLedger(asapScopeKey(slot.id), userId, providers, accountIds);
  } catch (error) {
    logger.error('[api/schedule/slots] publish ledger claim failed', error, { slotId: slot.id, userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  if (!hasGrantedAccounts(ledger)) {
    await releaseAsapLedger(ledger, new Error('The accounts for this post are busy with another publish.'));
    return apiErrorResponse(409, 'The accounts for this post are busy with another publish. Try again in a moment.', {
      route,
    });
  }

  const { error: claimError } = await serviceClient
    .from('scheduled_posts')
    .update({
      status: 'publishing',
      publish_not_before: new Date(Date.now() + HELD_PUBLISH_LEASE_MS).toISOString(),
    })
    .eq('id', slot.id)
    .eq('user_id', userId)
    .in('status', [...statusSources('approveHeld')])
    .select('id')
    .single();
  if (claimError) {
    await releaseAsapLedger(ledger, claimError);
    if ((claimError as { code?: string }).code === 'PGRST116') {
      return apiErrorResponse(409, 'Only an awaiting-approval slot can be approved.', {
        route,
        code: ERROR_CODES.SLOT_NOT_AWAITING_APPROVAL,
        metadata: { status: slot.status },
        extra: { status: slot.status, reachableByOperation: reachableByOperation(slot.status) },
      });
    }
    logger.error('[api/schedule/slots] held slot claim failed', claimError, { slotId: slot.id, userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  await syncSlotDispatch(slot.id);

  let publishes: ProviderPublish[];
  try {
    publishes = await publishHeldMedia(ctx, ledger, true);
  } catch (error) {
    const partial = error instanceof PartialPublishError ? error.publishes : [];
    const partialOutcomes = toSlotOutcomes(partial);
    if (partialOutcomes.some((outcome) => outcome.status === 'published')) {
      const { error: partialError } = await serviceClient
        .from('scheduled_posts')
        .update({
          status: 'published',
          publish_outcomes: partialOutcomes,
          published_at: new Date().toISOString(),
        })
        .eq('id', slot.id)
        .eq('user_id', userId)
        .in('status', [...statusSources('finishPublish')])
        .select('id')
        .single();
      if (partialError) {
        logger.error('[api/schedule/slots] held slot partial outcome save failed', partialError, { slotId: slot.id, userId });
        await releaseAsapLedger(ledger, error);
        return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
          route,
          code: ERROR_CODES.INTERNAL_ERROR,
        });
      }
      logger.error('[api/schedule/slots] held publish stopped part-way after publishing', error, { slotId: slot.id, userId });
      await syncSlotDispatch(slot.id);
      await noteHeldPublished(serviceClient, userId, slot);
      await keepHeldMedia(serviceClient, slot.id, userId);
      await releaseAsapLedger(ledger, error);
      return NextResponse.json({ success: true, status: 'published', publishes: partial });
    }
    await serviceClient
      .from('scheduled_posts')
      .update({ status: 'awaiting_approval', publish_not_before: null })
      .eq('id', slot.id)
      .eq('user_id', userId)
      .in('status', [...statusSources('releaseHeld')]);
    await syncSlotDispatch(slot.id);
    await keepHeldMedia(serviceClient, slot.id, userId);
    await releaseAsapLedger(ledger, error);
    return mediaErrorResponse(error, route);
  }

  const outcomes = toSlotOutcomes(publishes);
  const anyPublished = outcomes.some((outcome) => outcome.status === 'published');
  const finalStatus = anyPublished ? 'published' : 'failed';
  const { error: finalError } = await serviceClient
    .from('scheduled_posts')
    .update({
      status: finalStatus,
      publish_outcomes: outcomes,
      ...(anyPublished ? { published_at: new Date().toISOString() } : { error: heldFailureReason(outcomes) }),
    })
    .eq('id', slot.id)
    .eq('user_id', userId)
    .in('status', [...statusSources('finishPublish')])
    .select('id')
    .single();
  if (finalError) {
    logger.error('[api/schedule/slots] held slot outcome save failed', finalError, { slotId: slot.id, userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  await syncSlotDispatch(slot.id);
  if (anyPublished) await noteHeldPublished(serviceClient, userId, slot);
  if (!allAccountsPublished(outcomes)) await keepHeldMedia(serviceClient, slot.id, userId);
  return NextResponse.json({ success: true, status: finalStatus, publishes });
}
