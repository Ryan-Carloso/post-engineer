import { META_PROVIDERS, isSocialProvider } from '@/lib/contracts/providers';
import { THUMBNAIL_FIELD } from '@/lib/contracts/thumbnail';
import { appendFirstComment } from '@/lib/first-comment/form-field';
import { logger } from '@/lib/logger';
import type { PublishHandlerResponse } from '@/lib/upload/publish-handlers';
import type { PublishContentInput, PublishContentRejected, PublishContentResult } from '@/lib/upload/publish-content';
import { targetsFromResults } from '@/lib/publisher/account-results';
import { MAX_PUBLISH_ATTEMPTS, PUBLISH_CALL_TIMEOUT_MS, WAKEUP_CALL_DEADLINE_MS, WAKEUP_WORK_BUDGET_MS } from '@/lib/publisher/constants';
import {
  blankOutcome,
  exhaustOutcome,
  failOutcome,
  indexOutcomes,
  isDue,
  isTerminal,
  leaseIso,
  outcomeKey,
  priorAttempts,
  processingOutcome,
  publishOutcome,
  uploadPendingOutcome,
  upsertOutcome,
} from '@/lib/publisher/outcomes';
import { PublishPlanError, buildProviderPlan, type ProviderPlan } from '@/lib/publisher/plan';
import { diagnosticOf, errorMessageOf } from '@/lib/publisher/scrub-error';
import type { ResolvedThumbnail } from '@/lib/publisher/thumbnail';
import { attemptsOf, type AccountOutcome, type PublishSlot } from '@/lib/publisher/types';
import { parsePendingRemote, PUBLISH_PROCESSING_CODE, type PublishCall } from '@/lib/upload/remote-work';
import type { UploadHop } from '@/lib/upload/resumable/hop';

export type PublishFn = (input: PublishContentInput) => Promise<PublishContentResult>;

type PersistOutcomes = (outcomes: AccountOutcome[], fields: Record<string, unknown>) => Promise<void>;

export interface StoredMediaRef {
  bucket: 'videos' | 'uploads';
  path: string;
}

export interface SlotMedia {
  name: string;
  bytes: Uint8Array<ArrayBuffer> | Blob | null;
  contentType: string;
  storageRef?: StoredMediaRef;
}

export const URL_INGEST_PROVIDERS: ReadonlySet<string> = new Set(META_PROVIDERS);

export interface ProviderFailure {
  provider: string;
  status: number | null;
  message: string;
}

export interface AccountPublishResult {
  outcomes: AccountOutcome[];
  publishedProviders: string[];
  failedProviders: string[];
  nonUserFailedProviders: string[];
  firstError: string;
  maxAttempts: number;
  anyRetrying: boolean;
  anyPublished: boolean;
  newUserNotices: string[];
  providerFailures: ProviderFailure[];
  failureReason: string;
}

export interface PublishAccountsInput {
  slot: PublishSlot;
  media: SlotMedia;
  thumbnail?: ResolvedThumbnail;
  title: string;
  description: string;
  publish: PublishFn;
  persistOutcomes: PersistOutcomes;
  clock: () => Date;
  logId: string;
  wait?: PublishWait;
}

export interface PublishWait {
  signal: AbortSignal;
  deadline: Date;
}

interface StartAttemptsInput {
  slot: PublishSlot;
  provider: string;
  pending: string[];
  media: SlotMedia;
  indexed: ReturnType<typeof indexOutcomes>;
  outcomes: AccountOutcome[];
  legacySlot: boolean;
}

function startAttempts(input: StartAttemptsInput): AccountOutcome[] {
  const { slot, provider, pending, media, indexed, outcomes, legacySlot } = input;
  const started: AccountOutcome[] = [];
  for (const accountId of pending) {
    const key = outcomeKey(provider, accountId, media.name);
    const prior = indexed.get(key);
    if (prior !== undefined && prior.status === 'retrying' && attemptsOf(prior) >= MAX_PUBLISH_ATTEMPTS) {
      exhaustOutcome(prior);
      upsertOutcome(outcomes, prior);
      continue;
    }
    const outcome = blankOutcome(provider, accountId, media.name, priorAttempts(prior, slot.attempts, legacySlot) + 1);
    if (prior !== undefined) carryParkedState(outcome, prior);
    upsertOutcome(outcomes, outcome);
    indexed.set(key, outcome);
    started.push(outcome);
  }
  return started;
}

