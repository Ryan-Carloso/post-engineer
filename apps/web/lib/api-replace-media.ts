'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';

export async function replaceSlotMedia(slotId: string, uploadId: string): Promise<void> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}/replace-media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uploadId }),
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to replace the media');
  const data = await parseJsonBody<{ success: boolean; error?: string }>(response);
  if (!data?.success) throw new Error(data?.error ?? 'Failed to replace the media');
}

export function useReplaceSlotMediaMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slotId, uploadId }: { slotId: string; uploadId: string }) => replaceSlotMedia(slotId, uploadId),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
      void queryClient.invalidateQueries({ queryKey: ['post-detail', variables.slotId] });
    },
  });
}
