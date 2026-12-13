import { PROVIDER_LABELS } from '@/lib/account-options';
import { attemptFirstComment } from '@/lib/first-comment/attempt';
import type { FirstCommentWarningCode } from '@/lib/contracts/first-comment';
import type { NativeTarget } from '@/lib/native/adapter';
import { nativeTargetKind } from '@/lib/native/plan';
import { NATIVE_MAX_CONFIRM_CHECKS, nativeConfirmAt, nativeEventTimes } from '@/lib/native/types';
import type { NativeState } from '@/lib/native/types';
import { MAX_PUBLISH_ATTEMPTS, PUBLISH_RETRY_DELAY_SECONDS } from '@/lib/publisher/constants';
import { nativeHandoffProperties } from '@/lib/publisher/events';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import { failOutcome, publishOutcome } from '@/lib/publisher/outcomes';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { attemptsOf, type AccountOutcome, type PublishSlot } from '@/lib/publisher/types';

type NativeStep = 'access_check' | 'confirm';
export type NativeEventsResult = 'waiting' | 'expired';
export type ScheduledOutcome = AccountOutcome & { native: NativeState };

export interface NativeEventsInput {
  slot: PublishSlot;
  deps: NativePublisherDeps;
  now: Date;
  persist: (fields: Record<string, unknown>) => Promise<void>;
  track?: (event: string, properties: Record<string, unknown>) => void;
}

const ACCESS_LAPSED_CODE = 'access_lapsed';
const UNKNOWN_CODE = 'publish_unknown';
const REMOVAL_RETRY_LIMIT = MAX_PUBLISH_ATTEMPTS;

export function isScheduledNative(outcome: AccountOutcome): outcome is ScheduledOutcome {
  return outcome.native !== undefined && outcome.native.status === 'scheduled';
}

function nativeStep(native: NativeState, now: Date): NativeStep | null {
  const times = nativeEventTimes(native.publishAt, now);
  if (times === null) return null;
  if (now.getTime() >= times.confirmAt.getTime()) return 'confirm';
  if (now.getTime() >= times.accessCheckAt.getTime()) return 'access_check';
  return null;
}

function ownEventDue(outcome: AccountOutcome, now: Date): boolean {
  if (outcome.nextEventAt === undefined) return true;
  const at = Date.parse(outcome.nextEventAt);
  return Number.isNaN(at) || at <= now.getTime();
}

function ownerOf(slot: PublishSlot): string | null {
  return slot.userId === null ? slot.schedule.userId : slot.userId;
}

function targetOf(outcome: ScheduledOutcome, slot: PublishSlot): NativeTarget | null {
  const userId = ownerOf(slot);
  if (userId === null) return null;
  return {
    network: outcome.native.network,
    userId,
    accountId: outcome.accountId,
    remoteId: outcome.native.remoteId,
    kind: nativeTargetKind(slot.mediaKind),
  };
}

function nextConfirmAt(native: NativeState, checks: number): string | null {
  const at = nativeConfirmAt(native.publishAt, checks);
  return at === null ? null : at.toISOString();
}

async function accessLapsed(input: NativeEventsInput): Promise<boolean> {
  const userId = ownerOf(input.slot);
  if (userId === null) return false;
  const until = await input.deps.accessUntil(userId);
  if (until === null) return true;
  return until.getTime() <= input.now.getTime();
}

function basedOn(native: NativeState, changes: Partial<NativeState>): NativeState {
  return { ...native, ...changes };
}

function markOutOfSync(outcome: ScheduledOutcome, reason: string, itemUrl: string | null): void {
  outcome.native = basedOn(outcome.native, {
    status: 'out_of_sync',
    outOfSyncReason: scrubErrorText(reason, 200),
    ...(itemUrl === null ? {} : { remoteUrl: itemUrl }),
  });
  delete outcome.nextEventAt;
}

function removalRetryAt(outcome: AccountOutcome, now: Date): Date {
  const used = attemptsOf(outcome);
  outcome.attempts = used + 1;
  const index = Math.min(Math.max(used - 1, 0), PUBLISH_RETRY_DELAY_SECONDS.length - 1);
  return new Date(now.getTime() + (PUBLISH_RETRY_DELAY_SECONDS[index] ?? 0) * 1000);
}

type RemovalOutcome = 'retry' | 'removed';

async function removeOne(outcome: ScheduledOutcome, input: NativeEventsInput): Promise<RemovalOutcome> {
  const target = targetOf(outcome, input.slot);
  if (target === null) {
    markOutOfSync(outcome, 'the slot has no owner to cancel with', null);
    return 'removed';
  }
  const adapter = input.deps.adapter(outcome.native.network);
  const removed = await adapter.remove(target);
  if (removed.ok) {
    outcome.native = basedOn(outcome.native, { status: 'cancelled' });
    return 'removed';
  }
  if (removed.code === 'transient' && attemptsOf(outcome) < REMOVAL_RETRY_LIMIT) {
    outcome.nextEventAt = removalRetryAt(outcome, input.now).toISOString();
    return 'retry';
  }
  markOutOfSync(outcome, removed.message, adapter.remoteUrl(target));
  return 'removed';
}