function settleResponse(
  started: AccountOutcome[],
  startedIds: string[],
  response: PublishHandlerResponse,
  thumbnailUnavailable: boolean,
  provider: string,
  now: Date,
): void {
  const targets = targetsFromResults(startedIds, response.results);
  const parked = new Map((response.pending ?? []).map((item) => [item.accountId, item]));
  for (const outcome of started) {
    const waiting = parked.get(outcome.accountId);
    if (waiting !== undefined && waiting.reason === 'deadline') {
      uploadPendingOutcome(outcome, waiting.state, now);
      continue;
    }
    const target = targets.get(outcome.accountId);
    const remote = target === undefined ? null : processingRemote(target.source);
    if (remote !== null) {
      processingOutcome(outcome, remote, now);
      continue;
    }
    if (target !== undefined && target.kind === 'published') {
      publishOutcome(outcome, target.source);
      if (provider === 'youtube' && thumbnailUnavailable) addOutcomeWarning(outcome, 'THUMBNAIL_FAILED');
      continue;
    }
    const source = target === undefined ? {} : target.source;
    const message = typeof source.error === 'string' && source.error !== '' ? source.error : 'publish reported account failure';
    failOutcome(outcome, message, typeof source.errorCode === 'string' ? source.errorCode : null, now);
    if (waiting !== undefined) outcome.uploadState = waiting.state;
  }
}

function carryParkedState(outcome: AccountOutcome, prior: AccountOutcome): void {
  if (prior.inProgressWaitSeconds !== undefined) outcome.inProgressWaitSeconds = prior.inProgressWaitSeconds;
  if (prior.pendingRemote !== undefined) outcome.pendingRemote = prior.pendingRemote;
  if (prior.uploadState !== undefined) outcome.uploadState = prior.uploadState;
}

const LONG_UPLOAD_PROVIDERS: readonly string[] = ['youtube', 'linkedin'];

function providerOrder(providers: string[], budgeted: boolean): string[] {
  if (!budgeted) return providers;
  const long = (provider: string): boolean => LONG_UPLOAD_PROVIDERS.includes(provider);
  return [...providers.filter((p) => !long(p)), ...providers.filter(long)];
}

function accountIdsFor(provider: string, slot: PublishSlot): string[] {
  const ids = isSocialProvider(provider) ? slot.schedule.accountIds[provider] : [];
  return ids.length > 0 ? ids : [''];
}

function buildForm(plan: ProviderPlan, media: SlotMedia, firstComment: string | null, thumbnail: SlotMedia | null): FormData {
  const form = new FormData();
  for (const [name, value] of plan.fields) form.append(name, value);
  appendFirstComment(form, plan.provider, firstComment);
  if (URL_INGEST_PROVIDERS.has(plan.provider) && media.storageRef !== undefined) {
    form.append('storedMediaPath', media.storageRef.path);
    form.append('storedMediaBucket', media.storageRef.bucket);
    form.append('storedMediaKind', media.contentType.startsWith('video/') ? 'video' : 'image');
  } else {
    if (media.bytes === null) {
      throw new Error(`media bytes are required to publish to ${plan.provider}`);
    }
    const fileField = plan.provider === 'instagram' ? 'file' : 'video';
    form.append(fileField, new File([media.bytes], media.name, { type: media.contentType }));
  }
  if (plan.provider === 'youtube' && thumbnail !== null) {
    if (thumbnail.bytes === null) {
      throw new Error('thumbnail bytes are required to publish to youtube');
    }
    form.append(THUMBNAIL_FIELD, new File([thumbnail.bytes], thumbnail.name, { type: thumbnail.contentType }));
  }
  return form;
}

function processingRemote(source: Record<string, unknown>): ReturnType<typeof parsePendingRemote> {
  return source.errorCode === PUBLISH_PROCESSING_CODE ? parsePendingRemote(source.pendingRemote) : null;
}

