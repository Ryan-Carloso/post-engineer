import { runAfterResponse } from '@/lib/after-response';
import { syncSlotMediaExpiry } from '@/lib/dispatch/media-expiry';
import { MAX_DISPATCH_HOPS, SLOT_FAILED, SLOT_PUBLISHED, SLOT_PUBLISHING, SLOT_READY, WAKEUP_CALL_DEADLINE_MS } from '@/lib/publisher/constants';
import { classifiedFailureFields, partialFailureProperties, providerFailedProperties, publishFailedProperties, publishTrackingContext } from '@/lib/publisher/events';
import { resolveExistingMedia } from '@/lib/publisher/existing-media';
import { allAccountsPublished, publishedMediaExpiresAt } from '@/lib/publisher/media-retention';
import { DISPATCH_HOPS_EXHAUSTED_MESSAGE, failPendingOutcomes, nextDelaySeconds, nextEventAtOf } from '@/lib/publisher/outcomes';
import { isSeededOutcome } from '@/lib/native/seed';
import { nativePlanOf, nativeWaiting } from '@/lib/publisher/native-accounts';
import type { RenewLedger } from '@/lib/publisher/round-ledger';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import type { MastodonTextLimitsByAccount } from '@/lib/publisher/mastodon-limits';
import { loadSlotMastodonLimits } from '@/lib/publisher/publish-slot-limits';
import { validateBoundPlan, type LoadedUpload } from '@/lib/publisher/publish-slot-plan';
import type { AccountPublishLimits } from '@/lib/publisher/account-limits';
import { publishSlotAccounts, type AccountPublishResult, type PublishFn, type PublishWait, type SlotMedia } from '@/lib/publisher/publish-accounts';
import { keepMediaForRetry, scheduleDayRetry } from '@/lib/publisher/day-retry';
import { claimSlotThumbnail, resolveSlotThumbnail, thumbnailNotices } from '@/lib/publisher/thumbnail';
import { providerFailureNotice } from '@/lib/publish-user-notice';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { newlyFailedOutcomes, reportTerminalProviderFailures, reportTerminalSlotFailure, snapshotFailedOutcomes } from '@/lib/publisher/terminal-failure';
import type { PublisherStore } from '@/lib/publisher/store-types';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { PublishFailedMail, PublishFailure, PublishPartialMail, PublishRetryingMail, ThumbnailMail } from '@/lib/publisher/owner-mail';
import { partialPublishMessage, slotFailedMessage, slotPublishedMessage, userActionMessage } from '@/lib/publisher/discord';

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
  terminalOutcomes?: AccountOutcome[];
}

