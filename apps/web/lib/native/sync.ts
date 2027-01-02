import { PROVIDER_LABELS } from '@/lib/account-options';
import type { NativeAdapter, NativeEdit, NativeTarget } from '@/lib/native/adapter';
import { facebookKindOf, nativeTargetKind } from '@/lib/native/plan';
import {
  cancelRefusal,
  combinedRefusal,
  editRefusal,
  frozenRefusal,
  notScheduledRefusal,
  openOnNetworkRefusal,
  removalRefusal,
  type NativeRefusal,
} from '@/lib/native/sync-messages';
import {
  isResyncable,
  nativeEventTimes,
  nativeWindowFor,
  type NativeFailureCode,
  type NativeNetwork,
  type NativeScheduleStatus,
  type NativeState,
} from '@/lib/native/types';
import { failOutcome, nextEventAtOf } from '@/lib/publisher/outcomes';
import { withPostCredit } from '@/lib/publisher/post-credit';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import type { AccountOutcome } from '@/lib/publisher/types';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';

const EDITABLE_STATUSES: readonly NativeScheduleStatus[] = ['scheduled', 'out_of_sync'];
export const CANCELLABLE_STATUSES: readonly NativeScheduleStatus[] = ['scheduled', 'out_of_sync', 'unknown'];
const HARD_FAILURES: readonly NativeFailureCode[] = ['transient', 'unauthorized'];
const REASON_MAX_CHARS = 200;

export type NativeOutcome = AccountOutcome & { native: NativeState };

export interface NativeSyncSlot {
  id: string;
  userId: string;
  slotAt: string | null;
  publishNotBefore: string | null;
  mediaKind: string | null;
  title: string | null;
  description: string | null;
  tags: string[] | null;
  outcomes: AccountOutcome[];
}

export interface NativeSyncEdit {
  slotAt?: string;
  title?: string;
  description?: string;
  tags?: string[];
  thumbnail?: YoutubeThumbnail;
}

export interface NativeSyncDeps {
  adapter(network: NativeNetwork): NativeAdapter;
  saveOutcomes(slotId: string, outcomes: AccountOutcome[]): Promise<void>;
  clock(): Date;
}

interface NativeEditPlan {
  publishAt: Date | null;
  slotAt: string | null;
  title: string | null;
  description: string | null;
  tags: string[] | null;
  thumbnail: YoutubeThumbnail | null;
}

export type NativeEditResult = { ok: true; outOfSync: NativeNetwork[] } | { ok: false; refusal: NativeRefusal };
export type NativeCancelResult = { ok: true; removed: NativeNetwork[] } | { ok: false; refusal: NativeRefusal };

type AppliedEdit =
  | { kind: 'updated'; outcome: NativeOutcome; network: NativeNetwork; publishAt: Date }
  | { kind: 'out_of_sync'; outcome: NativeOutcome; network: NativeNetwork; reason: string }
  | { kind: 'alarm'; outcome: NativeOutcome; network: NativeNetwork };

type Attempt = { ok: true; value: AppliedEdit } | { ok: false; refusal: NativeRefusal };

function hasNative(outcome: AccountOutcome): outcome is NativeOutcome {
  return outcome.native !== undefined;
}

function withStatus(slot: NativeSyncSlot, statuses: readonly NativeScheduleStatus[]): NativeOutcome[] {
  return slot.outcomes.filter((outcome): outcome is NativeOutcome => hasNative(outcome) && statuses.includes(outcome.native.status));
}

function editableNativeOutcomes(slot: NativeSyncSlot): NativeOutcome[] {
  return withStatus(slot, EDITABLE_STATUSES);
}

export function cancellableNativeOutcomes(slot: NativeSyncSlot): NativeOutcome[] {
  return withStatus(slot, CANCELLABLE_STATUSES);
}