function waitsFor(
  wait: PublishWait,
  started: AccountOutcome[],
  persist: PersistOutcomes,
  outcomes: AccountOutcome[],
): { call: PublishCall; hop: UploadHop } {
  const byAccount = new Map(started.map((outcome) => [outcome.accountId, outcome]));
  const states: Record<string, NonNullable<AccountOutcome['uploadState']>> = {};
  for (const outcome of started) if (outcome.uploadState !== undefined) states[outcome.accountId] = outcome.uploadState;
  return {
    call: {
      signal: wait.signal,
      resumeFor: (accountId) => byAccount.get(accountId)?.pendingRemote ?? null,
      remember: async (accountId, remote) => {
        const outcome = byAccount.get(accountId);
        if (outcome === undefined) return;
        outcome.pendingRemote = remote;
        await persist(outcomes, {});
      },
    },
    hop: { deadline: wait.deadline, states },
  };
}

function timedOut(limitMs: number): PublishContentRejected {
  const error = `publish timed out after ${limitMs >= 60_000 ? Math.round(limitMs / 60_000) + ' minutes' : Math.round(limitMs / 1000) + ' seconds'}`;
  return { ok: false, status: 504, errorCode: 'transient', error, cause: new Error(error) };
}

function callLimitMs(input: PublishContentInput, now: Date): number {
  const deadline = input.waits?.hop?.deadline;
  if (!(deadline instanceof Date)) return PUBLISH_CALL_TIMEOUT_MS;
  const grace = WAKEUP_CALL_DEADLINE_MS - WAKEUP_WORK_BUDGET_MS;
  return Math.max(1_000, deadline.getTime() + grace - now.getTime());
}

