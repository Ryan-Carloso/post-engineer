import { META_PROVIDERS, isSocialProvider } from '@/lib/contracts/providers';
import { THUMBNAIL_FIELD } from '@/lib/contracts/thumbnail';
import { appendFirstComment } from '@/lib/first-comment/form-field';
import { logger } from '@/lib/logger';
import type { PublishHandlerResponse } from '@/lib/upload/publish-handlers';
import type { PublishContentInput, PublishContentRejected, PublishContentResult } from '@/lib/upload/publish-content';
import { targetsFromResults } from '@/lib/publisher/account-results';
import { settleSeededOutcomes } from '@/lib/native/seed';
import { alarmDue, applyNativeUpload, nativePlanOf, slotAtOf, type NativePlan } from '@/lib/publisher/native-accounts';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { isScheduledNative } from '@/lib/publisher/native-events';
import { MAX_PUBLISH_ATTEMPTS, PUBLISH_CALL_TIMEOUT_MS, WAKEUP_CALL_DEADLINE_MS, WAKEUP_WORK_BUDGET_MS } from '@/lib/publisher/constants';
import {
  blankOutcome,
  continueOutcome,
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
import type {
  AccountPublishResult,
  NativeUploadTarget,
  PersistOutcomes,
  PublishFn,
  PublishWait,
  SlotMedia,
} from '@/lib/publisher/publish-accounts';
import { parsePendingRemote, PUBLISH_PROCESSING_CODE, type PublishCall } from '@/lib/upload/remote-work';
import type { PendingUpload, UploadHop } from '@/lib/upload/resumable/hop';

export const URL_INGEST_PROVIDERS: ReadonlySet<string> = new Set(META_PROVIDERS);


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

interface TargetContext {
  provider: string;
  thumbnailUnavailable: boolean;
  native: NativeUploadTarget | undefined;
  now: Date;
  deadlineCut: boolean;
}

function completeTarget(
  outcome: AccountOutcome,
  target: { kind: 'published' | 'failed'; source: Record<string, unknown> },
  context: TargetContext,
): void {
  if (context.native === undefined) publishOutcome(outcome, target.source);
  else applyNativeUpload(outcome, { ...context.native, now: context.now, source: target.source });
  if (context.provider === 'youtube' && context.thumbnailUnavailable) addOutcomeWarning(outcome, 'THUMBNAIL_FAILED');
}

interface SettleContext extends TargetContext {
  parked: Map<string, PendingUpload>;
}

function finishOutcome(
  outcome: AccountOutcome,
  target: { kind: 'published' | 'failed'; source: Record<string, unknown> } | undefined,
  context: SettleContext,
): void {
  if (target !== undefined && target.kind === 'published') {
    completeTarget(outcome, target, context);
    return;
  }
  const source = target === undefined ? {} : target.source;
  const message = typeof source.error === 'string' && source.error !== '' ? source.error : 'publish reported account failure';
  failOutcome(outcome, message, typeof source.errorCode === 'string' ? source.errorCode : null, context.now);
  const waiting = context.parked.get(outcome.accountId);
  if (waiting !== undefined) outcome.uploadState = waiting.state;
  if (context.deadlineCut && outcome.status === 'retrying' && outcome.code === 'transient') {
    continueOutcome(outcome, context.now);
  }
}

function settleOutcome(
  outcome: AccountOutcome,
  target: { kind: 'published' | 'failed'; source: Record<string, unknown> } | undefined,
  context: SettleContext,
): void {
  const waiting = context.parked.get(outcome.accountId);
  if (waiting !== undefined && waiting.reason === 'deadline') {
    uploadPendingOutcome(outcome, waiting.state, context.now);
    return;
  }
  const remote = target === undefined ? null : processingRemote(target.source);
  if (remote === null) {
    finishOutcome(outcome, target, context);
    return;
  }
  processingOutcome(outcome, remote, context.now);
}

function settleResponse(
  started: AccountOutcome[],
  startedIds: string[],
  response: PublishHandlerResponse,
  thumbnailUnavailable: boolean,
  provider: string,
  now: Date,
  native: NativeUploadTarget | undefined,
  deadlineCut: boolean,
): void {
  const targets = targetsFromResults(startedIds, response.results);
  const parked = new Map<string, PendingUpload>();
  if (response.pending !== undefined) for (const item of response.pending) parked.set(item.accountId, item);
  const context: SettleContext = { provider, thumbnailUnavailable, native, now, parked, deadlineCut };
  for (const outcome of started) settleOutcome(outcome, targets.get(outcome.accountId), context);
}

function carryParkedState(outcome: AccountOutcome, prior: AccountOutcome): void {
  if (prior.inProgressWaitSeconds !== undefined) outcome.inProgressWaitSeconds = prior.inProgressWaitSeconds;
  if (prior.pendingRemote !== undefined) outcome.pendingRemote = prior.pendingRemote;
  if (prior.uploadState !== undefined) outcome.uploadState = prior.uploadState;
}

const LONG_UPLOAD_PROVIDERS: readonly string[] = ['youtube', 'linkedin'];

export function providerOrder(providers: string[], budgeted: boolean): string[] {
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
): { call: PublishCall; hop: UploadHop; signal: AbortSignal } {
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
    signal: wait.signal,
  };
}

