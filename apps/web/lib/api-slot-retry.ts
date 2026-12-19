'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import { isSlotStatus, type SlotStatus } from './contracts/slot-lifecycle';
import {
  applyOptimisticSlotPatch,
  invalidateSlotQueries,
  prepareOptimisticSlot,
  restoreOptimisticSlot,
  type SlotPatch,
} from './optimistic-slots';

interface SlotRetryResponse {
  success: boolean;
  status?: string;
  error?: string;
}

const RETRIED_STATUS: SlotStatus = 'ready';

async function retrySlot(slotId: string): Promise<string> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}/retry`, {
    method: 'POST',
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to retry slot');
  const data = await parseJsonBody<SlotRetryResponse>(response);
  if (!data?.success || typeof data.status !== 'string') {
    throw new Error(data?.error ?? 'Failed to retry slot');
  }
  return data.status;
}

export const RETRY_SLOT_MUTATION_KEY = ['retry-slot'] as const;

const RETRY_PATCH: SlotPatch = {
  status: RETRIED_STATUS,
  error: null,
  providerFailures: [],
  userNotices: [],
  retry: null,
  commentWarnings: [],
};

export function useRetrySlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: RETRY_SLOT_MUTATION_KEY,
    mutationFn: (slotId: string) => retrySlot(slotId),
    onMutate: async (slotId) => {
      const snapshot = await prepareOptimisticSlot(queryClient, slotId);
      applyOptimisticSlotPatch(queryClient, slotId, RETRY_PATCH);
      return snapshot;
    },
    onError: (_error, _slotId, snapshot) => {
      if (snapshot !== undefined) restoreOptimisticSlot(queryClient, snapshot);
    },
    onSuccess: (status, slotId) => {
      applyOptimisticSlotPatch(queryClient, slotId, {
        ...RETRY_PATCH,
        status: isSlotStatus(status) ? status : RETRIED_STATUS,
      });
      invalidateSlotQueries(queryClient, slotId);
    },
  });
}
