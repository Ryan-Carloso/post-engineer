'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';

const RETRY_FAILED = 'Failed to schedule the wake-up for this post.';

export async function retrySlotDispatch(slotId: string): Promise<void> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}/dispatch`, { method: 'POST' });
  if (!response.ok) await throwForBadResponse(response, RETRY_FAILED);
  const data = await parseJsonBody<{ success: boolean; scheduled?: boolean; error?: string }>(response);
  if (data?.success !== true || data.scheduled !== true) throw new Error(data?.error ?? RETRY_FAILED);
}

export function useSlotDispatchRetryMutation(slotId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => retrySlotDispatch(slotId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['post-detail', slotId] });
    },
  });
}
