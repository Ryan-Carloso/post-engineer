import { logger } from '@/lib/logger';
import type { PublishHandlerResponse } from '@/lib/upload/publish-handlers';
import type { PublishContentResult } from '@/lib/upload/publish-content';
import { targetsFromResults } from '@/lib/publisher/account-results';
import { ledgerIntentsOf, rememberLedgerClaims, renewParkedClaims, type RenewLedger } from '@/lib/publisher/round-ledger';
import { settleSeededOutcomes } from '@/lib/native/seed';
import { nativeHandoffProperties } from '@/lib/publisher/events';
import { alarmDue, applyNativeUpload, nativePlanOf, slotAtOf, type NativePlan } from '@/lib/publisher/native-accounts';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { isScheduledNative } from '@/lib/publisher/native-events';
import { MAX_PUBLISH_ATTEMPTS } from '@/lib/publisher/constants';
import { blankOutcome, continueOutcome, exhaustOutcome, failOutcome, indexOutcomes, isDue, isTerminal, leaseIso, outcomeKey, priorAttempts, processingOutcome, providerFailureState, publishOutcome, uploadPendingOutcome, upsertOutcome } from '@/lib/publisher/outcomes';
import { PublishPlanError, buildProviderPlan, publishMediaChoice, type ProviderPlan } from '@/lib/publisher/plan';
import { creditPublishForm } from '@/lib/publisher/post-credit';
import type { MastodonTextLimitsByAccount } from '@/lib/publisher/mastodon-limits';
import { mastodonIdempotencyKey } from '@/lib/mastodon';
import type { AccountPublishLimits } from '@/lib/publisher/account-limits';
import type { ProviderMediaKind } from '@/lib/contracts/providers';
import { callProvider, deadlineExpired, type CallDeadlineExpired } from '@/lib/publisher/provider-call';
import { publishedLateNotice } from '@/lib/publish-user-notice';
import { errorMessageOf, scrubErrorText } from '@/lib/publisher/scrub-error';
import { notePublishRejection, publishFailureMeta } from '@/lib/publisher/provider-round-failure';
import type { ResolvedThumbnail } from '@/lib/publisher/thumbnail';
import { attemptsOf, type AccountOutcome, type PublishSlot } from '@/lib/publisher/types';
import type { AccountPublishResult, NativeUploadTarget, PersistOutcomes, PublishFn, PublishWait, SlotMedia } from '@/lib/publisher/publish-accounts';
import { parsePendingRemote, PUBLISH_PROCESSING_CODE } from '@/lib/upload/remote-work';
import { accountIdsFor, addOutcomeWarning, buildForm, processingRemote } from '@/lib/publisher/provider-round-form';
export { providerOrder, URL_INGEST_PROVIDERS } from '@/lib/publisher/provider-round-form';
import type { PendingUpload } from '@/lib/upload/resumable/hop';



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
    if (provider === 'mastodon') outcome.idempotencyKey = mastodonIdempotencyKey(slot.id, accountId);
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
  publishedLate: boolean;
  firstComment: string | null;
  privacy: string | null;
  slot: PublishSlot;
  track?: (event: string, properties: Record<string, unknown>) => void;
}

function completeTarget(
  outcome: AccountOutcome,
  target: { kind: 'published' | 'failed'; source: Record<string, unknown> },
  context: TargetContext,
): void {
  if (context.native === undefined) publishOutcome(outcome, target.source);
  else {
    applyNativeUpload(outcome, {
      ...context.native,
      now: context.now,
      source: target.source,
      firstComment: context.firstComment,
      privacy: context.privacy,
    });
    if (outcome.native?.status === 'scheduled') {
      context.track?.('video_native_scheduled', nativeHandoffProperties(context.slot, outcome));
    }
  }
  if (context.publishedLate && outcome.status === 'published') {
    addOutcomeWarning(outcome, 'published_late');
    outcome.notice = publishedLateNotice(outcome.provider);
  }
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
  const sourceRemote = parsePendingRemote(source.pendingRemote);
  if (sourceRemote !== null) outcome.pendingRemote = sourceRemote;
  const message = typeof source.error === 'string' && source.error !== '' ? source.error : 'publish reported account failure';
  failOutcome(
    outcome,
    message,
    typeof source.errorCode === 'string' ? source.errorCode : null,
    context.now,
    typeof source.detail === 'string' ? scrubErrorText(source.detail, 500) : null,
    typeof source.retryAfterSeconds === 'number' ? source.retryAfterSeconds : undefined,
    source.remoteTerminal === true,
  );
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
  publishedLate: boolean,
  round: Pick<ProviderRound, 'slot' | 'track'>,
): void {
  const targets = targetsFromResults(startedIds, response.results);
  const parked = new Map<string, PendingUpload>();
  if (response.pending !== undefined) for (const item of response.pending) parked.set(item.accountId, item);
  const context: SettleContext = {
    provider,
    thumbnailUnavailable,
    native,
    now,
    parked,
    deadlineCut,
    publishedLate,
    firstComment: round.slot.firstComment,
    privacy: round.slot.youtubePrivacy ?? null,
    slot: round.slot,
    ...(round.track === undefined ? {} : { track: round.track }),
  };
  for (const outcome of started) settleOutcome(outcome, targets.get(outcome.accountId), context);
}

