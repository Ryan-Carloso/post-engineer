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

interface SlotDecisionResponse {
  success: boolean;
  status?: string;
  error?: string;
}

type SlotDecision = 'approve' | 'reject' | 'retry';

const OPTIMISTIC_STATUS: Record<SlotDecision, SlotStatus> = {
  approve: 'ready',
  reject: 'cancelled',
  retry: 'ready',
};

async function decideSlot(slotId: string, decision: SlotDecision): Promise<string> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}/${decision}`, {
    method: 'POST',
  });
  if (!response.ok) await throwForBadResponse(response, `Failed to ${decision} slot`);
  const data = await parseJsonBody<SlotDecisionResponse>(response);
  if (!data?.success || typeof data.status !== 'string') {
    throw new Error(data?.error ?? `Failed to ${decision} slot`);
  }
  return data.status;
}

export async function approveSlot(slotId: string): Promise<string> {
  return decideSlot(slotId, 'approve');
}

export async function rejectSlot(slotId: string): Promise<string> {
  return decideSlot(slotId, 'reject');
}

export const RETRY_SLOT_MUTATION_KEY = ['retry-slot'] as const;

function optimisticPatch(decision: SlotDecision): SlotPatch {
  return {
    status: OPTIMISTIC_STATUS[decision],
    ...(decision === 'retry'
      ? { error: null, providerFailures: [], userNotices: [], retry: null, commentWarnings: [] }
      : {}),
  };
}

function useSlotDecisionMutation(decision: SlotDecision, mutationKey?: readonly unknown[]) {
  const queryClient = useQueryClient();
  return useMutation({
    ...(mutationKey === undefined ? {} : { mutationKey }),
    mutationFn: (slotId: string) => decideSlot(slotId, decision),
    onMutate: async (slotId) => {
      const snapshot = await prepareOptimisticSlot(queryClient, slotId);
      applyOptimisticSlotPatch(queryClient, slotId, optimisticPatch(decision));
      return snapshot;
    },
    onError: (_error, _slotId, snapshot) => {
      if (snapshot !== undefined) restoreOptimisticSlot(queryClient, snapshot);
    },
    onSuccess: (status, slotId) => {
      applyOptimisticSlotPatch(queryClient, slotId, {
        ...optimisticPatch(decision),
        status: isSlotStatus(status) ? status : OPTIMISTIC_STATUS[decision],
      });
      invalidateSlotQueries(queryClient, slotId);
    },
  });
}

export function useApproveSlotMutation() {
  return useSlotDecisionMutation('approve');
}

export function useRetrySlotMutation() {
  return useSlotDecisionMutation('retry', RETRY_SLOT_MUTATION_KEY);
}

export function useRejectSlotMutation() {
  return useSlotDecisionMutation('reject');
}
