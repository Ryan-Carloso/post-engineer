import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { isPersonaAllowed } from '@/lib/api-keys';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { attachCreationTotal } from '@/lib/creation-totals';
import { trackApiEvent } from '@/lib/analytics';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { PUBLISH_EXISTING_NAMESPACE, resolveIdempotency } from '@/lib/idempotency';
import { logger } from '@/lib/logger';
import { gateFailureExtra, resolvePublishApprovalMode, resolvePublishExistingGate } from '@/lib/pipeline-legacy-publish';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { assertAccessActive } from '@/lib/access';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  VideoUploadError,
  assertUploadFitsProviders,
  createSupabaseVideoUploadStore,
  type VideoUploadRow,
} from '@/lib/videos/signed-upload';
import { assertUploadNotScheduled } from '@/lib/videos/upload-slot-reference';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { scheduleAccountColumns } from './account-columns';
import { discardStagedImage, rollbackSlotInsert, slotMediaColumns, stageSlotMedia } from './slot-media';
import {
  SCHEDULE_PK_CONSTRAINT,
  violatedConstraint,
} from './constraint-violations';
import { rejectInvalidRequest } from './invalid-request';
import { checkPromptVersion } from '@/lib/prompt-version-check';
import { buildSlotRows } from './slot-rows';
import { resolvePublishAccounts } from './resolve-accounts';
import { invalid } from './validation-issues';
import {
  asapReplayResponse,
  asapScopeKey,
  claimAsapLedger,
  hasGrantedAccounts,
  publishExistingMediaAsap,
  releaseAsapLedger,
  type AsapLedger,
} from './asap';
import { replayAsapHold, scheduleAsapHold, type AsapSlotKind } from './asap-hold';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlots } from '@/lib/native/seed-wiring';
import type { PublishExistingContext } from './context';
import {
  checkPublishExistingSemantics,
  inlineImageRetiredIssue,
  parsePublishExistingBody,
  type ImageContentType,
} from './schema';
import {
  ExistingMediaError,
  loadReadyVideoUpload,
} from './media-resolve';
import { replaySchedule, toSlotSummaries } from './replay';
import { resolvePublishAtSlot } from './schedule-slot';
import { verifyThumbnailUpload } from './thumbnail-media';
import { validatePublishScript } from './script-validation';
import { nearDuplicateCopyWarning } from './near-duplicate-copy';
import { warningsField } from './warnings-field';
import { publishExistingInputPlanFailure } from './plan-validation';

const ROUTE = 'POST /api/media/publish-existing';