async function publishWithTimeout(publish: PublishFn, input: PublishContentInput, now: Date): Promise<PublishContentResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limitMs = callLimitMs(input, now);
  const deadline = new Promise<PublishContentResult>((resolve) => {
    timer = setTimeout(() => resolve(timedOut(limitMs)), limitMs);
  });
  try {
    return await Promise.race([publish(input), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function addOutcomeWarning(outcome: AccountOutcome, code: string): void {
  const warnings = outcome.warnings ?? [];
  if (!warnings.includes(code)) outcome.warnings = [...warnings, code];
}

function maxAttemptsOf(outcomes: AccountOutcome[]): number {
  return outcomes.reduce((max, item) => Math.max(max, attemptsOf(item)), 0);
}

function summarize(
  result: AccountPublishResult,
  alreadyUser: Set<string>,
): void {
  const published: string[] = [];
  const failed: string[] = [];
  const nonUser: string[] = [];
  for (const outcome of result.outcomes) {
    const provider = outcome.provider;
    if (outcome.status === 'published') {
      result.anyPublished = true;
      if (!published.includes(provider)) published.push(provider);
    } else if (outcome.status === 'retrying') {
      result.anyRetrying = true;
      if (!failed.includes(provider)) failed.push(provider);
    } else if (outcome.status === 'failed') {
      if (!failed.includes(provider)) failed.push(provider);
      if (!outcome.requiresUser && !nonUser.includes(provider)) nonUser.push(provider);
    }
    const key = outcomeKey(provider, outcome.accountId, outcome.video);
    if (outcome.requiresUser && !alreadyUser.has(key) && outcome.notice !== null) {
      result.newUserNotices.push(outcome.notice);
    }
  }
  result.publishedProviders = published;
  result.failedProviders = failed;
  result.nonUserFailedProviders = nonUser;
  result.maxAttempts = maxAttemptsOf(result.outcomes);
  const names = failed.join(', ') || 'unknown';
  const detail = result.firstError === '' ? '' : `: ${result.firstError}`;
  if (!result.anyPublished) result.failureReason = `all providers failed: ${names}${detail}`;
  else if (result.anyRetrying) result.failureReason = `some accounts still retrying: ${names}${detail}`;
}

export async function publishSlotAccounts(input: PublishAccountsInput): Promise<AccountPublishResult> {
  const { slot, media, title, description, publish, persistOutcomes, clock, logId } = input;
  const thumbnail = input.thumbnail ?? { media: null, unavailable: false };
  const outcomes = slot.outcomes;
  const legacySlot = outcomes.length === 0;
  const indexed = indexOutcomes(outcomes);
  const alreadyUser = new Set<string>();
  for (const [key, outcome] of indexed) if (outcome.requiresUser) alreadyUser.add(key);
  const result: AccountPublishResult = {
    outcomes,
    publishedProviders: [],
    failedProviders: [],
    nonUserFailedProviders: [],
    firstError: '',
    maxAttempts: 0,
    anyRetrying: false,
    anyPublished: false,
    newUserNotices: [],
    providerFailures: [],
    failureReason: '',
  };
  const noteError = (message: string): void => {
    if (result.firstError === '') result.firstError = message;
  };

  const published = new Set(
    outcomes.filter((item) => item.status === 'published').map((item) => `${item.provider}\u0000${item.accountId}`),
  );
  for (const provider of providerOrder(slot.schedule.providers, input.wait !== undefined)) {
    const key = (accountId: string) => outcomeKey(provider, accountId, media.name);
    const pending = accountIdsFor(provider, slot).filter(
      (accountId) =>
        !published.has(`${provider}\u0000${accountId}`) &&
        !isTerminal(indexed.get(key(accountId))) &&
        isDue(indexed.get(key(accountId)), clock()),
    );
    if (pending.length === 0) continue;

    const started = startAttempts({ slot, provider, pending, media, indexed, outcomes, legacySlot });
    if (started.length === 0) continue;

    await persistOutcomes(outcomes, {
      status: 'publishing',
      publish_attempts: maxAttemptsOf(outcomes),
      publish_not_before: leaseIso(clock()),
    });

    const startedIds = started.map((item) => item.accountId);
    let plan: ProviderPlan;
    try {
      plan = buildProviderPlan(provider, title, slot.schedule, description, startedIds, {
        tags: slot.youtubeTags,
        privacy: slot.youtubePrivacy,
      });
    } catch (error) {
      if (!(error instanceof PublishPlanError)) throw error;
      for (const outcome of started) failOutcome(outcome, error.message, 'publish_rejected', clock());
      noteError(error.message);
      await persistOutcomes(outcomes, { publish_attempts: maxAttemptsOf(outcomes) });
      continue;
    }

    const form = buildForm(plan, media, slot.firstComment, thumbnail.media);
    const waits = input.wait === undefined ? undefined : waitsFor(input.wait, started, persistOutcomes, outcomes);
    let publishResult: PublishContentResult;
    try {
      publishResult = await publishWithTimeout(publish, {
        provider: plan.provider,
        userId: slot.userId ?? slot.schedule.userId ?? '',
        formData: form,
        scopeKeyRaw: `slot:${slot.id}:video:${media.name}`,
        logId,
        startTime: Date.now(),
        ...(waits === undefined ? {} : { waits }),
      }, clock());
    } catch (error) {
      const message = errorMessageOf(error);
      for (const outcome of started) failOutcome(outcome, message, null, clock());
      result.providerFailures.push({ provider, status: null, message });
      noteError(message);
      logger.error('[publisher] publish call threw', error, { slotId: slot.id, provider });
      await persistOutcomes(outcomes, { publish_attempts: maxAttemptsOf(outcomes) });
      continue;
    }

    if (!publishResult.ok) {
      for (const outcome of started) failOutcome(outcome, publishResult.error, publishResult.errorCode, clock());
      result.providerFailures.push({ provider, status: publishResult.status, message: publishResult.error });
      noteError(publishResult.error);
      logger.warn('[publisher] provider publish rejected', {
        slotId: slot.id,
        provider,
        status: publishResult.status,
        reason: diagnosticOf(publishResult.cause),
      });
    } else {
      settleResponse(started, startedIds, publishResult.response, thumbnail.unavailable, provider, clock());
    }
    await persistOutcomes(outcomes, { publish_attempts: maxAttemptsOf(outcomes) });
  }

  summarize(result, alreadyUser);
  return result;
}
