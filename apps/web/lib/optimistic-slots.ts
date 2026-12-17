import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { PostDetail, ScheduledSlot } from './api';
import type { FirstCommentOutcomeWarning } from './first-comment/outcome-warnings';
import type { PublishProviderFailure, PublishUserNotice } from './publish-user-notice';
import type { SlotRetryState } from './publisher/media-retention';
import type { ScheduleRange } from './schedule-range';

interface ScheduleStatusCache {
  upcoming: ScheduledSlot[];
  recent: ScheduledSlot[];
  hasAnyPost: boolean;
  awaitingCount?: number;
  hasPublishing?: boolean;
}

export interface SlotPatch {
  title?: string | null;
  description?: string | null;
  status?: ScheduledSlot['status'];
  slotAt?: string;
  firstComment?: string | null;
  error?: string | null;
  providerFailures?: PublishProviderFailure[];
  userNotices?: PublishUserNotice[];
  retry?: SlotRetryState;
  commentWarnings?: FirstCommentOutcomeWarning[];
}

interface SlotQuerySnapshot {
  queryKey: QueryKey;
  data: unknown;
}

const SLOT_QUERY_KEYS = (slotId: string): QueryKey[] => [
  ['schedule-status'],
  ['schedule-range'],
  ['post-detail', slotId],
];

export async function prepareOptimisticSlot(queryClient: QueryClient, slotId: string): Promise<SlotQuerySnapshot[]> {
  await Promise.all(SLOT_QUERY_KEYS(slotId).map((queryKey) => queryClient.cancelQueries({ queryKey })));
  return SLOT_QUERY_KEYS(slotId).flatMap((queryKey) =>
    queryClient.getQueriesData({ queryKey }).map(([key, data]) => ({ queryKey: key, data })),
  );
}

export function restoreOptimisticSlot(queryClient: QueryClient, snapshots: readonly SlotQuerySnapshot[]): void {
  for (const snapshot of snapshots) {
    queryClient.setQueryData(snapshot.queryKey, snapshot.data);
  }
}

function patchListSlot(
  slot: ScheduledSlot,
  slotId: string,
  patch: SlotPatch,
  remove: boolean,
): ScheduledSlot | null {
  if (slot.id !== slotId) return slot;
  if (remove) return null;
  const next: ScheduledSlot = { ...slot };
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.description !== undefined) next.description = patch.description;
  if (patch.status !== undefined) next.status = patch.status;
  if (patch.slotAt !== undefined) next.slotAt = patch.slotAt;
  if (patch.error !== undefined) next.error = patch.error;
  if (patch.providerFailures !== undefined) next.providerFailures = patch.providerFailures;
  if (patch.userNotices !== undefined) next.userNotices = patch.userNotices;
  return next.status === 'cancelled' ? null : next;
}

function patchDetailSlot(
  detail: PostDetail,
  slotId: string,
  patch: SlotPatch,
  remove: boolean,
): PostDetail | null {
  if (detail.slot.id !== slotId) return detail;
  if (remove) return null;
  const slot = { ...detail.slot };
  if (patch.title !== undefined) slot.title = patch.title;
  if (patch.description !== undefined) slot.description = patch.description;
  if (patch.status !== undefined) slot.status = patch.status;
  if (patch.slotAt !== undefined) slot.slotAt = patch.slotAt;
  if (patch.firstComment !== undefined) slot.firstComment = patch.firstComment;
  if (patch.error !== undefined) slot.error = patch.error;
  if (patch.providerFailures !== undefined) slot.providerFailures = patch.providerFailures;
  if (patch.userNotices !== undefined) slot.userNotices = patch.userNotices;
  if (patch.retry !== undefined) slot.retry = patch.retry;
  if (patch.commentWarnings !== undefined) slot.commentWarnings = patch.commentWarnings;
  return { ...detail, slot };
}

function patchStatusCache(
  current: ScheduleStatusCache | undefined,
  slotId: string,
  patch: SlotPatch,
  remove: boolean,
): ScheduleStatusCache | undefined {
  if (current === undefined) return current;
  let awaitingDelta = 0;
  let changed = false;
  const patchList = (slots: ScheduledSlot[]): ScheduledSlot[] => {
    const next: ScheduledSlot[] = [];
    for (const slot of slots) {
      if (slot.id !== slotId) {
        next.push(slot);
        continue;
      }
      changed = true;
      const patched = patchListSlot(slot, slotId, patch, remove);
      if (patched === null) {
        if (slot.status === 'awaiting_approval') awaitingDelta -= 1;
        continue;
      }
      if (slot.status === 'awaiting_approval' && patched.status !== 'awaiting_approval') awaitingDelta -= 1;
      next.push(patched);
    }
    return next;
  };
  const upcoming = patchList(current.upcoming);
  const recent = patchList(current.recent);
  if (!changed) return current;
  const listedPublishing = upcoming.some((slot) => slot.status === 'publishing') || recent.some((slot) => slot.status === 'publishing');
  return {
    ...current,
    upcoming,
    recent,
    hasPublishing: current.hasPublishing === true || listedPublishing ? true : current.hasPublishing,
    awaitingCount: current.awaitingCount === undefined
      ? undefined
      : Math.max(0, current.awaitingCount + awaitingDelta),
  };
}

export function applyOptimisticSlotPatch(
  queryClient: QueryClient,
  slotId: string,
  patch: SlotPatch,
  options: { remove?: boolean; removeDetail?: boolean } = {},
): void {
  const remove = options.remove === true;
  queryClient.setQueriesData<ScheduleStatusCache>({ queryKey: ['schedule-status'] }, (current) =>
    patchStatusCache(current, slotId, patch, remove),
  );
  queryClient.setQueriesData<ScheduleRange>({ queryKey: ['schedule-range'] }, (current) => {
    if (current === undefined) return current;
    let changed = false;
    const slots: ScheduledSlot[] = [];
    for (const slot of current.slots) {
      if (slot.id !== slotId) {
        slots.push(slot);
        continue;
      }
      changed = true;
      const next = patchListSlot(slot, slotId, patch, remove);
      if (next !== null) slots.push(next);
    }
    return changed ? { ...current, slots } : current;
  });
  if (remove && options.removeDetail === false) return;
  queryClient.setQueryData<PostDetail | null | undefined>(['post-detail', slotId], (current) => {
    if (current === null || current === undefined) return current;
    return patchDetailSlot(current, slotId, patch, remove);
  });
}

export function invalidateSlotQueries(queryClient: QueryClient, slotId: string): void {
  void queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
  void queryClient.invalidateQueries({ queryKey: ['schedule-range'] });
  void queryClient.invalidateQueries({ queryKey: ['post-detail', slotId] });
}