export function failedOutcomes(outcomes: AccountOutcome[] | undefined): PublishFailure[] {
  return (outcomes ?? [])
    .filter((outcome) => outcome.status === 'failed')
    .map((outcome) => ({
      provider: outcome.provider,
      accountId: outcome.accountId,
      reason: outcome.notice ? outcome.notice : providerFailureNotice(outcome.provider, outcome.code ?? '', true),
      ...(typeof outcome.code === 'string' ? { code: outcome.code } : {}),
      requiresUser: outcome.requiresUser,
    }));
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
  const terminalOutcomes = options.terminalOutcomes ?? options.outcomes;
  if (terminalOutcomes !== undefined && terminalOutcomes.some((outcome) => outcome.status === 'failed')) {
    reportTerminalProviderFailures(slot.id, terminalOutcomes);
  } else if (options.terminalOutcomes === undefined) {
    reportTerminalSlotFailure(slot.id, error);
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

async function ensureSlotReadyToPublish(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  description: string,
  now: Date,
): Promise<{ ok: true; mastodonLimits: MastodonTextLimitsByAccount; accountLimits: Record<string, AccountPublishLimits>; upload: LoadedUpload } | { ok: false }> {
  const limitsLoad = await loadSlotMastodonLimits(deps.store, slot, now);
  if (limitsLoad.status === 'deferred') return { ok: false };
  if (limitsLoad.status === 'failure') {
    await failSlotPermanently(
      deps,
      slot,
      limitsLoad.failure,
      limitsLoad.attempts === undefined ? {} : { attempts: limitsLoad.attempts },
    );
    return { ok: false };
  }
  const plan = await validateBoundPlan(deps, slot, slot.title ?? '', description, now, limitsLoad.limits);
  if (plan.status === 'deferred') return { ok: false };
  if (plan.status === 'failed') {
    await failSlotPermanently(deps, slot, plan.failure, plan.attempts === undefined ? {} : { attempts: plan.attempts });
    return { ok: false };
  }
  return { ok: true, mastodonLimits: limitsLoad.limits, accountLimits: plan.accountLimits, upload: plan.upload };
}

function trackPublishStarted(deps: PublishSlotDeps, slot: PublishSlot, now: Date): void {
  if (slot.resumed) return;
  const nativePlan = deps.native === undefined
    ? undefined
    : slot.schedule.providers.map((provider) => nativePlanOf(slot, provider, now)).find((plan) => plan !== null);
  const context = publishTrackingContext(slot);
  deps.track(
    'video_publish_started',
    nativePlan === undefined ? context : { ...context, native: true, publishAt: nativePlan.publishAt.toISOString() },
  );
}

export async function publishSlot(deps: PublishSlotDeps, slot: PublishSlot): Promise<boolean> {
  const { store, clock } = deps;
  const now = clock();
  const title = slot.title ?? 'Scheduled post';
  const description = (slot.description ?? '').trim();
  const personaName = slot.schedule.personaName ?? 'Persona';
  const wait = workWait(deps);
  const ready = await ensureSlotReadyToPublish(deps, slot, description, now);
  if (!ready.ok) return false;
  trackPublishStarted(deps, slot, now);
  if (slot.mediaKind !== 'upload' && slot.mediaKind !== 'image' && slot.mediaKind !== 'text') {
    await failSlotPermanently(deps, slot, 'slot has no uploaded media');
    return false;
  }
  const resolved = await resolveExistingMedia(
    store,
    (reason) => failSlotPermanently(deps, slot, reason),
    slot,
    now,
    ready.upload,
  );
  if (resolved === null) return false;
  try {
    return await publishResolvedSlot(deps, slot, resolved.media, { title, description, personaName }, wait, ready.mastodonLimits, ready.accountLimits, resolved.items);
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

function rcQuotaParkedKey(outcome: AccountOutcome): string {
  return `${outcome.provider}\u0000${outcome.accountId}\u0000${outcome.video}`;
}

function parkedRcQuotaOutcomes(outcomes: AccountOutcome[]): AccountOutcome[] {
  return outcomes.filter((outcome) => outcome.status === 'retrying' && outcome.code === 'rc_quota');
}

async function keepForRetry(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: Awaited<ReturnType<typeof publishSlotAccounts>>,
  parkedBefore: ReadonlySet<string>,
): Promise<void> {
  await holdSlot(deps, slot, result, soonestRetry(result.outcomes, deps.clock()));
  await keepMediaForRetry(deps, slot.id);
  deps.track(
    'video_publish_failed',
    publishFailedProperties(slot, result.failureReason, {
      retryable: true,
      attempts: result.maxAttempts,
      ...classifiedFailureFields(result.outcomes, true),
    }),
  );
  const parked = parkedRcQuotaOutcomes(result.outcomes).filter((outcome) => !parkedBefore.has(rcQuotaParkedKey(outcome)));
  if (parked.length === 0) return;
  const retryAt = soonestRetry(parked, deps.clock());
  await runAfterResponse('owner retry mail', () =>
    deps.mailRetrying({
      userId: slot.userId,
      slotId: slot.id,
      title: slot.title === null ? '' : slot.title,
      reason: providerFailureNotice(parked[0]?.provider ?? '3speak', 'rc_quota'),
      persona: slot.schedule.personaName,
      failures: parked.map((outcome) => ({
        provider: outcome.provider,
        accountId: outcome.accountId,
        reason: providerFailureNotice(outcome.provider, 'rc_quota'),
        code: 'rc_quota',
        requiresUser: false,
      })),
      retryAt,
    }),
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
      partialFailureProperties(slot, result.failedProviders, result.publishedProviders, result.outcomes),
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
    publishFailedProperties(slot, result.failureReason, {
      retryable: true,
      attempts: result.maxAttempts,
      ...classifiedFailureFields(result.outcomes, true),
    }),
  );
}

async function continueOrFail(
  deps: PublishSlotDeps,
  slot: PublishSlot,
  result: AccountPublishResult,
  before: ReadonlySet<string>,
): Promise<void> {
  if (dispatchHopsExhausted(slot)) {
    failPendingOutcomes(result.outcomes, DISPATCH_HOPS_EXHAUSTED_MESSAGE);
    await failSlotPermanently(deps, slot, DISPATCH_HOPS_EXHAUSTED_MESSAGE, {
      attempts: result.maxAttempts,
      outcomes: result.outcomes,
      terminalOutcomes: newlyFailedOutcomes(before, result.outcomes),
    });
    return;
  }
  reportTerminalProviderFailures(slot.id, newlyFailedOutcomes(before, result.outcomes));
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
  mastodonLimits: MastodonTextLimitsByAccount,
  accountLimits: Record<string, AccountPublishLimits>,
  mediaItems?: SlotMedia[],
): Promise<boolean> {
  const { store, clock } = deps;
  const thumbnail = await resolveSlotThumbnail(store, slot);

  const dayRetryUsed = slot.outcomes.some((outcome) => outcome.dayRetryUsed === true && outcome.status !== 'published');
  const syncDispatch = deps.syncDispatch;
  const before = snapshotFailedOutcomes(slot.outcomes);
  const parkedBefore = new Set(parkedRcQuotaOutcomes(slot.outcomes).map(rcQuotaParkedKey));
  const result = await publishSlotAccounts({
    slot,
    media,
    ...(mediaItems === undefined ? {} : { mediaItems }),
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
    accountLimits,
    track: deps.track,
    mastodonLimits,
  });

  await reportAccountResults(deps, slot, result);

  if (result.expired) {
    reportTerminalProviderFailures(slot.id, newlyFailedOutcomes(before, result.outcomes));
    return false;
  }
  if (result.budgetExhausted) {
    await continueOrFail(deps, slot, result, before);
    return false;
  }
  if (result.anyRetrying) {
    reportTerminalProviderFailures(slot.id, newlyFailedOutcomes(before, result.outcomes));
    await keepForRetry(deps, slot, result, parkedBefore);
    return false;
  }

  if (nativeWaiting(result.outcomes)) {
    reportTerminalProviderFailures(slot.id, newlyFailedOutcomes(before, result.outcomes));
    await holdSlot(deps, slot, result, soonestEvent(result.outcomes, slot.slotAt ?? null, clock()));
    return false;
  }

  if (result.outcomes.some(isSeededOutcome)) {
    reportTerminalProviderFailures(slot.id, newlyFailedOutcomes(before, result.outcomes));
    await waitForPublishTime(deps, slot, result);
    return false;
  }

  if (result.anyPublished) {
    reportTerminalProviderFailures(slot.id, newlyFailedOutcomes(before, result.outcomes));
    await finishPublished(deps, slot, result, thumbnail, { title, description, personaName });
    return true;
  }

  if (await scheduleDayRetry(deps, slot, result, dayRetryUsed)) return false;
  const reason = scrubErrorText(result.failureReason, 200);
  await failSlotPermanently(deps, slot, `publish failed after ${result.maxAttempts} attempts: ${reason}`, {
    attempts: result.maxAttempts,
    emitFailedEvent: false,
    outcomes: result.outcomes,
    terminalOutcomes: newlyFailedOutcomes(before, result.outcomes),
  });
  deps.track(
    'video_publish_failed',
    publishFailedProperties(slot, result.failureReason, {
      retryable: false,
      attempts: result.maxAttempts,
      ...classifiedFailureFields(result.outcomes, false),
    }),
  );
  await runAfterResponse('discord failed', () => deps.discord(slotFailedMessage(personaName, title, reason)));
  return false;
}
