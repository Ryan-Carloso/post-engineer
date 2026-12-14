import { runAfterResponse } from '@/lib/after-response';
import { syncSlotMediaExpiry } from '@/lib/dispatch/media-expiry';
import { logger } from '@/lib/logger';
import {
  BINDING_RETRY_DELAY_SECONDS,
  MAX_DISPATCH_HOPS,
  MAX_PUBLISH_ATTEMPTS,
  SLOT_FAILED,
  SLOT_PUBLISHED,
  SLOT_PUBLISHING,
  SLOT_READY,
  WAKEUP_CALL_DEADLINE_MS,
} from '@/lib/publisher/constants';
import {
  partialFailureProperties,
  providerFailedProperties,
  publishFailedProperties,
  publishTrackingContext,
} from '@/lib/publisher/events';
import { resolveExistingMedia } from '@/lib/publisher/existing-media';
import { allAccountsPublished, publishedMediaExpiresAt } from '@/lib/publisher/media-retention';
import {
  DISPATCH_HOPS_EXHAUSTED_MESSAGE,
  failPendingOutcomes,
  nextDelaySeconds,
  nextEventAtOf,
} from '@/lib/publisher/outcomes';
import { isSeededOutcome } from '@/lib/native/seed';
import { nativeWaiting } from '@/lib/publisher/native-accounts';
import type { RenewLedger } from '@/lib/publisher/round-ledger';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { PublishPlanError, validatePublishPlan } from '@/lib/publisher/plan';
import {
  publishSlotAccounts,
  type AccountPublishResult,
  type PublishFn,
  type PublishWait,
  type SlotMedia,
} from '@/lib/publisher/publish-accounts';
import { claimSlotThumbnail, resolveSlotThumbnail, thumbnailNotices } from '@/lib/publisher/thumbnail';
import { errorMessageOf, scrubErrorText } from '@/lib/publisher/scrub-error';
import type { PublisherStore } from '@/lib/publisher/store-types';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { PublishFailedMail, PublishFailure, PublishPartialMail, PublishRetryingMail, ThumbnailMail } from '@/lib/publisher/owner-mail';
import {
  partialPublishMessage,
  slotFailedMessage,
  slotPublishedMessage,
  userActionMessage,
} from '@/lib/publisher/discord';

export interface PublishSlotDeps {
  store: PublisherStore;
  publish: PublishFn;
  clock: () => Date;
  track: (event: string, properties: Record<string, unknown>) => void;
  discord: (message: string) => Promise<unknown>;
  mailFailed: (mail: PublishFailedMail) => Promise<void>;
  mailRetrying: (mail: PublishRetryingMail) => Promise<void>;
  mailPartial: (mail: PublishPartialMail) => Promise<void>;
  mailThumbnail: (mail: ThumbnailMail) => Promise<void>;
  newLogId: () => string;
  onPublished?: (userId: string) => Promise<unknown>;
  workBudgetMs?: number;
  leaseSeconds: number;
  callDeadlineMs?: number;
  native?: NativePublisherDeps;
  syncDispatch?: (slotId: string) => Promise<unknown>;
  renewLedger?: RenewLedger;
}

interface FailOptions {
  attempts?: number;
  emitFailedEvent?: boolean;
  outcomes?: AccountOutcome[];
}

export function failedOutcomes(outcomes: AccountOutcome[] | undefined): PublishFailure[] {
  return (outcomes ?? [])
    .filter((outcome) => outcome.status === 'failed')
    .map((outcome) => ({ provider: outcome.provider, accountId: outcome.accountId, reason: outcome.error ?? '' }));
}

export async function failSlotPermanently(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  error: string,
  options: FailOptions = {},
): Promise<void> {
  if (options.emitFailedEvent !== false) {
    deps.track('video_publish_failed', publishFailedProperties(slot, error, { retryable: false }));
  }
  const reason = scrubErrorText(error, 200);
  const fields: Record<string, unknown> = { status: SLOT_FAILED, error: reason, publish_not_before: null };
  if (options.attempts !== undefined) fields.publish_attempts = options.attempts;
  if (options.outcomes !== undefined) fields.publish_outcomes = options.outcomes;
  await deps.store.updateSlot(slot.id, fields);
  await keepMediaForRetry(deps, slot.id);
  await runAfterResponse('owner failure mail', () =>
    deps.mailFailed({
      userId: slot.userId,
      slotId: slot.id,
      title: slot.title ?? '',
      reason,
      persona: slot.schedule.personaName,
      failures: failedOutcomes(options.outcomes),
      attempt: options.attempts ?? slot.attempts,
    }),
  );
}

const DAY_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