async function scheduleExistingMedia(ctx: PublishExistingContext): Promise<NextResponse> {
  const { supabase, userId, input, accountIds, reconnectWarning, copyWarning } = ctx;
  const schedule = input.publishing.schedule;
  if (schedule === undefined) {
    return apiErrorResponse(400, 'publishing.schedule is required when publishing.mode is \'scheduled\'.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'publishing.schedule',
    });
  }
  const slot = resolvePublishAtSlot(schedule.publishAt, schedule.timezone, ROUTE);
  if (slot instanceof NextResponse) return slot;
  const { slots } = slot;
  const slotAt = slots[0].slotAtISO;
  const idem = resolveIdempotency(userId, input.idempotencyKey, ctx.request, PUBLISH_EXISTING_NAMESPACE);
  const scheduleId = idem.scheduleId;

  const staged = await stageSlotMedia(ctx, slotAt);
  if ('error' in staged) return staged.error;
  const media = staged.media;

  const { error: scheduleError } = await supabase.from('schedules').insert({
    id: scheduleId,
    user_id: userId,
    persona_id: input.personaId,
    providers: input.publishing.providers,
    ...scheduleAccountColumns(accountIds),
    pinterest_board_id: input.publishing.pinterestBoardId,
    days_of_week: null,
    start_hour: null,
    end_hour: null,
    posts_per_day: 1,
    times: [slot.time],
    timezone: schedule.timezone,
    scheduled_at: null,
    active: true,
    publish_mode: 'scheduled',
  });
  if (scheduleError) {
    await discardStagedImage(supabase, media, scheduleId, userId);
    if (violatedConstraint(scheduleError) === SCHEDULE_PK_CONSTRAINT) {
      const replay = await replaySchedule(supabase, scheduleId, userId, ROUTE, reconnectWarning, copyWarning);
      if (replay !== null) return replay;
    }
    logger.error('[publish-existing] schedule insert failed', scheduleError, { scheduleId, userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }

  const rows = buildSlotRows({
    slots,
    title: input.title,
    description: input.description,
    scheduleId,
    userId,
    promptVersionId: input.promptVersionId,
    firstComment: input.firstComment,
    youtubeTags: input.tags,
    youtubePrivacy: input.privacyStatus,
    thumbnailUploadId: input.thumbnailUploadId,
    scriptId: input.scriptId,
  }).map((row) => ({
    ...row,
    status: ctx.approvalMode === 'approval' ? 'awaiting_approval' : 'ready',
    ...slotMediaColumns(media),
  }));
  const { data: inserted, error: slotsError } = await supabase
    .from('scheduled_posts')
    .insert(rows)
    .select('id, slot_at, title, status');
  if (slotsError || inserted === null) {
    return rollbackSlotInsert(ctx, slotsError, media, scheduleId);
  }
  await seedNativeSlots(toSlotSummaries(inserted).map((row) => row.id));
  await syncSlotsDispatch(toSlotSummaries(inserted).map((row) => row.id));
  trackApiEvent('publish_existing_scheduled', {
    userId,
    scheduleId,
    mediaKind: input.media.kind,
    providers: input.publishing.providers,
  });
  const response = NextResponse.json({
    success: true,
    mode: 'scheduled',
    replayed: false,
    schedule: { id: scheduleId },
    slots: toSlotSummaries(inserted),
    ...warningsField(reconnectWarning, copyWarning),
  });
  await attachCreationTotal(response, supabase, 'scheduled_posts', 'posts_total', userId, inserted.length);
  return response;
}

function asapSlotKind(input: PublishExistingContext['input'], approvalMode: PublishExistingContext['approvalMode']): AsapSlotKind | null {
  if (input.publishing.mode !== 'asap') return null;
  if (approvalMode === 'approval') return 'hold';
  return isWakeupDispatch() ? 'queue' : null;
}

async function replayExisting(
  supabase: PublishExistingContext['supabase'],
  input: PublishExistingContext['input'],
  approvalMode: PublishExistingContext['approvalMode'],
  scheduleId: string,
  userId: string,
  reconnectWarning: PublishExistingContext['reconnectWarning'],
  copyWarning: PublishExistingContext['copyWarning'],
): Promise<NextResponse | null> {
  if (input.publishing.mode === 'scheduled') {
    return replaySchedule(supabase, scheduleId, userId, ROUTE, reconnectWarning, copyWarning);
  }
  const kind = asapSlotKind(input, approvalMode);
  if (kind !== null) {
    return replayAsapHold(supabase, scheduleId, userId, ROUTE, copyWarning, kind);
  }
  return null;
}

async function postHandler(request: Request): Promise<NextResponse> {
  const logId = logger.generateLogId();
  const startTime = Date.now();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return rejectInvalidRequest([invalid('Invalid JSON payload.')]);
  }
  const parsed = parsePublishExistingBody(body);
  if (!parsed.ok) return rejectInvalidRequest(parsed.issues);
  const checked = checkPublishExistingSemantics(parsed.value);
  if (!checked.ok) return rejectInvalidRequest(checked.issues);
  const input = checked.value;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const userId = auth.userId;

  const limited = await applyRateLimit(request, RATE_LIMITS.publishExisting, userId);
  if (limited) return limited;
  const blocked = await assertAccessActive(userId, { route: ROUTE });
  if (blocked) return blocked;

  const supabase = createSupabaseServiceClient();
  const { personaId } = input;
  if (!isPersonaAllowed(auth.personaIds, personaId)) {
    return apiErrorResponse(403, formatErrorMessage(ERROR_CODES.PERSONA_SCOPE_DENIED), {
      route: ROUTE,
      code: ERROR_CODES.PERSONA_SCOPE_DENIED,
      field: 'personaId',
    });
  }

  const gate = await resolvePublishExistingGate(
    supabase,
    auth,
    personaId,
    input.publishing.providers,
    input.publishing.accounts,
  );
  if (!gate.ok) {
    return apiErrorResponse(gate.failure.status, gate.failure.error, {
      route: ROUTE,
      code: gate.failure.code,
      extra: gateFailureExtra(gate.failure),
    });
  }
  const approvalMode = await resolvePublishApprovalMode(supabase, auth.userId, personaId, gate.approvalMode);
  if (input.promptVersionId !== undefined) {
    const version = await checkPromptVersion(supabase, {
      versionId: input.promptVersionId,
      userId,
      auth,
    });
    if (version === 'error') {
      return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
        route: ROUTE,
        code: ERROR_CODES.INTERNAL_ERROR,
      });
    }
    if (version === 'not_found') {
      return apiErrorResponse(404, 'Unknown promptVersionId: pass the versionId returned with a prompt you can read.', {
        route: ROUTE,
        code: ERROR_CODES.PROMPT_NOT_FOUND,
        field: 'promptVersionId',
      });
    }
  }

  if (input.scriptId !== undefined) {
    const scriptFailure = await validatePublishScript(supabase, userId, input.scriptId, personaId, ROUTE);
    if (scriptFailure !== null) return scriptFailure;
  }

  const resolved = await resolvePublishAccounts(
    supabase,
    userId,
    personaId,
    input.publishing.providers,
    input.publishing.accounts,
    ROUTE,
  );
  const reconnectWarning = resolved instanceof NextResponse ? null : resolved.reconnectWarning;
  const idem = resolveIdempotency(userId, input.idempotencyKey, request, PUBLISH_EXISTING_NAMESPACE);
  const copyWarning = await nearDuplicateCopyWarning(supabase, auth, {
    userId,
    personaId,
    title: input.title,
    description: input.description,
    excludeScheduleId: idem.scheduleId,
  });
  const replay = await replayExisting(supabase, input, approvalMode, idem.scheduleId, userId, reconnectWarning, copyWarning);
  if (replay !== null) return replay;
  if (resolved instanceof NextResponse) return resolved;
  const { accountIds } = resolved;
  const planFailure = publishExistingInputPlanFailure(input, userId, personaId, accountIds, ROUTE);
  if (planFailure !== null) return planFailure;

  const slotKind = asapSlotKind(input, gate.approvalMode);
  let ledger: AsapLedger | null = null;
  if (input.publishing.mode === 'asap' && idem.clientSupplied && slotKind === null) {
    try {
      ledger = await claimAsapLedger(asapScopeKey(idem.scheduleId), userId, input.publishing.providers, accountIds);
    } catch (error) {
      logger.error('[publish-existing] publish ledger claim failed', error, { userId, logId });
      return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
        route: ROUTE,
        code: ERROR_CODES.INTERNAL_ERROR,
      });
    }
    if (!hasGrantedAccounts(ledger)) return asapReplayResponse(input, userId, logId, ledger, copyWarning);
  }

  const verified = await verifyMedia(supabase, auth, input, input.publishing.mode === 'asap' && slotKind === null);
  if (verified instanceof NextResponse) {
    if (ledger !== null) await releaseAsapLedger(ledger, 'media verification failed');
    return verified;
  }

  let aiLabel = false;
  if (input.publishing.mode === 'asap') {
    const { data: personaRow, error: personaError } = await supabase
      .from('personas')
      .select('ai_label')
      .eq('id', personaId)
      .eq('user_id', userId)
      .maybeSingle();
    if (personaError) {
      if (ledger !== null) await releaseAsapLedger(ledger, personaError);
      logger.error('[publish-existing] persona ai_label lookup failed', personaError, { userId });
      return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
        route: ROUTE,
        code: ERROR_CODES.INTERNAL_ERROR,
      });
    }
    aiLabel = personaRow?.ai_label === true;
  }

  const ctx: PublishExistingContext = { route: ROUTE, supabase, userId, request, input, accountIds, reconnectWarning, copyWarning, aiLabel, approvalMode: gate.approvalMode, ...verified, logId, startTime };
  if (input.publishing.mode === 'scheduled') {
    return scheduleExistingMedia(ctx);
  }
  if (slotKind !== null) {
    return scheduleAsapHold(ctx, idem.scheduleId, slotKind);
  }
  return publishExistingMediaAsap(ctx, ledger);
}

