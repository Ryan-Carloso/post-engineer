'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import {
  applyOptimisticSlotPatch,
  invalidateSlotQueries,
  prepareOptimisticSlot,
  restoreOptimisticSlot,
} from './optimistic-slots';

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
      const snapshot = await prepareOptimisticSlot(queryClient, slotId);
      applyOptimisticSlotPatch(queryClient, slotId, { slotAt });
      return snapshot;
    },
    onError: (_error, _variables, snapshot) => {
      if (snapshot !== undefined) restoreOptimisticSlot(queryClient, snapshot);
    },
    onSuccess: (savedSlotAt, variables) => {
      applyOptimisticSlotPatch(queryClient, variables.slotId, { slotAt: savedSlotAt });
      invalidateSlotQueries(queryClient, variables.slotId);
    },
  });
}