async function scheduleDayRetry(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: AccountPublishResult,
  dayRetryUsed: boolean,
): Promise<boolean> {
  if (dayRetryUsed || result.outcomes.length === 0) return false;
  const exhausted = result.outcomes.filter((outcome) => outcome.status === 'failed' && outcome.code === 'retries_exhausted');
  if (exhausted.length === 0) return false;
  if (result.outcomes.some((outcome) => outcome.status !== 'failed' || outcome.requiresUser)) return false;
  const failures = failedOutcomes(result.outcomes);
  const retryAt = new Date(deps.clock().getTime() + DAY_RETRY_DELAY_MS).toISOString();
  for (const outcome of exhausted) {
    outcome.status = 'retrying';
    outcome.code = 'transient';
    outcome.attempts = MAX_PUBLISH_ATTEMPTS - 1;
    outcome.retryAt = retryAt;
    outcome.dayRetryUsed = true;
    outcome.notice = null;
  }
  await deps.store.updateSlot(slot.id, {
    status: SLOT_PUBLISHING,
    publish_not_before: retryAt,
    publish_outcomes: result.outcomes,
    publish_attempts: result.maxAttempts,
  });
  await keepMediaForRetry(deps, slot.id);
  deps.track(
    'video_publish_failed',
    publishFailedProperties(slot, result.failureReason, { retryable: true, attempts: result.maxAttempts }),
  );
  await runAfterResponse('owner retry mail', () =>
    deps.mailRetrying({
      userId: slot.userId,
      slotId: slot.id,
      title: slot.title ?? '',
      reason: scrubErrorText(result.failureReason, 200),
      persona: slot.schedule.personaName,
      failures,
      retryAt,
    }),
  );
  return true;
}

async function keepMediaForRetry(deps: PublishSlotDeps, slotId: string): Promise<void> {
  try {
    await deps.store.retainSlotMedia(slotId, deps.clock());
  } catch (error) {
    logger.error('[publisher] failed slot media could not be kept for a retry', error, { slotId });
  }
}