interface CallDeadlineExpired {
  deadlineExpired: true;
}

function timedOut(limitMs: number): PublishContentRejected {
  const error = `publish timed out after ${limitMs >= 60_000 ? Math.round(limitMs / 60_000) + ' minutes' : Math.round(limitMs / 1000) + ' seconds'}`;
  return { ok: false, status: 504, errorCode: 'transient', error, cause: new Error(error) };
}

function callLimit(input: PublishContentInput, now: Date): { limitMs: number; invocationDeadline: boolean } {
  const deadline = input.waits?.hop?.deadline;
  if (!(deadline instanceof Date)) return { limitMs: PUBLISH_CALL_TIMEOUT_MS, invocationDeadline: false };
  const grace = WAKEUP_CALL_DEADLINE_MS - WAKEUP_WORK_BUDGET_MS;
  return { limitMs: Math.max(1_000, deadline.getTime() + grace - now.getTime()), invocationDeadline: true };
}

function deadlineExpired(result: PublishContentResult | CallDeadlineExpired): result is CallDeadlineExpired {
  return 'deadlineExpired' in result;
}

async function publishWithTimeout(
  publish: PublishFn,
  input: PublishContentInput,
  now: Date,
): Promise<PublishContentResult | CallDeadlineExpired> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { limitMs, invocationDeadline } = callLimit(input, now);
  const deadline = new Promise<PublishContentResult | CallDeadlineExpired>((resolve) => {
    timer = setTimeout(() => resolve(invocationDeadline ? { deadlineExpired: true } : timedOut(limitMs)), limitMs);
  });
  try {
    return await Promise.race([publish(input), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function addOutcomeWarning(outcome: AccountOutcome, code: string): void {
  const warnings = outcome.warnings === undefined ? [] : outcome.warnings;
  if (!warnings.includes(code)) outcome.warnings = [...warnings, code];
}

interface PendingQuery {
  provider: string;
  slot: PublishSlot;
  mediaName: string;
  published: Set<string>;
  indexed: ReturnType<typeof indexOutcomes>;
  nativePlan: NativePlan | null;
  now: Date;
}

function pendingAccounts(query: PendingQuery): string[] {
  return accountIdsFor(query.provider, query.slot).filter((accountId) => {
    if (query.published.has(`${query.provider}\u0000${accountId}`)) return false;
    const prior = query.indexed.get(outcomeKey(query.provider, accountId, query.mediaName));
    if (isTerminal(prior)) return false;
    if (prior !== undefined && isScheduledNative(prior)) return false;
    if (query.nativePlan !== null) return isDue(prior, query.now);
    if (!alarmDue(query.slot, query.now)) return false;
    return isDue(prior, query.now);
  });
}

function nativeTargetFor(slot: PublishSlot, nativePlan: NativePlan | null): NativeUploadTarget | undefined {
  if (nativePlan === null) return undefined;
  const slotAt = slotAtOf(slot);
  return {
    network: nativePlan.network,
    publishAt: nativePlan.publishAt,
    slotAt: slotAt === null ? null : slotAt.toISOString(),
  };
}

export interface ProviderRound {
  slot: PublishSlot;
  media: SlotMedia;
  title: string;
  description: string;
  thumbnail: ResolvedThumbnail;
  publish: PublishFn;
  persistOutcomes: PersistOutcomes;
  clock: () => Date;
  logId: string;
  wait?: PublishWait;
  native?: NativePublisherDeps;
  indexed: ReturnType<typeof indexOutcomes>;
  published: Set<string>;
  legacySlot: boolean;
  result: AccountPublishResult;
  noteError: (message: string) => void;
}

async function planOrFail(round: ProviderRound, provider: string, started: AccountOutcome[]): Promise<ProviderPlan | null> {
  try {
    return buildProviderPlan(provider, round.title, round.slot.schedule, round.description, started.map((item) => item.accountId), {
      tags: round.slot.youtubeTags,
      privacy: round.slot.youtubePrivacy,
    });
  } catch (error) {
    if (!(error instanceof PublishPlanError)) throw error;
    for (const outcome of started) failOutcome(outcome, error.message, 'publish_rejected', round.clock());
    round.noteError(error.message);
    await round.persistOutcomes(round.slot.outcomes, { publish_attempts: maxAttemptsOf(round.slot.outcomes) });
    return null;
  }
}

async function callProvider(
  round: ProviderRound,
  plan: ProviderPlan,
  form: FormData,
  started: AccountOutcome[],
): Promise<PublishContentResult | CallDeadlineExpired> {
  const { slot, media, publish, logId, clock } = round;
  const waits = round.wait === undefined ? undefined : waitsFor(round.wait, started, round.persistOutcomes, slot.outcomes);
  const owner = slot.userId === null ? slot.schedule.userId : slot.userId;
  return publishWithTimeout(publish, {
    provider: plan.provider,
    userId: owner === null ? '' : owner,
    formData: form,
    scopeKeyRaw: `slot:${slot.id}:video:${media.name}`,
    logId,
    startTime: Date.now(),
    ...(waits === undefined ? {} : { waits }),
  }, clock());
}

function budgetSpent(round: ProviderRound): boolean {
  if (round.wait === undefined) return false;
  return round.clock().getTime() >= round.wait.deadline.getTime();
}

function deadlineRetry(
  round: ProviderRound,
  result?: PublishContentResult | CallDeadlineExpired,
): boolean {
  if (result !== undefined) {
    if (deadlineExpired(result)) return true;
    if (result.ok) return false;
  }
  return round.wait !== undefined && round.wait.signal.aborted;
}

async function noteCutCall(round: ProviderRound, provider: string, started: AccountOutcome[]): Promise<void> {
  logger.warn('[publisher] the invocation deadline cut a provider call short; the account continues in the next hop', {
    slotId: round.slot.id,
    provider,
  });
  await noteDeadline(round, started);
}

function noteDeadline(round: ProviderRound, started: AccountOutcome[]): Promise<void> {
  for (const outcome of started) continueOutcome(outcome, round.clock());
  round.result.budgetExhausted = true;
  return round.persistOutcomes(round.slot.outcomes, { publish_attempts: maxAttemptsOf(round.slot.outcomes) });
}

interface RoundStart {
  pending: string[];
  nativePlan: NativePlan | null;
}

async function startRound(round: ProviderRound, provider: string): Promise<RoundStart | null> {
  const { slot, media, clock } = round;
  const nativePlan = round.native === undefined ? null : nativePlanOf(slot, provider, clock());
  const pending = pendingAccounts({
    provider,
    slot,
    mediaName: media.name,
    published: round.published,
    indexed: round.indexed,
    nativePlan,
    now: clock(),
  });
  const settled = settleSeededOutcomes(slot.outcomes, provider, new Set(pending));
  if (settled && pending.length === 0) await round.persistOutcomes(slot.outcomes, {});
  if (pending.length === 0) return null;
  if (budgetSpent(round)) {
    round.result.budgetExhausted = true;
    return null;
  }
  return { pending, nativePlan };
}

async function noteCallFailure(
  round: ProviderRound,
  provider: string,
  started: AccountOutcome[],
  error: unknown,
): Promise<void> {
  if (deadlineRetry(round)) {
    await noteDeadline(round, started);
    return;
  }
  const message = errorMessageOf(error);
  for (const outcome of started) failOutcome(outcome, message, null, round.clock());
  round.result.providerFailures.push({ provider, status: null, message });
  round.noteError(message);
  logger.error('[publisher] publish call threw', error, { slotId: round.slot.id, provider });
  await round.persistOutcomes(round.slot.outcomes, { publish_attempts: maxAttemptsOf(round.slot.outcomes) });
}

export async function runProviderRound(round: ProviderRound, provider: string): Promise<void> {
  const { slot, media, clock } = round;
  const start = await startRound(round, provider);
  if (start === null) return;
  const nativePlan = start.nativePlan;

  const started = startAttempts({
    slot,
    provider,
    pending: start.pending,
    media,
    indexed: round.indexed,
    outcomes: slot.outcomes,
    legacySlot: round.legacySlot,
  });
  if (started.length === 0) return;

  await round.persistOutcomes(slot.outcomes, {
    status: 'publishing',
    publish_attempts: maxAttemptsOf(slot.outcomes),
    publish_not_before: leaseIso(clock()),
  });

  const plan = await planOrFail(round, provider, started);
  if (plan === null) return;

  const form = buildForm(plan, media, slot.firstComment, round.thumbnail.media);
  const nativeTarget = nativeTargetFor(slot, nativePlan);
  if (nativeTarget !== undefined) form.append('publishAt', nativeTarget.publishAt.toISOString());
  let publishResult: PublishContentResult | CallDeadlineExpired;
  try {
    publishResult = await callProvider(round, plan, form, started);
  } catch (error) {
    await noteCallFailure(round, provider, started, error);
    return;
  }

  if (deadlineExpired(publishResult)) {
    await noteCutCall(round, provider, started);
    return;
  }

  if (!publishResult.ok && deadlineRetry(round)) {
    await noteCutCall(round, provider, started);
    return;
  }

  if (!publishResult.ok) {
    for (const outcome of started) failOutcome(outcome, publishResult.error, publishResult.errorCode, clock());
    round.result.providerFailures.push({ provider, status: publishResult.status, message: publishResult.error });
    round.noteError(publishResult.error);
    logger.warn('[publisher] provider publish rejected', {
      slotId: slot.id,
      provider,
      status: publishResult.status,
      reason: diagnosticOf(publishResult.cause),
    });
  } else {
    settleResponse(
      started,
      started.map((item) => item.accountId),
      publishResult.response,
      round.thumbnail.unavailable,
      provider,
      clock(),
      nativeTarget,
      round.wait !== undefined && round.wait.signal.aborted,
    );
  }
  await round.persistOutcomes(slot.outcomes, { publish_attempts: maxAttemptsOf(slot.outcomes) });
}

export function maxAttemptsOf(outcomes: AccountOutcome[]): number {
  return outcomes.reduce((max, item) => Math.max(max, attemptsOf(item)), 0);
}
