import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import {
  patchPostDetailSlot,
  patchSlotLists,
  removeSlotFromLists,
  restorePostDetail,
  restoreSlotLists,
  snapshotPostDetail,
} from './slot-optimistic';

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
      const snapshot = await snapshotPostDetail(queryClient, variables.slotId);
      const patch: Record<string, unknown> = {};
      if (variables.title !== undefined) patch.title = variables.title;
      if (variables.description !== undefined) patch.description = variables.description;
      patchPostDetailSlot(queryClient, variables.slotId, (slot) => {
        const next = { ...slot };
        if (variables.title !== undefined) next.title = variables.title;
        if (variables.description !== undefined) next.description = variables.description;
        return next;
      });
      const listSnapshot = patchSlotLists(queryClient, variables.slotId, patch);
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

export function useDeleteSlotMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteSlot,
    onMutate: async (slotId) => {
      const snapshot = await snapshotPostDetail(queryClient, slotId);
      const listSnapshot = removeSlotFromLists(queryClient, slotId);
      return { snapshot, listSnapshot };
    },
    onError: (_error, slotId, context) => {
      restorePostDetail(queryClient, slotId, context?.snapshot);
      restoreSlotLists(queryClient, context?.listSnapshot);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
    },
  });
}
