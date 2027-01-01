import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { attachCreationTotal } from '@/lib/creation-totals';
import { trackApiEvent } from '@/lib/analytics';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { PUBLISH_EXISTING_NAMESPACE, resolveIdempotency } from '@/lib/idempotency';
import { logger } from '@/lib/logger';
import { gateFailureExtra, resolvePublishGate } from '@/lib/persona-publish-gate';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { assertAccessActive, monthlyPostLimitResponse } from '@/lib/access';
import { betaMonthlyPostLimit } from '@/lib/beta-limits';
import { isSelfHosted } from '@/lib/self-hosted';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { VideoUploadError, assertUploadFitsProviders, createSupabaseVideoUploadStore, type VideoUploadRow } from '@/lib/videos/signed-upload';
import { assertUploadNotScheduled } from '@/lib/videos/upload-slot-reference';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { readySlotRows, rollbackSlotInsert } from './slot-media';
import { rejectInvalidRequest } from './invalid-request';
import { checkPromptVersion } from '@/lib/prompt-version-check';
import { checkOfficialPromptRef, legacyPromptVersionId } from '@/lib/prompt-ref-check';
import { insertScheduleRow } from './schedule-row';
import { resolvePublishAccounts } from './resolve-accounts';
import { invalid } from './validation-issues';
import { asapReplayResponse, asapScopeKey, claimAsapLedger, hasGrantedAccounts, publishExistingMediaAsap, releaseAsapLedger, type AsapLedger } from './asap';
import { replayAsapQueue, scheduleAsapQueue } from './asap-queue';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlots } from '@/lib/native/seed-wiring';
import type { PublishExistingContext } from './context';
import { checkPublishExistingSemantics, inlineImageRetiredIssue, mediaUploadIds, parsePublishExistingBody, type ImageContentType } from './schema';
import { ExistingMediaError, loadReadyVideoUpload } from './media-resolve';
import { replaySchedule, toSlotSummaries } from './replay';
import { resolvePublishAtSlot } from './schedule-slot';
import { verifyThumbnailUpload } from './thumbnail-media';
import { validatePublishScript } from './script-validation';
import { nearDuplicateCopyWarning } from './near-duplicate-copy';
import { warningsField } from './warnings-field';
import { publishExistingContextFailureWithAccounts } from './plan-validation';
import { resolvePublishAiLabel, withPinterestBoard, wordpressConstraintFailure } from './preflight';
import { publishExistingPlanOrClaimFailure } from './experiment-claim';
import { POST_BODY_MAX_BYTES, readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/media/publish-existing';

async function scheduleExistingMedia(ctx: PublishExistingContext): Promise<NextResponse> {
  const { supabase, userId, input, reconnectWarning, copyWarning } = ctx;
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
  const idem = resolveIdempotency(userId, input.idempotencyKey, ctx.request, PUBLISH_EXISTING_NAMESPACE);
  const scheduleId = idem.scheduleId;

  const staged = await insertScheduleRow(
    ctx,
    scheduleId,
    { times: [slot.time], timezone: schedule.timezone, publishMode: 'scheduled' },
    () => replaySchedule(supabase, scheduleId, userId, ROUTE, reconnectWarning, copyWarning),
  );
  if ('error' in staged) return staged.error;
  const media = staged.media;

  const rows = readySlotRows(ctx, scheduleId, slots, media);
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
    user_id: userId,
    schedule_id: scheduleId,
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

function queuesAsap(input: PublishExistingContext['input']): boolean {
  return input.publishing.mode === 'asap' && isWakeupDispatch();
}

async function replayExisting(
  supabase: PublishExistingContext['supabase'],
  input: PublishExistingContext['input'],
  scheduleId: string,
  userId: string,
  reconnectWarning: PublishExistingContext['reconnectWarning'],
  copyWarning: PublishExistingContext['copyWarning'],
): Promise<NextResponse | null> {
  if (input.publishing.mode === 'scheduled') {
    return replaySchedule(supabase, scheduleId, userId, ROUTE, reconnectWarning, copyWarning);
  }
  return replayAsapQueue(supabase, scheduleId, userId, ROUTE, copyWarning);
}

async function promptVersionError(
  supabase: PublishExistingContext['supabase'],
  input: PublishExistingContext['input'],
  userId: string,
): Promise<NextResponse | null> {
  if (input.promptRef !== undefined) {
    const problem = checkOfficialPromptRef(input.promptRef);
    if (problem !== null) {
      return apiErrorResponse(400, problem.message, {
        route: ROUTE,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'promptRef',
      });
    }
  }
  const refVersionId = legacyPromptVersionId(input.promptRef);
  const versionId = input.promptVersionId ?? refVersionId ?? undefined;
  if (versionId === undefined) return null;
  const field = input.promptVersionId === undefined ? 'promptRef' : 'promptVersionId';
  const version = await checkPromptVersion(supabase, {
    versionId,
    userId,
  });
  if (version === 'error') {
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  if (version === 'not_found') {
    return apiErrorResponse(404, `Unknown ${field}: pass the versionId returned with a prompt you can read.`, {
      route: ROUTE,
      code: ERROR_CODES.PROMPT_NOT_FOUND,
      field,
    });
  }
  return null;
}

async function publishExistingContextPlanFailure(
  supabase: PublishExistingContext['supabase'],
  ctx: PublishExistingContext,
  ledger: AsapLedger | null,
): Promise<NextResponse | null> {
  try {
    const failure = await publishExistingContextFailureWithAccounts(supabase, ctx);
    if (failure !== null && ledger !== null) await releaseAsapLedger(ledger, 'plan validation failed');
    return failure;
  } catch (error) {
    logger.error('[publish-existing] plan validation failed', error, { user_id: ctx.userId, logId: ctx.logId });
    if (ledger !== null) await releaseAsapLedger(ledger, 'plan validation failed');
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

async function postSourceFailure(
  supabase: PublishExistingContext['supabase'],
  requested: PublishExistingContext['input'],
  userId: string,
): Promise<NextResponse | null> {
  const promptFailure = await promptVersionError(supabase, requested, userId);
  if (promptFailure !== null || requested.scriptId === undefined) return promptFailure;
  return validatePublishScript(supabase, userId, requested.scriptId, requested.personaId, ROUTE);
}

async function claimDirectLedger(
  input: PublishExistingContext['input'],
  userId: string,
  accountIds: PublishExistingContext['accountIds'],
  scopeKey: string,
  logId: string,
  copyWarning: PublishExistingContext['copyWarning'],
): Promise<AsapLedger | NextResponse> {
  const limit = isSelfHosted() ? null : betaMonthlyPostLimit();
  try {
    const claimed = await claimAsapLedger(scopeKey, userId, input.publishing.providers, accountIds, limit);
    if ('published' in claimed) return monthlyPostLimitResponse(ROUTE, claimed.limit, claimed.published, new Date());
    if (!hasGrantedAccounts(claimed)) return asapReplayResponse(input, userId, logId, claimed, copyWarning);
    return claimed;
  } catch (error) {
    logger.error('[publish-existing] publish ledger claim failed', error, { user_id: userId, logId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const logId = logger.generateLogId();
  const startTime = Date.now();

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const userId = auth.userId;
  const limited = await applyRateLimit(request, RATE_LIMITS.publishExisting, userId);
  if (limited) return limited;

  const read = await readRequestJson(request, ROUTE, {
    maxBytes: POST_BODY_MAX_BYTES,
    malformed: () => rejectInvalidRequest([invalid('Invalid JSON payload.')]),
  });
  if (!read.ok) return read.response;
  const body = read.value;
  const parsed = parsePublishExistingBody(body);
  if (!parsed.ok) return rejectInvalidRequest(parsed.issues);
  const checked = checkPublishExistingSemantics(parsed.value);
  if (!checked.ok) return rejectInvalidRequest(checked.issues);
  const requested = checked.value;

  const blocked = await assertAccessActive(userId, { route: ROUTE });
  if (blocked) return blocked;

  const supabase = createSupabaseServiceClient();
  const { personaId } = requested;
  const gate = resolvePublishGate(auth);
  if (!gate.ok) {
    return apiErrorResponse(gate.failure.status, gate.failure.error, {
      route: ROUTE,
      code: gate.failure.code,
      extra: gateFailureExtra(gate.failure),
    });
  }
  const sourceFailure = await postSourceFailure(supabase, requested, userId);
  if (sourceFailure !== null) return sourceFailure;

  const resolved = await resolvePublishAccounts(
    supabase,
    userId,
    personaId,
    requested.publishing.providers,
    requested.publishing.accounts,
    ROUTE,
  );
  const reconnectWarning = resolved instanceof NextResponse ? null : resolved.reconnectWarning;
  const idem = resolveIdempotency(userId, requested.idempotencyKey, request, PUBLISH_EXISTING_NAMESPACE);
  const copyWarning = await nearDuplicateCopyWarning(supabase, {
    userId,
    personaId,
    title: requested.title,
    description: requested.description,
    excludeScheduleId: idem.scheduleId,
  });
  const replay = await replayExisting(supabase, requested, idem.scheduleId, userId, reconnectWarning, copyWarning);
  if (replay !== null) return replay;
  if (resolved instanceof NextResponse) return resolved;
  const { accountIds } = resolved;
  const input = await withPinterestBoard(supabase, userId, requested, accountIds);
  if (input instanceof NextResponse) return input;
  const planFailure = await publishExistingPlanOrClaimFailure(
    supabase,
    { input, userId, personaId, accountIds },
    ROUTE,
  );
  if (planFailure !== null) return planFailure;

  const queued = queuesAsap(input);
  let ledger: AsapLedger | null = null;
  if (input.publishing.mode === 'asap' && !queued) {
    const claimed = await claimDirectLedger(input, userId, accountIds, asapScopeKey(idem.scheduleId), logId, copyWarning);
    if (claimed instanceof NextResponse) return claimed;
    ledger = claimed;
  }

  const verified = await verifyMedia(supabase, auth, input, input.publishing.mode === 'asap' && !queued);
  if (verified instanceof NextResponse) {
    if (ledger !== null) await releaseAsapLedger(ledger, 'media verification failed');
    return verified;
  }

  const constraintFailure = await wordpressConstraintFailure(supabase, userId, input, accountIds, verified, ledger);
  if (constraintFailure !== null) return constraintFailure;

  const aiLabelResult = await resolvePublishAiLabel(supabase, input, personaId, userId, ledger);
  if (!aiLabelResult.ok) return aiLabelResult.response;
  const aiLabel = aiLabelResult.aiLabel;

  const ctx: PublishExistingContext = { route: ROUTE, supabase, userId, request, input, accountIds, reconnectWarning, copyWarning, aiLabel, publishKey: idem.scheduleId, ...verified, logId, startTime };
  const contextPlanFailure = await publishExistingContextPlanFailure(supabase, ctx, ledger);
  if (contextPlanFailure !== null) return contextPlanFailure;
  if (input.publishing.mode === 'scheduled') {
    return scheduleExistingMedia(ctx);
  }
  if (queued) {
    return scheduleAsapQueue(ctx, idem.scheduleId);
  }
  return publishExistingMediaAsap(ctx, ledger);
}

interface VerifiedMedia {
  uploadRow: VideoUploadRow | null;
  uploadRows: VideoUploadRow[];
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
  const uploadRows: VideoUploadRow[] = [];
  let thumbnailRow: VideoUploadRow | null = null;
  let thumbnail: YoutubeThumbnail | null = null;
  try {
    if (input.media.kind === 'upload') {
      const store = createSupabaseVideoUploadStore();
      for (const uploadId of mediaUploadIds(input.media)) {
        const row = await loadReadyVideoUpload(store, userId, uploadId, new Date());
        assertUploadFitsProviders(row, input.publishing.providers);
        await assertUploadNotScheduled(supabase, userId, uploadId);
        uploadRows.push(row);
      }
      uploadRow = uploadRows[0] ?? null;
      if (uploadRows.length > 1) assertCarouselUploadsAreImages(uploadRows);
    } else if (input.media.kind !== 'text') {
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
    logger.error('[publish-existing] media verification failed', error, { user_id: userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  return { uploadRow, uploadRows, image: null, thumbnailRow, thumbnail };
}

function assertCarouselUploadsAreImages(rows: VideoUploadRow[]): void {
  for (const row of rows) {
    const contentType = row.detected_content_type ?? row.declared_content_type;
    if (contentType !== 'image/jpeg' && contentType !== 'image/png') {
      throw new ExistingMediaError(
        'Carousel posts accept images only: every upload in uploadIds must be a JPEG or PNG image.',
        400,
        'CAROUSEL_IMAGE_REQUIRED',
      );
    }
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
