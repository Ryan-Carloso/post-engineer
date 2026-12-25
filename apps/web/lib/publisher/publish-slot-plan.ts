import { logger } from '@/lib/logger';
import { BINDING_RETRY_DELAY_SECONDS, MAX_PUBLISH_ATTEMPTS } from '@/lib/publisher/constants';
import type { AccountPublishLimits } from '@/lib/publisher/account-limits';
import { errorMessageOf, scrubErrorText } from '@/lib/publisher/scrub-error';
import type { PublisherStore, VideoUploadRecord } from '@/lib/publisher/store-types';
import type { PublishSlot } from '@/lib/publisher/types';
import { PublishPlanError, publishMediaChoice, validatePublishPlan } from '@/lib/publisher/plan';
import type { MastodonTextLimitsByAccount } from '@/lib/publisher/mastodon-limits';
import { planMediaFromFields, uploadMediaFactsFromRow, type UploadMediaFacts } from '@/lib/publisher/required-fields';
import { isUuid } from '@/lib/schedule-slot-id';

interface PlanDeps {
  store: PublisherStore;
}

interface PlanFailure {
  failure: string;
  attempts?: number;
}

export type LoadedUpload = VideoUploadRecord | null | undefined;

type PlanStop = { status: 'deferred' } | ({ status: 'failed' } & PlanFailure);

export type PlanCheck =
  | { status: 'ok'; accountLimits: Record<string, AccountPublishLimits>; upload: LoadedUpload }
  | PlanStop;

interface ReadFailureCopy {
  logMessage: string;
  failureDescription: string;
}

async function deferOnReadFailure(
  deps: PlanDeps,
  slot: PublishSlot,
  error: unknown,
  now: Date,
  copy: ReadFailureCopy,
): Promise<PlanStop> {
  const reason = scrubErrorText(errorMessageOf(error), 200);
  const attempts = slot.attempts + 1;
  if (attempts > MAX_PUBLISH_ATTEMPTS) {
    return {
      status: 'failed',
      failure: `${copy.failureDescription} could not be read after ${MAX_PUBLISH_ATTEMPTS} retries: ${reason}`,
      attempts,
    };
  }
  logger.warn(`[publisher] ${copy.logMessage}, leaving the slot for the next tick`, {
    slotId: slot.id,
    attempts,
    reason,
  });
  await deps.store.updateSlot(slot.id, {
    publish_not_before: new Date(now.getTime() + BINDING_RETRY_DELAY_SECONDS * 1000).toISOString(),
    publish_attempts: attempts,
  });
  return { status: 'deferred' };
}

function bindingReadFailed(
  deps: PlanDeps,
  slot: PublishSlot,
  error: unknown,
  now: Date,
): Promise<PlanStop> {
  return deferOnReadFailure(deps, slot, error, now, {
    logMessage: 'binding read failed',
    failureDescription: "the persona's bound accounts",
  });
}

function uploadFactsReadFailed(
  deps: PlanDeps,
  slot: PublishSlot,
  error: unknown,
  now: Date,
): Promise<PlanStop> {
  return deferOnReadFailure(deps, slot, error, now, {
    logMessage: 'upload media facts read failed',
    failureDescription: 'the upload media facts',
  });
}

async function loadSlotUpload(deps: PlanDeps, slot: PublishSlot): Promise<LoadedUpload> {
  if (slot.mediaKind !== 'upload' && slot.mediaKind !== 'image') return undefined;
  if (slot.mediaRef === null) return undefined;
  const mediaRef = slot.mediaRef.trim();
  if (!isUuid(mediaRef)) {
    if (slot.mediaKind === 'upload') {
      logger.warn('[publisher] slot media ref is not an upload id; upload facts skipped', { slotId: slot.id, mediaRef });
    }
    return undefined;
  }
  return deps.store.getVideoUpload(mediaRef);
}

async function validateMediaPlan(
  deps: PlanDeps,
  slot: PublishSlot,
  title: string,
  description: string,
  bound: Record<string, string[]> | null,
  planOptions: {
    tags: string[] | undefined;
    privacy: string | undefined;
    accountLimits: Record<string, AccountPublishLimits>;
  },
  now: Date,
  mastodonLimits: MastodonTextLimitsByAccount = {},
): Promise<PlanStop | { status: 'ok'; upload: LoadedUpload }> {
  let upload: LoadedUpload;
  try {
    upload = await loadSlotUpload(deps, slot);
  } catch (error) {
    return uploadFactsReadFailed(deps, slot, error, now);
  }
  const uploadFacts: UploadMediaFacts | null = upload ? uploadMediaFactsFromRow(upload) : null;
  const media = planMediaFromFields({
    mediaKind: slot.mediaKind,
    mediaRef: slot.mediaRef,
    mediaContentType: uploadFacts?.contentType ?? slot.mediaContentType,
    mediaSizeBytes: uploadFacts?.sizeBytes ?? null,
  });
  if (media === null) return { status: 'ok', upload };
  try {
    validatePublishPlan(slot.schedule, title, description, bound, { ...planOptions, media }, publishMediaChoice(slot.mediaKind, slot.mediaContentType), mastodonLimits);
    return { status: 'ok', upload };
  } catch (error) {
    if (error instanceof PublishPlanError) return { status: 'failed', failure: error.message };
    throw error;
  }
}

export async function validateBoundPlan(
  deps: PlanDeps,
  slot: PublishSlot,
  title: string,
  description: string,
  now: Date,
  mastodonLimits: MastodonTextLimitsByAccount = {},
): Promise<PlanCheck> {
  const personaId = slot.schedule.personaId;
  let bound: Record<string, string[]> | null = null;
  let accountLimits: Record<string, AccountPublishLimits> = {};
  try {
    if (personaId !== null) bound = await deps.store.personaBoundAccounts(personaId);
  } catch (error) {
    return bindingReadFailed(deps, slot, error, now);
  }
  if (deps.store.accountPublishLimits !== undefined && slot.userId !== null) {
    try {
      accountLimits = await deps.store.accountPublishLimits(slot.userId, slot.schedule);
    } catch (error) {
      logger.warn('[publisher] account limits read failed, using defaults', {
        slotId: slot.id,
        reason: scrubErrorText(errorMessageOf(error), 200),
      });
    }
  }
  const planOptions = {
    tags: slot.youtubeTags,
    privacy: slot.youtubePrivacy,
    accountLimits,
  };
  try {
    validatePublishPlan(slot.schedule, title, description, bound, planOptions, publishMediaChoice(slot.mediaKind, slot.mediaContentType), mastodonLimits);
  } catch (error) {
    if (error instanceof PublishPlanError) return { status: 'failed', failure: error.message };
    throw error;
  }
  const mediaCheck = await validateMediaPlan(
    deps,
    slot,
    title,
    description,
    bound,
    planOptions,
    now,
    mastodonLimits,
  );
  if (mediaCheck.status !== 'ok') return mediaCheck;
  return { status: 'ok', accountLimits, upload: mediaCheck.upload };
}