async function removeScheduled(input: NativeEventsInput): Promise<RemovalOutcome> {
  let retry = false;
  for (const outcome of input.slot.outcomes.filter(isScheduledNative)) {
    if ((await removeOne(outcome, input)) === 'retry') retry = true;
  }
  return retry ? 'retry' : 'removed';
}

function expireOutcomes(input: NativeEventsInput): void {
  for (const outcome of input.slot.outcomes) {
    if (outcome.native === undefined) continue;
    const label = PROVIDER_LABELS[outcome.native.network];
    const kept = outcome.native.status === 'out_of_sync';
    outcome.status = 'failed';
    outcome.code = ACCESS_LAPSED_CODE;
    outcome.requiresUser = true;
    outcome.error = null;
    outcome.retryAt = null;
    delete outcome.nextEventAt;
    outcome.notice =
      `${label} did not publish this post because the access for this account ended. ` +
      (kept
        ? `The scheduled item could not be removed from ${label}: delete it there before scheduling it again.`
        : `The scheduled item was removed from ${label}: restore access and schedule the post again.`);
  }
}

export async function removeScheduledForLapsedAccess(input: NativeEventsInput): Promise<NativeEventsResult> {
  if ((await removeScheduled(input)) === 'retry') {
    await input.persist({ publish_outcomes: input.slot.outcomes });
    return 'waiting';
  }
  expireOutcomes(input);
  await input.persist({ publish_outcomes: input.slot.outcomes });
  await input.deps.expireSlot(input.slot.id);
  return 'expired';
}

function confirmedLink(network: NativeState['network'], url: string | null): Record<string, string> {
  if (url === null) return {};
  if (network === 'youtube') return { videoUrl: url };
  return { permalink: url };
}

function publishConfirmed(outcome: ScheduledOutcome, url: string | null): void {
  outcome.native = basedOn(outcome.native, { status: 'confirmed', ...(url === null ? {} : { remoteUrl: url }) });
  publishOutcome(outcome, confirmedLink(outcome.native.network, url));
  delete outcome.nextEventAt;
}

function addWarning(outcome: AccountOutcome, code: string): void {
  const warnings = outcome.warnings === undefined ? [] : outcome.warnings;
  if (!warnings.includes(code)) outcome.warnings = [...warnings, code];
}

async function failDeferredComment(outcome: ScheduledOutcome, input: NativeEventsInput, code: FirstCommentWarningCode): Promise<void> {
  outcome.firstCommentState = 'failed';
  delete outcome.nextEventAt;
  addWarning(outcome, code);
  input.track?.('video_native_comment_failed', {
    ...nativeHandoffProperties(input.slot, outcome, outcome.native.remoteUrl ?? null),
    code,
  });
  await input.persist({ publish_outcomes: input.slot.outcomes });
}

function owesDeferredComment(outcome: AccountOutcome): outcome is ScheduledOutcome {
  if (outcome.native === undefined || outcome.native.network !== 'youtube') return false;
  const text = outcome.pendingFirstComment;
  if (text === undefined || text === '') return false;
  return outcome.firstCommentState !== 'posting' && outcome.firstCommentState !== 'posted' && outcome.firstCommentState !== 'failed';
}

function commentInterrupted(outcome: AccountOutcome, now: Date): outcome is ScheduledOutcome {
  if (outcome.native === undefined || outcome.native.network !== 'youtube') return false;
  if (outcome.native.status !== 'confirmed' || outcome.firstCommentState !== 'posting') return false;
  return ownEventDue(outcome, now);
}

function commentResumeDue(outcome: AccountOutcome, now: Date): outcome is ScheduledOutcome {
  return owesDeferredComment(outcome) && outcome.native.status === 'confirmed' && ownEventDue(outcome, now);
}

async function holdCommentUntilPosted(outcome: ScheduledOutcome, input: NativeEventsInput): Promise<void> {
  if (!owesDeferredComment(outcome)) return;
  outcome.firstCommentState = 'posting';
  outcome.nextEventAt = input.now.toISOString();
  await input.persist({ publish_outcomes: input.slot.outcomes });
}

function releaseCommentHold(outcome: ScheduledOutcome): void {
  if (outcome.firstCommentState !== 'pending') delete outcome.nextEventAt;
}

async function deliverNativeFirstComment(outcome: ScheduledOutcome, input: NativeEventsInput): Promise<void> {
  if (outcome.native.network !== 'youtube') return;
  const text = outcome.pendingFirstComment;
  if (text === undefined || text === '') return;
  if (outcome.firstCommentState === 'posted' || outcome.firstCommentState === 'failed') return;
  const target = targetOf(outcome, input.slot);
  const postComment = input.deps.adapter(outcome.native.network).postComment;
  if (target === null || postComment === undefined) {
    await failDeferredComment(outcome, input, 'FIRST_COMMENT_FAILED');
    return;
  }
  const comment = await attemptFirstComment({ provider: 'youtube', accountId: outcome.accountId, text }, async (body) => {
    await postComment(target, body);
    return 'posted';
  });
  const warning = comment.warnings?.[0];
  if (warning !== undefined) {
    await failDeferredComment(outcome, input, warning);
    return;
  }
  outcome.firstCommentState = 'posted';
  delete outcome.nextEventAt;
  await input.persist({ publish_outcomes: input.slot.outcomes });
}

