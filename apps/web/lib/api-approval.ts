'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { PostDetail } from './api';
import { parseJsonBody, throwForBadResponse } from './api-response';
import {
  patchPostDetailSlot,
  patchSlotLists,
  restorePostDetail,
  restoreSlotLists,
  snapshotPostDetail,
} from './slot-optimistic';

interface SlotDecisionResponse {
  success: boolean;
  status?: string;
  error?: string;
}

async function decideSlot(slotId: string, decision: 'approve' | 'reject' | 'retry'): Promise<string> {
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

async function retrySlot(slotId: string): Promise<string> {
  return decideSlot(slotId, 'retry');
}

export const RETRY_SLOT_MUTATION_KEY = ['retry-slot'] as const;

function invalidateSlotQueries(queryClient: QueryClient, slotId: string): void {
  void queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
  void queryClient.invalidateQueries({ queryKey: ['schedule-range'] });
  void queryClient.invalidateQueries({ queryKey: ['post-detail', slotId] });
}

type SlotDecision = 'approve' | 'reject' | 'retry';

const OPTIMISTIC_SLOT_STATUS: Record<SlotDecision, PostDetail['slot']['status']> = {
  approve: 'ready',
  reject: 'cancelled',
  retry: 'ready',
};

function useSlotDecisionMutation(decision: SlotDecision, mutationKey?: readonly unknown[]) {
  const queryClient = useQueryClient();
  let mutationFn: (slotId: string) => Promise<string>;
  if (decision === 'approve') {
    mutationFn = approveSlot;
  } else if (decision === 'reject') {
    mutationFn = rejectSlot;
  } else {
    mutationFn = retrySlot;
  }
  return useMutation({
    ...(mutationKey === undefined ? {} : { mutationKey }),
    mutationFn,
    onMutate: async (slotId: string) => {
      const snapshot = await snapshotPostDetail(queryClient, slotId);
      const status = OPTIMISTIC_SLOT_STATUS[decision];
      patchPostDetailSlot(queryClient, slotId, (slot) => ({ ...slot, status }));
      const listSnapshot = patchSlotLists(queryClient, slotId, { status });
      return { snapshot, listSnapshot };
    },
    onError: (_error, slotId, context) => {
      restorePostDetail(queryClient, slotId, context?.snapshot);
      restoreSlotLists(queryClient, context?.listSnapshot);
    },
    onSuccess: (_data, slotId) => invalidateSlotQueries(queryClient, slotId),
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
