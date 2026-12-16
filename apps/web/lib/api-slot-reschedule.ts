'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import {
  patchPostDetailSlot,
  patchSlotLists,
  restorePostDetail,
  restoreSlotLists,
  snapshotPostDetail,
} from './slot-optimistic';

export async function rescheduleSlot(slotId: string, slotAt: string): Promise<string> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slotAt }),
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to reschedule slot');
  const data = await parseJsonBody<{ success: boolean; slotAt?: string; error?: string }>(response);
  if (!data?.success) throw new Error(data?.error ?? 'Failed to reschedule slot');
  return data.slotAt ?? slotAt;
}

export function useRescheduleSlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slotId, slotAt }: { slotId: string; slotAt: string }) =>
      rescheduleSlot(slotId, slotAt),
    onMutate: async ({ slotId, slotAt }) => {
      const snapshot = await snapshotPostDetail(queryClient, slotId);
      patchPostDetailSlot(queryClient, slotId, (slot) => ({ ...slot, slotAt }));
      const listSnapshot = patchSlotLists(queryClient, slotId, { slotAt });
      return { snapshot, listSnapshot };
    },
    onError: (_error, variables, context) => {
      restorePostDetail(queryClient, variables.slotId, context?.snapshot);
      restoreSlotLists(queryClient, context?.listSnapshot);
    },
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
      void queryClient.invalidateQueries({ queryKey: ['post-detail', variables.slotId] });
    },
  });
}
