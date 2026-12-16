import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import {
  applyOptimisticSlotPatch,
  invalidateSlotQueries,
  prepareOptimisticSlot,
  restoreOptimisticSlot,
} from './optimistic-slots';

export async function updateSlotTitle(slotId: string, title: string): Promise<string> {
  const fields = await updateSlotFields(slotId, { title });
  return fields.title ?? title;
}

async function updateSlotFields(
  slotId: string,
  fields: { title?: string; description?: string },
): Promise<{ title?: string; description?: string }> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to update slot');
  const data = await parseJsonBody<{ success: boolean; title?: string; description?: string; error?: string }>(response);
  if (!data?.success) throw new Error(data?.error ?? 'Failed to update slot');
  return { title: data.title, description: data.description };
}

export async function deleteSlot(slotId: string): Promise<void> {
  const response = await fetch(`/api/schedule/slots/${encodeURIComponent(slotId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to delete slot');
  const data = await parseJsonBody<{ success: boolean; error?: string }>(response);
  if (!data?.success) throw new Error(data?.error ?? 'Failed to delete slot');
}

export function useUpdateSlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ slotId, title, description }: { slotId: string; title?: string; description?: string }) =>
      updateSlotFields(slotId, { title, description }),
    onMutate: async (variables) => {
      const snapshot = await prepareOptimisticSlot(queryClient, variables.slotId);
      applyOptimisticSlotPatch(queryClient, variables.slotId, {
        title: variables.title,
        description: variables.description,
      });
      return snapshot;
    },
    onError: (_error, _variables, snapshot) => {
      if (snapshot !== undefined) restoreOptimisticSlot(queryClient, snapshot);
    },
    onSuccess: (data, variables) => {
      applyOptimisticSlotPatch(queryClient, variables.slotId, {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
      });
      invalidateSlotQueries(queryClient, variables.slotId);
    },
  });
}

export function useDeleteSlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteSlot,
    onMutate: async (slotId) => {
      const snapshot = await prepareOptimisticSlot(queryClient, slotId);
      applyOptimisticSlotPatch(queryClient, slotId, {}, { remove: true, removeDetail: false });
      return snapshot;
    },
    onError: (_error, _slotId, snapshot) => {
      if (snapshot !== undefined) restoreOptimisticSlot(queryClient, snapshot);
    },
    onSuccess: (_data, slotId) => {
      void queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
      void queryClient.invalidateQueries({ queryKey: ['schedule-range'] });
      void queryClient.invalidateQueries({ queryKey: ['post-detail', slotId], refetchType: 'none' });
    },
  });
}
