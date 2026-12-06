'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';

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

export function useApproveSlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: approveSlot,
    onSuccess: (_data, slotId) => invalidateSlotQueries(queryClient, slotId),
  });
}

export function useRetrySlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: RETRY_SLOT_MUTATION_KEY,
    mutationFn: retrySlot,
    onSuccess: (_data, slotId) => invalidateSlotQueries(queryClient, slotId),
  });
}

export function useRejectSlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: rejectSlot,
    onSuccess: (_data, slotId) => invalidateSlotQueries(queryClient, slotId),
  });
}