function timeOf(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function latestOf(at: number | null, floor: number | null): number | null {
  if (at === null) return floor;
  if (floor === null) return at;
  return Math.max(at, floor);
}

function editPlanOf(slot: NativeSyncSlot, edit: NativeSyncEdit): NativeEditPlan {
  const slotAt = edit.slotAt ?? slot.slotAt;
  const publishAtMs = latestOf(timeOf(slotAt), timeOf(slot.publishNotBefore));
  return {
    publishAt: publishAtMs === null ? null : new Date(publishAtMs),
    slotAt,
    title: edit.title ?? slot.title,
    description: edit.description ?? slot.description,
    tags: edit.tags ?? slot.tags,
    thumbnail: edit.thumbnail ?? null,
  };
}

export function assertNotFrozen(slot: NativeSyncSlot, now: Date): NativeRefusal | null {
  for (const outcome of editableNativeOutcomes(slot)) {
    const times = nativeEventTimes(outcome.native.publishAt, now);
    if (times !== null && now.getTime() >= times.freezeAt.getTime()) return frozenRefusal(outcome.native.network);
  }
  return null;
}

export function nativeTargetOf(outcome: NativeOutcome, slot: NativeSyncSlot, userId: string): NativeTarget {
  return {
    network: outcome.native.network,
    userId,
    accountId: outcome.accountId,
    remoteId: outcome.native.remoteId,
    kind: nativeTargetKind(slot.mediaKind),
  };
}

function adapterEdit(plan: NativeEditPlan, publishAt: Date, network: NativeNetwork, accountId: string): NativeEdit {
  const noAccountLimits = { accountLimits: {}, mastodonLimits: {} };
  return {
    publishAt,
    ...(plan.title === null ? {} : { title: plan.title }),
    ...(plan.description === null ? {} : { description: withPostCredit(network, plan.description, [accountId], noAccountLimits) }),
    ...(plan.tags === null ? {} : { tags: plan.tags }),
    ...(plan.thumbnail === null || network !== 'youtube' ? {} : { thumbnail: plan.thumbnail }),
  };
}

function setNextEvent(
  outcome: AccountOutcome,
  slotAt: string | null,
  publishNotBefore: string | null,
  now: Date,
): void {
  const next = nextEventAtOf(outcome, slotAt, now, { publishNotBefore });
  if (next === null) delete outcome.nextEventAt;
  else outcome.nextEventAt = next.toISOString();
}

function markScheduled(outcome: NativeOutcome): void {
  outcome.status = 'scheduled';
  outcome.code = null;
  outcome.requiresUser = false;
  outcome.notice = null;
  outcome.error = null;
  delete outcome.detail;
  outcome.retryAt = null;
}

function markOutOfSync(
  outcome: NativeOutcome,
  network: NativeNetwork,
  reason: string,
  options: { remoteDeleteRefused?: boolean } = {},
): void {
  outcome.native = {
    ...outcome.native,
    network,
    status: 'out_of_sync',
    outOfSyncReason: scrubErrorText(reason, REASON_MAX_CHARS),
    ...(options.remoteDeleteRefused === true ? { resyncable: false } : {}),
  };
  delete outcome.nextEventAt;
}

function resetToPending(outcome: AccountOutcome): void {
  delete outcome.native;
  delete outcome.pendingRemote;
  delete outcome.uploadState;
  outcome.status = 'pending';
  outcome.code = null;
  outcome.attempts = 0;
  outcome.requiresUser = false;
  outcome.notice = null;
  outcome.error = null;
  outcome.retryAt = null;
}

async function fallbackToAlarm(
  outcome: NativeOutcome,
  slot: NativeSyncSlot,
  deps: NativeSyncDeps,
): Promise<Attempt> {
  const network = outcome.native.network;
  const removed = await deps.adapter(network).remove(nativeTargetOf(outcome, slot, slot.userId));
  if (!removed.ok && removed.code !== 'not_found') return { ok: false, refusal: removalRefusal(network, removed) };
  return { ok: true, value: { kind: 'alarm', outcome, network } };
}

async function updateRemote(
  outcome: NativeOutcome,
  plan: NativeEditPlan,
  publishAt: Date,
  slot: NativeSyncSlot,
  now: Date,
  deps: NativeSyncDeps,
): Promise<Attempt> {
  const network = outcome.native.network;
  const updated = await deps
    .adapter(network)
    .update(nativeTargetOf(outcome, slot, slot.userId), adapterEdit(plan, publishAt, network, outcome.accountId), now);
  if (updated.ok) return { ok: true, value: { kind: 'updated', outcome, network, publishAt: updated.value.publishAt } };
  if (HARD_FAILURES.includes(updated.code)) return { ok: false, refusal: editRefusal(network, updated) };
  return { ok: true, value: { kind: 'out_of_sync', outcome, network, reason: updated.message } };
}

async function applyEdit(
  outcome: NativeOutcome,
  slot: NativeSyncSlot,
  plan: NativeEditPlan,
  now: Date,
  deps: NativeSyncDeps,
): Promise<Attempt> {
  const { publishAt } = plan;
  if (publishAt === null) {
    const reason = 'the post has no scheduled time';
    return { ok: true, value: { kind: 'out_of_sync', outcome, network: outcome.native.network, reason } };
  }
  const window = nativeWindowFor(outcome.native.network, facebookKindOf(slot.mediaKind), publishAt.toISOString(), now);
  if (window === 'alarm') return fallbackToAlarm(outcome, slot, deps);
  return updateRemote(outcome, plan, publishAt, slot, now, deps);
}

function commitEdit(item: AppliedEdit, slot: NativeSyncSlot, plan: NativeEditPlan, now: Date): void {
  if (item.kind === 'out_of_sync') {
    markOutOfSync(item.outcome, item.network, item.reason);
    return;
  }
  if (item.kind === 'alarm') {
    resetToPending(item.outcome);
    setNextEvent(item.outcome, plan.slotAt, slot.publishNotBefore, now);
    return;
  }
  const native = item.outcome.native;
  item.outcome.native = {
    ...native,
    publishAt: item.publishAt.toISOString(),
    syncedVersion: native.syncedVersion + 1,
    status: 'scheduled',
  };
  delete item.outcome.native.checks;
  delete item.outcome.native.confirmFailureCode;
  delete item.outcome.native.outOfSyncReason;
  delete item.outcome.native.resyncable;
  markScheduled(item.outcome);
  setNextEvent(item.outcome, plan.slotAt, slot.publishNotBefore, now);
}

export async function syncNativeEdit(
  input: { slot: NativeSyncSlot; edit: NativeSyncEdit },
  deps: NativeSyncDeps,
): Promise<NativeEditResult> {
  const { slot, edit } = input;
  const natives = editableNativeOutcomes(slot);
  if (natives.length === 0) return { ok: true, outOfSync: [] };
  const now = deps.clock();
  const frozen = assertNotFrozen(slot, now);
  if (frozen !== null) return { ok: false, refusal: frozen };
  const plan = editPlanOf(slot, edit);
  const applied: AppliedEdit[] = [];
  for (const outcome of natives) {
    const attempt = await applyEdit(outcome, slot, plan, now, deps);
    if (!attempt.ok) {
      if (applied.length > 0) {
        for (const item of applied) commitEdit(item, slot, plan, now);
        await deps.saveOutcomes(slot.id, slot.outcomes);
      }
      return { ok: false, refusal: attempt.refusal };
    }
    applied.push(attempt.value);
  }
  for (const item of applied) commitEdit(item, slot, plan, now);
  await deps.saveOutcomes(slot.id, slot.outcomes);
  const outOfSync = applied.filter((item) => item.kind === 'out_of_sync').map((item) => item.network);
  return { ok: true, outOfSync };
}

type RemovalAttempt = { ok: true } | { ok: false; refusal: NativeRefusal; canRetry: boolean };

async function removeOne(
  outcome: NativeOutcome,
  slot: NativeSyncSlot,
  deps: NativeSyncDeps,
): Promise<RemovalAttempt> {
  const network = outcome.native.network;
  const removed = await deps.adapter(network).remove(nativeTargetOf(outcome, slot, slot.userId));
  if (removed.ok || removed.code === 'not_found') return { ok: true };
  if (removed.code === 'unsupported') {
    markOutOfSync(outcome, network, removed.message, { remoteDeleteRefused: true });
    return { ok: false, refusal: openOnNetworkRefusal(network, outcome.native.remoteUrl ?? null), canRetry: false };
  }
  markOutOfSync(outcome, network, removed.message);
  return { ok: false, refusal: cancelRefusal(network, removed), canRetry: removed.code !== 'unauthorized' };
}

async function mayAlreadyBeLive(outcome: NativeOutcome, slot: NativeSyncSlot, deps: NativeSyncDeps): Promise<boolean> {
  const publishAt = timeOf(outcome.native.publishAt);
  const isDue = publishAt === null || publishAt <= deps.clock().getTime();
  const reading = await deps.adapter(outcome.native.network).read(nativeTargetOf(outcome, slot, slot.userId));
  if (!reading.ok) return isDue && reading.code !== 'not_found';
  if (reading.value.status === 'published') return true;
  return isDue && reading.value.status === 'pending';
}

async function removeUnlessLive(
  outcome: NativeOutcome,
  slot: NativeSyncSlot,
  deps: NativeSyncDeps,
): Promise<RemovalAttempt> {
  if (await mayAlreadyBeLive(outcome, slot, deps)) {
    return { ok: false, refusal: openOnNetworkRefusal(outcome.native.network, outcome.native.remoteUrl ?? null), canRetry: false };
  }
  return removeOne(outcome, slot, deps);
}

function markCancelled(outcome: NativeOutcome): void {
  outcome.native = { ...outcome.native, status: 'cancelled' };
  delete outcome.native.checks;
  delete outcome.native.confirmFailureCode;
  delete outcome.native.outOfSyncReason;
  delete outcome.native.resyncable;
  delete outcome.nextEventAt;
}

function findNativeOutcome(
  slot: NativeSyncSlot,
  provider: NativeNetwork,
  accountId: string,
): NativeOutcome | null {
  for (const outcome of slot.outcomes) {
    if (!hasNative(outcome)) continue;
    if (outcome.native.network === provider && outcome.accountId === accountId) return outcome;
  }
  return null;
}

export async function cancelNativeForSlot(
  input: { slot: NativeSyncSlot; only?: readonly NativeOutcome[] },
  deps: NativeSyncDeps,
): Promise<NativeCancelResult> {
  const { slot } = input;
  const natives = input.only ?? cancellableNativeOutcomes(slot);
  if (natives.length === 0) return { ok: true, removed: [] };
  const removed: NativeNetwork[] = [];
  const refusals: NativeRefusal[] = [];
  for (const outcome of natives) {
    const attempt = await removeUnlessLive(outcome, slot, deps);
    if (attempt.ok) {
      markCancelled(outcome);
      removed.push(outcome.native.network);
    } else {
      refusals.push(attempt.refusal);
    }
  }
  await deps.saveOutcomes(slot.id, slot.outcomes);
  if (refusals.length > 0) return { ok: false, refusal: combinedRefusal(refusals) };
  return { ok: true, removed };
}

export async function clearNativeForReupload(
  input: { slot: NativeSyncSlot },
  deps: NativeSyncDeps,
): Promise<NativeCancelResult> {
  const { slot } = input;
  const now = deps.clock();
  const natives = editableNativeOutcomes(slot);
  if (natives.length === 0) return { ok: true, removed: [] };
  const removed: NativeNetwork[] = [];
  const refusals: NativeRefusal[] = [];
  for (const outcome of natives) {
    const attempt = await removeUnlessLive(outcome, slot, deps);
    if (!attempt.ok) {
      refusals.push(attempt.refusal);
      continue;
    }
    const network = outcome.native.network;
    resetToPending(outcome);
    outcome.nextEventAt = now.toISOString();
    removed.push(network);
  }
  await deps.saveOutcomes(slot.id, slot.outcomes);
  if (refusals.length > 0) return { ok: false, refusal: combinedRefusal(refusals) };
  return { ok: true, removed };
}

export async function resyncNativeAccount(
  input: { slot: NativeSyncSlot; provider: NativeNetwork; accountId: string },
  deps: NativeSyncDeps,
): Promise<NativeCancelResult> {
  const { slot, provider, accountId } = input;
  const outcome = findNativeOutcome(slot, provider, accountId);
  if (outcome === null) return { ok: false, refusal: notScheduledRefusal(provider) };
  if (!EDITABLE_STATUSES.includes(outcome.native.status) || !isResyncable(outcome.native)) {
    return { ok: false, refusal: openOnNetworkRefusal(provider, outcome.native.remoteUrl ?? null) };
  }
  const now = deps.clock();
  const frozen = assertNotFrozen({ ...slot, outcomes: [outcome] }, now);
  if (frozen !== null) return { ok: false, refusal: frozen };
  const attempt = await removeUnlessLive(outcome, slot, deps);
  if (!attempt.ok) {
    await deps.saveOutcomes(slot.id, slot.outcomes);
    return { ok: false, refusal: attempt.refusal };
  }
  resetToPending(outcome);
  outcome.nextEventAt = now.toISOString();
  await deps.saveOutcomes(slot.id, slot.outcomes);
  return { ok: true, removed: [provider] };
}

type NativeAccountCancelResult = { ok: true; removed: NativeNetwork[] } | { ok: false; refusal: NativeRefusal; canRetry: boolean };

export async function cancelNativeAccount(
  input: { slot: NativeSyncSlot; provider: NativeNetwork; accountId: string },
  deps: NativeSyncDeps,
): Promise<NativeAccountCancelResult> {
  const { slot, provider, accountId } = input;
  const outcome = findNativeOutcome(slot, provider, accountId);
  if (outcome === null || !CANCELLABLE_STATUSES.includes(outcome.native.status)) return { ok: true, removed: [] };
  if (await mayAlreadyBeLive(outcome, slot, deps)) return { ok: true, removed: [] };
  const attempt = await removeOne(outcome, slot, deps);
  if (!attempt.ok) {
    await deps.saveOutcomes(slot.id, slot.outcomes);
    return attempt;
  }
  markCancelled(outcome);
  failOutcome(outcome, `${PROVIDER_LABELS[provider]} was disconnected before this post published`, 'disconnected', deps.clock());
  delete outcome.nextEventAt;
  await deps.saveOutcomes(slot.id, slot.outcomes);
  return { ok: true, removed: [provider] };
}
