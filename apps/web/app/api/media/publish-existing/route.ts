import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { isPersonaAllowed } from '@/lib/api-keys';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { attachCreationTotal } from '@/lib/creation-totals';
import { trackApiEvent } from '@/lib/analytics';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { PUBLISH_EXISTING_NAMESPACE, resolveIdempotency } from '@/lib/idempotency';
import { logger } from '@/lib/logger';
import { gateFailureExtra, resolvePublishExistingGate } from '@/lib/pipeline-legacy-publish';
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
import { readySlotRows, rollbackSlotInsert } from './slot-media';
import { rejectInvalidRequest } from './invalid-request';
import { checkPromptVersion } from '@/lib/prompt-version-check';
import { insertScheduleRow } from './schedule-row';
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
import { replayAsapQueue, scheduleAsapQueue } from './asap-queue';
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
import { publishExistingContextFailureAsync } from './plan-validation';
import { publishExistingPlanOrClaimFailure } from './experiment-claim';
import { PublishPlanError } from '@/lib/publisher/plan';
import { assertWordpressAccountConstraints, mediaConstraintFactsFromUpload } from '@/lib/publisher/account-constraints';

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

async function checkWordpressMediaConstraints(
  supabase: PublishExistingContext['supabase'],
  userId: string,
  accountIds: readonly string[],
  uploadRow: VideoUploadRow | null,
  image: { buffer: Buffer; contentType: ImageContentType } | null,
  ledger: AsapLedger | null,
): Promise<NextResponse | null> {
  try {
    let media = null;
    if (uploadRow !== null) {
      media = mediaConstraintFactsFromUpload(uploadRow);
    } else if (image !== null) {
      media = { kind: 'image' as const, contentType: image.contentType, sizeBytes: image.buffer.length };
    }
    await assertWordpressAccountConstraints(supabase, userId, 'wordpress', accountIds, media);
    return null;
  } catch (error) {
    if (ledger !== null) await releaseAsapLedger(ledger, 'account media constraint failed');
    if (error instanceof PublishPlanError) {
      return apiErrorResponse(400, error.message, {
        route: ROUTE,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'media',
      });
    }
    throw error;
  }
}

async function promptVersionError(
  supabase: PublishExistingContext['supabase'],
  input: PublishExistingContext['input'],
  userId: string,
  auth: Parameters<typeof checkPromptVersion>[1]['auth'],
): Promise<NextResponse | null> {
  if (input.promptVersionId === undefined) return null;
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
  return null;
}

async function publishExistingContextPlanFailure(
  supabase: PublishExistingContext['supabase'],
  ctx: PublishExistingContext,
  ledger: AsapLedger | null,
): Promise<NextResponse | null> {
  try {
    const failure = await publishExistingContextFailureAsync(supabase, ctx);
    if (failure !== null && ledger !== null) await releaseAsapLedger(ledger, 'publish plan validation failed');
    return failure;
  } catch (error) {
    if (ledger !== null) await releaseAsapLedger(ledger, error);
    throw error;
  }
}

async function resolvePublishAiLabel(
  supabase: PublishExistingContext['supabase'],
  input: PublishExistingContext['input'],
  personaId: string,
  userId: string,
  ledger: AsapLedger | null,
): Promise<{ ok: true; aiLabel: boolean } | { ok: false; response: NextResponse }> {
  if (input.publishing.mode !== 'asap') return { ok: true, aiLabel: false };
  const { data: personaRow, error: personaError } = await supabase
    .from('personas')
    .select('ai_label')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (personaError) {
    if (ledger !== null) await releaseAsapLedger(ledger, personaError);
    logger.error('[publish-existing] persona ai_label lookup failed', personaError, { userId });
    return {
      ok: false,
      response: apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
        route: ROUTE,
        code: ERROR_CODES.INTERNAL_ERROR,
      }),
    };
  }
  return { ok: true, aiLabel: personaRow?.ai_label === true };
}

async function postHandler(request: Request): Promise<NextResponse> {
  const logId = logger.generateLogId();
  const startTime = Date.now();

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const userId = auth.userId;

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
  const promptFailure = await promptVersionError(supabase, input, userId, auth);
  if (promptFailure !== null) return promptFailure;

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
  const replay = await replayExisting(supabase, input, idem.scheduleId, userId, reconnectWarning, copyWarning);
  if (replay !== null) return replay;
  if (resolved instanceof NextResponse) return resolved;
  const { accountIds } = resolved;
  const planFailure = await publishExistingPlanOrClaimFailure(
    supabase,
    { input, userId, personaId, accountIds },
    ROUTE,
  );
  if (planFailure !== null) return planFailure;

  const queued = queuesAsap(input);
  let ledger: AsapLedger | null = null;
  if (input.publishing.mode === 'asap' && idem.clientSupplied && !queued) {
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

  const verified = await verifyMedia(supabase, auth, input, input.publishing.mode === 'asap' && !queued);
  if (verified instanceof NextResponse) {
    if (ledger !== null) await releaseAsapLedger(ledger, 'media verification failed');
    return verified;
  }
  if (input.publishing.providers.includes('wordpress')) {
    const constraintFailure = await checkWordpressMediaConstraints(
      supabase,
      userId,
      accountIds.wordpress,
      verified.uploadRow,
      verified.image,
      ledger,
    );
    if (constraintFailure !== null) return constraintFailure;
  }

  const aiLabelResult = await resolvePublishAiLabel(supabase, input, personaId, userId, ledger);
  if (!aiLabelResult.ok) return aiLabelResult.response;
  const aiLabel = aiLabelResult.aiLabel;

  const ctx: PublishExistingContext = { route: ROUTE, supabase, userId, request, input, accountIds, reconnectWarning, copyWarning, aiLabel, ...verified, logId, startTime };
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
    logger.error('[publish-existing] media verification failed', error, { userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  return { uploadRow, image: null, thumbnailRow, thumbnail };
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