function carryParkedState(outcome: AccountOutcome, prior: AccountOutcome): void {
  if (prior.inProgressWaitSeconds !== undefined) outcome.inProgressWaitSeconds = prior.inProgressWaitSeconds;
  if (prior.ledgerClaim !== undefined) outcome.ledgerClaim = prior.ledgerClaim;
  if (prior.pendingRemote !== undefined) outcome.pendingRemote = prior.pendingRemote;
  if (prior.uploadState !== undefined) outcome.uploadState = prior.uploadState;
  if (prior.dayRetryUsed === true) outcome.dayRetryUsed = true;
  if (prior.rcQuotaFirstFailedAt !== undefined) outcome.rcQuotaFirstFailedAt = prior.rcQuotaFirstFailedAt;
  if (prior.idempotencyKey !== undefined) outcome.idempotencyKey = prior.idempotencyKey;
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
    if (query.provider === 'youtube' && prior !== undefined && prior.status === 'retrying' && isDue(prior, query.now)) {
      return true;
    }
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

function youtubeVideo(slot: PublishSlot): boolean {
  return slot.mediaKind === 'upload' || slot.mediaKind === 'video';
}

function youtubeRetrySchedule(
  slot: PublishSlot,
  started: AccountOutcome[],
  now: Date,
  nativePlan: NativePlan | null,
): { target: NativeUploadTarget | undefined; publishedLate: boolean } {
  const retry = started.some((item) => attemptsOf(item) > 1);
  const slotAt = slotAtOf(slot);
  if (!retry || slotAt === null || !youtubeVideo(slot) || slot.scheduleMode === 'site') {
    return { target: nativeTargetFor(slot, nativePlan), publishedLate: false };
  }
  if (slotAt.getTime() <= now.getTime()) return { target: undefined, publishedLate: true };
  return {
    target: { network: 'youtube', publishAt: slotAt, slotAt: slotAt.toISOString() },
    publishedLate: false,
  };
}

export interface ProviderRound {
  slot: PublishSlot;
  media: SlotMedia;
  mediaItems: SlotMedia[];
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
  scopeKey: string;
  leaseSeconds: number;
  syncAlarm?: () => Promise<unknown>;
  renewLedger?: RenewLedger;
  accountLimits?: Readonly<Record<string, AccountPublishLimits>>;
  track?: (event: string, properties: Record<string, unknown>) => void;
  mastodonLimits?: MastodonTextLimitsByAccount;
}

function mediaKindOf(contentType: string): ProviderMediaKind | null {
  if (contentType === 'image/jpeg' || contentType === 'image/png') return 'image';
  if (contentType === 'video/mp4' || contentType === 'video/quicktime') return 'video';
  return null;
}

function mediaSizeBytesOf(bytes: SlotMedia['bytes']): number | null {
  if (bytes === null) return null;
  return bytes instanceof Blob ? bytes.size : bytes.byteLength;
}

function roundMediaPlan(round: ProviderRound): { kind: ProviderMediaKind | null; contentType: string; sizeBytes: number | null } {
  if (round.slot.mediaKind === 'text') return { kind: 'text', contentType: '', sizeBytes: null };
  const contentType = round.media.contentType;
  const kind = mediaKindOf(contentType);
  return { kind, contentType, sizeBytes: mediaSizeBytesOf(round.media.bytes) };
}

async function planOrFail(round: ProviderRound, provider: string, started: AccountOutcome[]): Promise<ProviderPlan | null> {
  try {
    return buildProviderPlan(provider, round.title, round.slot.schedule, round.description, started.map((item) => item.accountId), {
      tags: round.slot.youtubeTags,
      privacy: round.slot.youtubePrivacy,
      media: roundMediaPlan(round),
      accountLimits: round.accountLimits ?? {},
    }, publishMediaChoice(round.slot.mediaKind, round.media.contentType), round.mastodonLimits ?? {});
  } catch (error) {
    if (!(error instanceof PublishPlanError)) throw error;
    for (const outcome of started) failOutcome(outcome, error.message, 'content_rejected', round.clock());
    round.noteError(error.message);
    await round.persistOutcomes(round.slot.outcomes, { publish_attempts: maxAttemptsOf(round.slot.outcomes) });
    return null;
  }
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
  const meta = publishFailureMeta(error);
  const detail = meta.detail === null ? null : scrubErrorText(meta.detail, 500);
  for (const outcome of started) {
    failOutcome(outcome, message, null, round.clock(), detail, meta.retryAfterSeconds, meta.remoteTerminal);
  }
  round.result.providerFailures.push({
    provider,
    status: null,
    message: '',
    code: started[0]?.code ?? 'transient',
    ...providerFailureState(started),
    ...(detail === null || detail.trim() === '' ? {} : { detail }),
  });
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

  const plan = await planOrFail(round, provider, started);
  if (plan === null) return;

  await round.persistOutcomes(slot.outcomes, {
    status: 'publishing',
    publish_attempts: maxAttemptsOf(slot.outcomes),
    publish_not_before: leaseIso(clock(), round.leaseSeconds),
  });
  await round.syncAlarm?.();

  const form = buildForm(plan, media, slot.firstComment, round.thumbnail.media, round.mediaItems);
  creditPublishForm(form, plan.provider, plan.accountIds, {
    accountLimits: round.accountLimits ?? {},
    mastodonLimits: round.mastodonLimits ?? {},
  });
  if (provider === 'mastodon') form.append('publishKey', slot.id);
  const schedule = provider === 'youtube'
    ? youtubeRetrySchedule(slot, started, clock(), nativePlan)
    : { target: nativeTargetFor(slot, nativePlan), publishedLate: false };
  const nativeTarget = schedule.target;
  if (nativeTarget !== undefined) form.append('publishAt', nativeTarget.publishAt.toISOString());
  let publishResult: PublishContentResult | CallDeadlineExpired;
  try {
    publishResult = await callProvider({ ...round, ledgerIntents: ledgerIntentsOf(started) }, plan, form, started);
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
    notePublishRejection(round, provider, started, publishResult, clock());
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
      schedule.publishedLate,
      round,
    );
    noteSettledFailures(round, provider, started);
    rememberLedgerClaims(started, publishResult.ledgerClaims);
  }
  await round.persistOutcomes(slot.outcomes, { publish_attempts: maxAttemptsOf(slot.outcomes) });
  await renewParkedClaims(started, round.renewLedger, clock());
}

const PARKED_CODES = new Set(['publish_in_progress', 'upload_pending', PUBLISH_PROCESSING_CODE]);

function noteSettledFailures(round: ProviderRound, provider: string, started: AccountOutcome[]): void {
  for (const outcome of started) {
    if (outcome.status !== 'failed' && outcome.status !== 'retrying') continue;
    const code = outcome.code;
    if (code === null || code === '' || PARKED_CODES.has(code)) continue;
    const message = outcome.error;
    if (message === null || message === '') continue;
    round.result.providerFailures.push({
      provider,
      status: null,
      message: '',
      code,
      ...providerFailureState([outcome]),
      ...(typeof outcome.detail === 'string' && outcome.detail.trim() !== '' ? { detail: outcome.detail } : {}),
    });
  }
}

export function maxAttemptsOf(outcomes: AccountOutcome[]): number {
  return outcomes.reduce((max, item) => Math.max(max, attemptsOf(item)), 0);
}
