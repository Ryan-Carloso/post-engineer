'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import type { AttentionDismissal } from './schedule-status';

interface DismissResponse {
  success: boolean;
  error?: string;
}

async function dismissLeg(slotId: string, leg: Omit<AttentionDismissal, 'slotId'>): Promise<void> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}/dismiss-attention`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(leg),
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to mark as handled');
  const data = await parseJsonBody<DismissResponse>(response);
  if (!data?.success) throw new Error(data?.error ?? 'Failed to mark as handled');
}

export const DISMISS_ATTENTION_MUTATION_KEY = ['dismiss-attention'] as const;

export function useDismissAttentionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: DISMISS_ATTENTION_MUTATION_KEY,
    mutationFn: async ({ slotId, legs }: { slotId: string; legs: Omit<AttentionDismissal, 'slotId'>[] }) => {
      for (const leg of legs) await dismissLeg(slotId, leg);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['schedule-range'] });
    },
  });
}
