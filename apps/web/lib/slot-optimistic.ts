import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { PostDetail } from './api';

const SLOT_LIST_PREFIXES: Array<readonly [string]> = [['schedule-status'], ['schedule-range']];

export type SlotListSnapshot = Array<readonly [QueryKey, unknown]>;

export function patchSlotLists(
  queryClient: QueryClient,
  slotId: string,
  patch: Record<string, unknown>,
): SlotListSnapshot {
  const snapshot: SlotListSnapshot = [];
  for (const prefix of SLOT_LIST_PREFIXES) {
    for (const [key, data] of queryClient.getQueriesData<unknown>({ queryKey: prefix })) {
      if (!Array.isArray(data)) continue;
      snapshot.push([key, data]);
      queryClient.setQueryData(key, data.map((entry: unknown) => {
        if (typeof entry !== 'object' || entry === null || !('id' in entry)) return entry;
        const slot = entry as { id: unknown };
        return slot.id === slotId ? { ...slot, ...patch } : entry;
      }));
    }
  }
  return snapshot;
}

export function removeSlotFromLists(queryClient: QueryClient, slotId: string): SlotListSnapshot {
  const snapshot: SlotListSnapshot = [];
  for (const prefix of SLOT_LIST_PREFIXES) {
    for (const [key, data] of queryClient.getQueriesData<unknown>({ queryKey: prefix })) {
      if (!Array.isArray(data)) continue;
      snapshot.push([key, data]);
      queryClient.setQueryData(key, data.filter((entry: unknown) => {
        if (typeof entry !== 'object' || entry === null || !('id' in entry)) return true;
        return (entry as { id: unknown }).id !== slotId;
      }));
    }
  }
  return snapshot;
}

export function restoreSlotLists(queryClient: QueryClient, snapshot: SlotListSnapshot | undefined): void {
  if (snapshot === undefined) return;
  for (const [key, data] of snapshot) {
    queryClient.setQueryData(key, data);
  }
}

export async function snapshotPostDetail(
  queryClient: QueryClient,
  slotId: string,
): Promise<PostDetail | undefined> {
  await queryClient.cancelQueries({ queryKey: ['post-detail', slotId] });
  for (const prefix of SLOT_LIST_PREFIXES) {
    await queryClient.cancelQueries({ queryKey: prefix });
  }
  return queryClient.getQueryData<PostDetail>(['post-detail', slotId]);
}

export function patchPostDetailSlot(
  queryClient: QueryClient,
  slotId: string,
  patch: (slot: PostDetail['slot']) => PostDetail['slot'],
): void {
  const snapshot = queryClient.getQueryData<PostDetail>(['post-detail', slotId]);
  if (snapshot === undefined) return;
  queryClient.setQueryData<PostDetail>(['post-detail', slotId], {
    ...snapshot,
    slot: patch(snapshot.slot),
  });
}

export function restorePostDetail(
  queryClient: QueryClient,
  slotId: string,
  snapshot: PostDetail | undefined,
): void {
  if (snapshot !== undefined) {
    queryClient.setQueryData(['post-detail', slotId], snapshot);
  }
}
