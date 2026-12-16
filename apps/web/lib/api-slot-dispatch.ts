'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import type { PostDetail } from './api';
import { snapshotPostDetail } from './slot-optimistic';

const RETRY_FAILED = 'Failed to schedule the wake-up for this post.';

export async function retrySlotDispatch(slotId: string): Promise<void> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}/dispatch`, { method: 'POST' });
  if (!response.ok) await throwForBadResponse(response, RETRY_FAILED);
  const data = await parseJsonBody<{ success: boolean; scheduled?: boolean; error?: string }>(response);
  if (data?.success !== true || data.scheduled !== true) throw new Error(data?.error ?? RETRY_FAILED);
}

function markDispatchScheduled(queryClient: QueryClient, forSlotId: string): void {
  const snapshot = queryClient.getQueryData<PostDetail>(['post-detail', forSlotId]);
  if (snapshot?.slot.dispatch === undefined) return;
  queryClient.setQueryData<PostDetail>(['post-detail', forSlotId], {
    ...snapshot,
    slot: { ...snapshot.slot, dispatch: { ...snapshot.slot.dispatch, scheduled: true } },
  });
}

export function useSlotDispatchRetryMutation(slotId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => retrySlotDispatch(slotId),
    onMutate: async () => {
      const snapshot = await snapshotPostDetail(queryClient, slotId);
      markDispatchScheduled(queryClient, slotId);
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(['post-detail', slotId], context.snapshot);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['post-detail', slotId] });
    },
  });
}
