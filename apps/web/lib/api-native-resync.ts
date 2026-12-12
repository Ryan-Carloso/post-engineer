'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import type { NativeNetwork } from './native/types';

export interface NativeResyncInput {
  provider: NativeNetwork;
  accountId: string;
}

const RESYNC_FAILED = 'Failed to reschedule the post on the network.';

export async function resyncNativeSlot(slotId: string, input: NativeResyncInput): Promise<void> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}/native/resync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: input.provider, accountId: input.accountId }),
  });
  if (!response.ok) await throwForBadResponse(response, RESYNC_FAILED);
  const data = await parseJsonBody<{ success: boolean; error?: string }>(response);
  if (data?.success !== true) throw new Error(data?.error ?? RESYNC_FAILED);
}

export function useNativeResyncMutation(slotId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NativeResyncInput) => resyncNativeSlot(slotId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['post-detail', slotId] });
      void queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
    },
  });
}
