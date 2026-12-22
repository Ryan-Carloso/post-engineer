import { PROVIDER_LABELS } from '@/lib/account-options';
import { planNative } from '@/lib/native/plan';
import { isNativeNetwork } from '@/lib/native/types';
import type { NativeNetwork } from '@/lib/native/types';
import { failOutcome, nextEventAtOf } from '@/lib/publisher/outcomes';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';

const NATIVE_SCHEDULED_STATUS = 'scheduled';

export interface NativeUploadInput {
  network: NativeNetwork;
  publishAt: Date;
  slotAt: string | null;
  now: Date;
  source: Record<string, unknown>;
  firstComment?: string | null;
  privacy?: string | null;
}

export function slotAtOf(slot: PublishSlot): Date | null {
  if (slot.slotAt === undefined || slot.slotAt === null) return null;
  const at = new Date(slot.slotAt);
  return Number.isNaN(at.getTime()) ? null : at;
}

export interface NativePlan {
  network: NativeNetwork;
  publishAt: Date;
}

export function nativePlanOf(slot: PublishSlot, provider: string, now: Date): NativePlan | null {
  const slotAt = slotAtOf(slot);
  if (slotAt === null || !isNativeNetwork(provider)) return null;
  if (planNative({ provider, mediaKind: slot.mediaKind, slotAt, now, privacy: slot.youtubePrivacy ?? null, scheduleMode: slot.scheduleMode ?? null }) !== 'native') return null;
  return { network: provider, publishAt: slotAt };
}

export function alarmDue(slot: PublishSlot, now: Date): boolean {
  const slotAt = slotAtOf(slot);
  return slotAt === null || slotAt.getTime() <= now.getTime();
}

function firstName(source: Record<string, unknown>, names: readonly string[]): string | null {
  for (const name of names) {
    const value = source[name];
    if (typeof value === 'string' && value !== '') return value;
  }
  return null;
}

function nativeRemoteIdOf(source: Record<string, unknown>): string | null {
  return firstName(source, ['videoId', 'postId']);
}

function nativeRemoteUrlOf(source: Record<string, unknown>): string | null {
  return firstName(source, ['videoUrl', 'permalink']);
}

function stringWarnings(source: Record<string, unknown>): string[] {
  const raw = source.warnings;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item !== '');
}

function youtubePrivacyOf(privacy: string | null | undefined): 'public' | 'private' | 'unlisted' {
  if (privacy === 'private' || privacy === 'unlisted') return privacy;
  return 'public';
}

export function applyNativeUpload(outcome: AccountOutcome, input: NativeUploadInput): void {
  const label = PROVIDER_LABELS[input.network];
  const remoteId = nativeRemoteIdOf(input.source);
  if (remoteId === null) {
    failOutcome(outcome, `${label} returned no id for the scheduled post`, 'publish_rejected', input.now);
    return;
  }
  const remoteUrl = nativeRemoteUrlOf(input.source);
  const warnings = stringWarnings(input.source);
  if (warnings.length > 0) outcome.warnings = warnings;
  const privacy = input.network === 'youtube' ? youtubePrivacyOf(input.privacy) : null;
  outcome.native = {
    network: input.network,
    remoteId,
    publishAt: input.publishAt.toISOString(),
    syncedVersion: 1,
    status: NATIVE_SCHEDULED_STATUS,
    ...(remoteUrl === null ? {} : { remoteUrl }),
    ...(privacy === null ? {} : { privacy }),
  };
  if (input.network === 'youtube' && typeof input.firstComment === 'string' && input.firstComment !== '') {
    outcome.pendingFirstComment = input.firstComment;
    outcome.firstCommentState = 'pending';
  }
  outcome.status = NATIVE_SCHEDULED_STATUS;
  outcome.code = null;
  outcome.requiresUser = false;
  outcome.notice = null;
  outcome.error = null;
  outcome.retryAt = null;
  delete outcome.pendingRemote;
  delete outcome.uploadState;
  const next = nextEventAtOf(outcome, input.slotAt, input.now);
  if (next === null) delete outcome.nextEventAt;
  else outcome.nextEventAt = next.toISOString();
}

export function nativeWaiting(outcomes: AccountOutcome[]): boolean {
  return outcomes.some((outcome) => outcome.native !== undefined && outcome.native.status === NATIVE_SCHEDULED_STATUS);
}