function checkOnNetwork(outcome: ScheduledOutcome, detail: string | null): void {
  const label = PROVIDER_LABELS[outcome.native.network];
  outcome.native = basedOn(outcome.native, { status: 'unknown' });
  outcome.status = 'failed';
  outcome.code = UNKNOWN_CODE;
  outcome.requiresUser = true;
  outcome.error = detail === null ? null : scrubErrorText(detail, 200);
  outcome.notice =
    `${label} did not tell us whether it published this post. Check ${label} before posting it again: ` +
    'this slot will not publish it a second time.';
  outcome.retryAt = null;
  delete outcome.nextEventAt;
}

function pendingAgain(outcome: ScheduledOutcome, detail: string | null): void {
  const checks = (outcome.native.checks ?? 0) + 1;
  if (checks >= NATIVE_MAX_CONFIRM_CHECKS) {
    outcome.native = basedOn(outcome.native, { checks });
    checkOnNetwork(outcome, detail);
    return;
  }
  outcome.native = basedOn(outcome.native, { checks });
  outcome.status = 'scheduled';
  outcome.error = detail === null ? null : scrubErrorText(detail, 200);
  const next = nextConfirmAt(outcome.native, checks);
  if (next === null) delete outcome.nextEventAt;
  else outcome.nextEventAt = next;
}

function missingItem(outcome: ScheduledOutcome, now: Date): void {
  const label = PROVIDER_LABELS[outcome.native.network];
  outcome.native = basedOn(outcome.native, { status: 'cancelled' });
  failOutcome(outcome, `${label} no longer has this scheduled post, so it was not published`, UNKNOWN_CODE, now);
  delete outcome.nextEventAt;
}

async function confirmOutcome(outcome: ScheduledOutcome, input: NativeEventsInput): Promise<void> {
  const target = targetOf(outcome, input.slot);
  if (target === null) {
    missingItem(outcome, input.now);
    return;
  }
  const reading = await input.deps.adapter(outcome.native.network).read(target);
  if (!reading.ok) {
    pendingAgain(outcome, reading.message);
    return;
  }
  if (reading.value.status === 'published') {
    publishConfirmed(outcome, reading.value.url);
    input.track?.('video_native_confirmed', nativeHandoffProperties(input.slot, outcome, reading.value.url));
    await holdCommentUntilPosted(outcome, input);
    await deliverNativeFirstComment(outcome, input);
    releaseCommentHold(outcome);
    return;
  }
  if (reading.value.status === 'missing') {
    missingItem(outcome, input.now);
    return;
  }
  pendingAgain(outcome, null);
}

function settleAccessCheck(outcome: ScheduledOutcome): void {
  const next = nextConfirmAt(outcome.native, outcome.native.checks ?? 0);
  if (next === null) delete outcome.nextEventAt;
  else outcome.nextEventAt = next;
  outcome.status = 'scheduled';
  outcome.error = null;
}

async function resumePendingComments(input: NativeEventsInput): Promise<void> {
  for (const outcome of input.slot.outcomes) {
    if (!commentResumeDue(outcome, input.now)) continue;
    await holdCommentUntilPosted(outcome, input);
    await deliverNativeFirstComment(outcome, input);
    releaseCommentHold(outcome);
  }
}

async function settleInterruptedComments(input: NativeEventsInput): Promise<void> {
  for (const outcome of input.slot.outcomes) {
    if (!commentInterrupted(outcome, input.now)) continue;
    await failDeferredComment(outcome, input, 'FIRST_COMMENT_FAILED');
  }
}

export async function runNativeEvents(input: NativeEventsInput): Promise<NativeEventsResult> {
  const due = input.slot.outcomes.filter(
    (outcome): outcome is ScheduledOutcome => isScheduledNative(outcome) && ownEventDue(outcome, input.now),
  );
  const commentDue = input.slot.outcomes.some((outcome) => commentResumeDue(outcome, input.now));
  const interrupted = input.slot.outcomes.some((outcome) => commentInterrupted(outcome, input.now));
  if (due.length === 0 && !commentDue && !interrupted) return 'waiting';
  const stepOf = (outcome: ScheduledOutcome): NativeStep | null => nativeStep(outcome.native, input.now);
  if (due.some((outcome) => stepOf(outcome) === 'access_check') && (await accessLapsed(input))) {
    return removeScheduledForLapsedAccess(input);
  }
  for (const outcome of due) {
    if (stepOf(outcome) === 'confirm') await confirmOutcome(outcome, input);
    else settleAccessCheck(outcome);
  }
  await resumePendingComments(input);
  await settleInterruptedComments(input);
  await input.persist({ publish_outcomes: input.slot.outcomes });
  return 'waiting';
}
