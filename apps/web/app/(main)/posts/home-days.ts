import type { AttentionDismissal, ScheduledSlot } from '@/lib/api';
import type { PublishProviderFailure, PublishUserNotice } from '@/lib/publish-user-notice';
import { attentionCauseKey, type AttentionCause } from '@/lib/attention-mutes';
import { dayKey } from './calendar-days';
import { visibleFailures } from './[id]/post-failure-notice';
import { calendarGroupOf } from './status';

const ATTENTION_DAYS = 7;
const PAST_DAYS = 14;
const FUTURE_DAYS = 31;

export const SLOT_DISMISSAL = { provider: 'slot', accountId: '', code: 'slot_failed' } as const;

export interface HomeRange {
  key: string;
  from: string;
  to: string;
}

function startOfDay(now: Date, offset: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
}

export function homeRange(now: Date): HomeRange {
  return {
    key: `home-${dayKey(now)}`,
    from: startOfDay(now, -PAST_DAYS).toISOString(),
    to: startOfDay(now, FUTURE_DAYS).toISOString(),
  };
}

interface LegCause {
  provider: string;
  accountId: string;
  code: string;
}

interface AttentionLeg extends LegCause {
  retrying: boolean;
}

function legKey(leg: LegCause): string {
  return `${leg.provider}:${leg.accountId}:${leg.code}`;
}

export function slotLegs(slot: ScheduledSlot): AttentionLeg[] {
  const legs = new Map<string, AttentionLeg>();
  for (const failure of visibleFailures(slot.providerFailures, slot.userNotices)) {
    legs.set(legKey(failure), { provider: failure.provider, accountId: failure.accountId, code: failure.code, retrying: failure.status === 'retrying' });
  }
  if (slot.userNotices !== undefined) {
    for (const notice of slot.userNotices) {
      legs.set(legKey(notice), { provider: notice.provider, accountId: notice.accountId, code: notice.code, retrying: false });
    }
  }
  return [...legs.values()];
}

function samePost(a: ScheduledSlot, b: ScheduledSlot): boolean {
  const titleA = typeof a.title === 'string' ? a.title.trim() : '';
  const titleB = typeof b.title === 'string' ? b.title.trim() : '';
  if (titleA === '' || titleA !== titleB) return false;
  const refA = a.mediaRef ?? null;
  const refB = b.mediaRef ?? null;
  if (refA === null || refB === null) return false;
  return refA === refB;
}

function twinFailedLeg(twin: ScheduledSlot, leg: AttentionLeg): boolean {
  const failed = (failure: PublishProviderFailure | PublishUserNotice): boolean =>
    failure.provider === leg.provider && failure.accountId === leg.accountId;
  return visibleFailures(twin.providerFailures, twin.userNotices).some(failed)
    || (twin.userNotices !== undefined && twin.userNotices.some(failed));
}

function legCoveredBy(slot: ScheduledSlot, leg: AttentionLeg, all: readonly ScheduledSlot[]): boolean {
  for (const twin of all) {
    if (twin.id === slot.id || !samePost(slot, twin)) continue;
    const published = twin.publishLinks !== undefined && twin.publishLinks.some(
      (link) => link.provider === leg.provider && (link.accountId === undefined || link.accountId === leg.accountId),
    );
    if (published) return true;
    if (twin.status !== 'ready' && twin.status !== 'publishing' && twin.status !== 'published') continue;
    const targeted = twin.targetLegs !== undefined && twin.targetLegs.some(
      (target) => target.provider === leg.provider && target.accountId === leg.accountId,
    );
    if (targeted && !twinFailedLeg(twin, leg)) return true;
  }
  return false;
}

function isDismissed(slot: ScheduledSlot, leg: LegCause, dismissals: readonly AttentionDismissal[]): boolean {
  return dismissals.some(
    (dismissal) =>
      dismissal.slotId === slot.id &&
      dismissal.provider === leg.provider &&
      dismissal.accountId === leg.accountId &&
      dismissal.code === leg.code,
  );
}

function isMuted(leg: AttentionLeg, mutes: readonly AttentionCause[]): boolean {
  return mutes.some((mute) => attentionCauseKey(mute) === legKey(leg));
}

function openLegs(
  slot: ScheduledSlot,
  all: readonly ScheduledSlot[],
  dismissals: readonly AttentionDismissal[] = [],
  mutes: readonly AttentionCause[] = [],
): AttentionLeg[] {
  return slotLegs(slot).filter(
    (leg) => !isDismissed(slot, leg, dismissals) && !isMuted(leg, mutes) && !legCoveredBy(slot, leg, all),
  );
}

export function needsAttention(
  slot: ScheduledSlot,
  all: readonly ScheduledSlot[] = [],
  dismissals: readonly AttentionDismissal[] = [],
  mutes: readonly AttentionCause[] = [],
): boolean {
  const legs = slotLegs(slot);
  if (legs.length > 0) return openLegs(slot, all, dismissals, mutes).length > 0;
  if (calendarGroupOf(slot.status) !== 'failed') return false;
  return !isDismissed(slot, SLOT_DISMISSAL, dismissals);
}

function withoutLegs(slot: ScheduledSlot, open: readonly AttentionLeg[]): ScheduledSlot {
  const openKeys = new Set(open.map(legKey));
  const next: ScheduledSlot = { ...slot };
  if (slot.providerFailures !== undefined) {
    next.providerFailures = slot.providerFailures.filter((failure) => openKeys.has(legKey(failure)));
  }
  if (slot.userNotices !== undefined) {
    next.userNotices = slot.userNotices.filter((notice) => openKeys.has(legKey(notice)));
  }
  return next;
}

export function ownerSlot(slot: ScheduledSlot, mutes: readonly AttentionCause[] = []): ScheduledSlot | null {
  const legs = slotLegs(slot);
  if (legs.length === 0) return calendarGroupOf(slot.status) === 'failed' ? slot : null;
  const owned = legs.filter((leg) => !leg.retrying && !isMuted(leg, mutes));
  return owned.length === 0 ? null : withoutLegs(slot, owned);
}

export interface RetryGroup {
  cause: LegCause;
  posts: { slot: ScheduledSlot; nextRetryAt: string | null }[];
}

export function retryGroups(slots: readonly ScheduledSlot[]): RetryGroup[] {
  const groups = new Map<string, RetryGroup>();
  for (const slot of slots) {
    for (const failure of visibleFailures(slot.providerFailures, slot.userNotices)) {
      if (failure.status !== 'retrying') continue;
      const key = legKey(failure);
      const group = groups.get(key) ?? { cause: { provider: failure.provider, accountId: failure.accountId, code: failure.code }, posts: [] };
      group.posts.push({ slot, nextRetryAt: failure.nextRetryAt === undefined ? null : failure.nextRetryAt });
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

export function attentionSlots(
  slots: readonly ScheduledSlot[],
  now: Date,
  dismissals: readonly AttentionDismissal[] = [],
  mutes: readonly AttentionCause[] = [],
): ScheduledSlot[] {
  const from = startOfDay(now, -ATTENTION_DAYS).getTime();
  const result: ScheduledSlot[] = [];
  for (const slot of slots) {
    if (new Date(slot.slotAt).getTime() < from) continue;
    if (!needsAttention(slot, slots, dismissals, mutes)) continue;
    const legs = slotLegs(slot);
    result.push(legs.length === 0 ? slot : withoutLegs(slot, openLegs(slot, slots, dismissals, mutes)));
  }
  return result.sort((a, b) => b.slotAt.localeCompare(a.slotAt));
}