interface VerifiedMedia {
  uploadRow: VideoUploadRow | null;
  image: { buffer: Buffer; contentType: ImageContentType } | null;
  thumbnailRow: VideoUploadRow | null;
  thumbnail: YoutubeThumbnail | null;
}

async function verifyMedia(
  supabase: PublishExistingContext['supabase'],
  auth: { userId: string },
  input: PublishExistingContext['input'],
  readThumbnailBytes: boolean,
): Promise<VerifiedMedia | NextResponse> {
  const { userId } = auth;
  let uploadRow: VideoUploadRow | null = null;
  let thumbnailRow: VideoUploadRow | null = null;
  let thumbnail: YoutubeThumbnail | null = null;
  try {
    if (input.media.kind === 'upload') {
      uploadRow = await loadReadyVideoUpload(createSupabaseVideoUploadStore(), userId, input.media.uploadId, new Date());
      assertUploadFitsProviders(uploadRow, input.publishing.providers);
      await assertUploadNotScheduled(supabase, userId, input.media.uploadId);
    } else {
      return rejectInvalidRequest([inlineImageRetiredIssue()]);
    }
    if (input.thumbnailUploadId !== undefined) {
      const verifiedThumbnail = await verifyThumbnailUpload(supabase, userId, input.thumbnailUploadId, readThumbnailBytes, new Date());
      thumbnailRow = verifiedThumbnail.row;
      thumbnail = verifiedThumbnail.media;
    }
  } catch (error) {
    if (error instanceof ExistingMediaError || error instanceof VideoUploadError) {
      return apiErrorResponse(error.status, error.message, { route: ROUTE, code: error.code });
    }
    logger.error('[publish-existing] media verification failed', error, { userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  return { uploadRow, image: null, thumbnailRow, thumbnail };
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