function soonestRetry(outcomes: AccountOutcome[], now: Date): string {
  const wakes = outcomes
    .flatMap((outcome) => (outcome.status === 'retrying' && outcome.retryAt !== null ? [outcome.retryAt] : []))
    .filter((wake) => !Number.isNaN(Date.parse(wake)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  const [first] = wakes;
  if (first !== undefined) return first;
  return new Date(now.getTime() + (nextDelaySeconds(1) ?? 0) * 1000).toISOString();
}

function soonestEvent(outcomes: AccountOutcome[], slotAt: string | null, now: Date): string | null {
  let soonest: number | null = null;
  for (const outcome of outcomes) {
    const next = nextEventAtOf(outcome, slotAt, now);
    if (next === null) continue;
    if (soonest === null || next.getTime() < soonest) soonest = next.getTime();
  }
  return soonest === null ? null : new Date(soonest).toISOString();
}

interface PlanFailure {
  failure: string;
  attempts?: number;
}

type PlanCheck = 'ok' | 'deferred' | PlanFailure;

async function bindingReadFailed(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  error: unknown,
  now: Date,
): Promise<PlanCheck> {
  const reason = scrubErrorText(errorMessageOf(error), 200);
  const attempts = slot.attempts + 1;
  if (attempts > MAX_PUBLISH_ATTEMPTS) {
    return {
      failure: `the persona's bound accounts could not be read after ${MAX_PUBLISH_ATTEMPTS} retries: ${reason}`,
      attempts,
    };
  }
  logger.warn('[publisher] binding read failed, leaving the slot for the next tick', {
    slotId: slot.id,
    attempts,
    reason,
  });
  await deps.store.updateSlot(slot.id, {
    publish_not_before: new Date(now.getTime() + BINDING_RETRY_DELAY_SECONDS * 1000).toISOString(),
    publish_attempts: attempts,
  });
  return 'deferred';
}

async function validateBoundPlan(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  title: string,
  description: string,
  now: Date,
): Promise<PlanCheck> {
  const personaId = slot.schedule.personaId;
  let bound: Record<string, string[]> | null = null;
  try {
    if (personaId !== null) bound = await deps.store.personaBoundAccounts(personaId);
  } catch (error) {
    return bindingReadFailed(deps, slot, error, now);
  }
  try {
    validatePublishPlan(slot.schedule, title, description, bound, { tags: slot.youtubeTags, privacy: slot.youtubePrivacy });
  } catch (error) {
    if (error instanceof PublishPlanError) return { failure: error.message };
    throw error;
  }
  return 'ok';
}

export async function publishSlot(deps: PublishSlotDeps, slot: PublishSlot): Promise<boolean> {
  const { store, clock } = deps;
  const now = clock();
  const title = slot.title ?? 'Scheduled post';
  const description = (slot.description ?? '').trim();
  const personaName = slot.schedule.personaName ?? 'Persona';
  const resumed = slot.resumed;
  const wait = workWait(deps);

  const plan = await validateBoundPlan(deps, slot, slot.title ?? '', description, now);
  if (plan === 'deferred') return false;
  if (plan !== 'ok') {
    await failSlotPermanently(deps, slot, plan.failure, plan.attempts === undefined ? {} : { attempts: plan.attempts });
    return false;
  }

  if (!resumed) deps.track('video_publish_started', publishTrackingContext(slot));
  if (slot.mediaKind !== 'upload' && slot.mediaKind !== 'image') {
    await failSlotPermanently(deps, slot, 'slot has no uploaded media');
    return false;
  }
  const resolved = await resolveExistingMedia(
    store,
    (reason) => failSlotPermanently(deps, slot, reason),
    slot,
    now,
    resumed,
  );
  if (resolved === null) return false;
  try {
    return await publishResolvedSlot(deps, slot, resolved.media, { title, description, personaName }, wait);
  } finally {
    await resolved.release?.();
  }
}

async function noteSlotPublished(deps: PublishSlotDeps, slot: PublishSlot): Promise<void> {
  if (slot.userId === null) return;
  if (slot.scriptId !== undefined) await deps.store.markScriptUsed(slot.scriptId, slot.userId);
  if (deps.onPublished !== undefined) await deps.onPublished(slot.userId);
}

function workWait(deps: PublishSlotDeps): PublishWait | undefined {
  const budget = deps.workBudgetMs;
  if (budget === undefined) return undefined;
  const deadlineMs = deps.callDeadlineMs ?? WAKEUP_CALL_DEADLINE_MS;
  return {
    signal: AbortSignal.timeout(deadlineMs),
    deadline: new Date(deps.clock().getTime() + budget),
  };
}

async function reportAccountResults(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: Awaited<ReturnType<typeof publishSlotAccounts>>,
): Promise<void> {
  for (const failure of result.providerFailures) {
    deps.track('publish_provider_failed', providerFailedProperties(slot, failure));
  }
  for (const notice of result.newUserNotices) {
    await runAfterResponse('discord user action', () => deps.discord(userActionMessage(notice)));
  }
}

async function holdSlot(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: Awaited<ReturnType<typeof publishSlotAccounts>>,
  notBefore: string | null,
): Promise<void> {
  await deps.store.updateSlot(slot.id, {
    status: SLOT_PUBLISHING,
    publish_not_before: notBefore,
    publish_outcomes: result.outcomes,
    publish_attempts: result.maxAttempts,
  });
}

async function waitForPublishTime(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: Awaited<ReturnType<typeof publishSlotAccounts>>,
): Promise<void> {
  await deps.store.updateSlot(slot.id, {
    status: SLOT_READY,
    publish_not_before: null,
    publish_outcomes: result.outcomes,
  });
}

async function keepForRetry(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: Awaited<ReturnType<typeof publishSlotAccounts>>,
): Promise<void> {
  await holdSlot(deps, slot, result, soonestRetry(result.outcomes, deps.clock()));
  deps.track(
    'video_publish_failed',
    publishFailedProperties(slot, result.failureReason, { retryable: true, attempts: result.maxAttempts }),
  );
}

interface PublishedNames {
  title: string;
  description: string;
  personaName: string;
}

async function finishPublished(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: Awaited<ReturnType<typeof publishSlotAccounts>>,
  thumbnail: Awaited<ReturnType<typeof resolveSlotThumbnail>>,
  names: PublishedNames,
): Promise<void> {
  const { store, clock } = deps;
  const { title, personaName } = names;
  const now = clock();
  const everyAccountPublished = allAccountsPublished(result.outcomes);
  const outcomeFields = { publish_outcomes: result.outcomes, publish_attempts: result.maxAttempts };
  await store.updateSlot(slot.id, {
    status: SLOT_PUBLISHED,
    published_at: now.toISOString(),
    publish_not_before: null,
    ...(everyAccountPublished ? { media_expires_at: publishedMediaExpiresAt(now) } : {}),
    ...outcomeFields,
  });
  await noteSlotPublished(deps, slot);
  if (everyAccountPublished) {
    await claimSlotThumbnail(store, slot.id, thumbnail, now);
    await syncSlotMediaExpiry(slot.id);
  } else {
    await keepMediaForRetry(deps, slot.id);
  }
  deps.track('video_published', { ...publishTrackingContext(slot), providers: result.publishedProviders });
  const notices = thumbnailNotices(result.outcomes);
  if (notices.length > 0) {
    await runAfterResponse('owner thumbnail mail', () =>
      deps.mailThumbnail({ userId: slot.userId, slotId: slot.id, title, persona: slot.schedule.personaName, notices }),
    );
  }
  await runAfterResponse('discord published', () => deps.discord(slotPublishedMessage(personaName, title, result.publishedProviders)));
  if (result.failedProviders.length > 0) {
    deps.track(
      'video_publish_partial_failure',
      partialFailureProperties(slot, result.failedProviders, result.publishedProviders, result.firstError),
    );
    if (result.nonUserFailedProviders.length > 0) {
      await runAfterResponse('discord partial', () => deps.discord(partialPublishMessage(slot.id, result.nonUserFailedProviders)));
    }
    await runAfterResponse('owner partial mail', () =>
      deps.mailPartial({
        userId: slot.userId,
        slotId: slot.id,
        title,
        persona: slot.schedule.personaName,
        failures: failedOutcomes(result.outcomes),
      }),
    );
  }
}

async function continueSlot(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: AccountPublishResult,
): Promise<void> {
  await holdSlot(deps, slot, result, deps.clock().toISOString());
  deps.track(
    'video_publish_failed',
    publishFailedProperties(slot, result.failureReason, { retryable: true, attempts: result.maxAttempts }),
  );
}

async function continueOrFail(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: AccountPublishResult,
): Promise<void> {
  if (dispatchHopsExhausted(slot)) {
    failPendingOutcomes(result.outcomes, DISPATCH_HOPS_EXHAUSTED_MESSAGE);
    await failSlotPermanently(deps, slot, DISPATCH_HOPS_EXHAUSTED_MESSAGE, {
      attempts: result.maxAttempts,
      outcomes: result.outcomes,
    });
    return;
  }
  await continueSlot(deps, slot, result);
}

function dispatchHopsExhausted(slot: PublishSlot): boolean {
  return (slot.dispatchHops ?? 0) >= MAX_DISPATCH_HOPS;
}

async function publishResolvedSlot(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  media: SlotMedia,
  { title, description, personaName }: { title: string; description: string; personaName: string },
  wait: PublishWait | undefined,
): Promise<boolean> {
  const { store, clock } = deps;
  const thumbnail = await resolveSlotThumbnail(store, slot);

  const dayRetryUsed = slot.outcomes.some((outcome) => outcome.dayRetryUsed === true);
  const syncDispatch = deps.syncDispatch;
  const result = await publishSlotAccounts({
    slot,
    media,
    thumbnail,
    title,
    description,
    publish: deps.publish,
    persistOutcomes: (outcomes, fields) => store.updateSlot(slot.id, { publish_outcomes: outcomes, ...fields }),
    clock,
    logId: deps.newLogId(),
    leaseSeconds: deps.leaseSeconds,
    ...(wait === undefined ? {} : { wait }),
    ...(deps.native === undefined ? {} : { native: deps.native }),
    ...(syncDispatch === undefined ? {} : { syncAlarm: () => syncDispatch(slot.id) }),
    ...(deps.renewLedger === undefined ? {} : { renewLedger: deps.renewLedger }),
  });

  await reportAccountResults(deps, slot, result);

  if (result.expired) return false;
  if (result.budgetExhausted) {
    await continueOrFail(deps, slot, result);
    return false;
  }
  if (result.anyRetrying) {
    await keepForRetry(deps, slot, result);
    return false;
  }

  if (nativeWaiting(result.outcomes)) {
    await holdSlot(deps, slot, result, soonestEvent(result.outcomes, slot.slotAt ?? null, clock()));
    return false;
  }

  if (result.outcomes.some(isSeededOutcome)) {
    await waitForPublishTime(deps, slot, result);
    return false;
  }

  if (result.anyPublished) {
    await finishPublished(deps, slot, result, thumbnail, { title, description, personaName });
    return true;
  }

  if (await scheduleDayRetry(deps, slot, result, dayRetryUsed)) return false;
  const reason = scrubErrorText(result.failureReason, 200);
  await failSlotPermanently(deps, slot, `publish failed after ${result.maxAttempts} attempts: ${reason}`, {
    attempts: result.maxAttempts,
    emitFailedEvent: false,
    outcomes: result.outcomes,
  });
  deps.track(
    'video_publish_failed',
    publishFailedProperties(slot, result.failureReason, { retryable: false, attempts: result.maxAttempts }),
  );
  await runAfterResponse('discord failed', () => deps.discord(slotFailedMessage(personaName, title, reason)));
  return false;
}
