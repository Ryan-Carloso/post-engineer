'use client';

import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import type { AttentionDismissal } from './schedule-status';
import type { ScheduleRange } from './schedule-range';

interface DismissResponse {
  success: boolean;
  error?: string;
}

const DISMISS_ATTENTION_MUTATION_KEY = ['dismiss-attention'] as const;
const SCHEDULE_RANGE_KEY = ['schedule-range'] as const;

interface DismissContext {
  previous: Array<[QueryKey, ScheduleRange | undefined]>;
}

function dismissalKey(dismissal: AttentionDismissal): string {
  return `${dismissal.slotId}:${dismissal.provider}:${dismissal.accountId}:${dismissal.code}`;
}

function withDismissals(range: ScheduleRange, items: readonly AttentionDismissal[]): ScheduleRange {
  const known = new Set(range.dismissals.map(dismissalKey));
  const added = items.filter((item) => !known.has(dismissalKey(item)));
  if (added.length === 0) return range;
  return { ...range, dismissals: [...range.dismissals, ...added] };
}

async function dismissBatch(items: AttentionDismissal[]): Promise<void> {
  const response = await fetch('/api/schedule/attention/dismiss-batch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  if (!response.ok) await throwForBadResponse(response, 'Failed to mark as handled');
  const data = await parseJsonBody<DismissResponse>(response);
  if (!data?.success) throw new Error(data?.error ?? 'Failed to mark as handled');
}

export function useDismissAttentionMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, AttentionDismissal[], DismissContext>({
    mutationKey: DISMISS_ATTENTION_MUTATION_KEY,
    retry: false,
    mutationFn: dismissBatch,
    onMutate: async (items) => {
      await queryClient.cancelQueries({ queryKey: SCHEDULE_RANGE_KEY });
      const previous = queryClient.getQueriesData<ScheduleRange>({ queryKey: SCHEDULE_RANGE_KEY });
      for (const [key, range] of previous) {
        if (range !== undefined) queryClient.setQueryData<ScheduleRange>(key, withDismissals(range, items));
      }
      return { previous };
    },
    onError: (_error, _items, context) => {
      if (context === undefined) return;
      for (const [key, range] of context.previous) {
        queryClient.setQueryData(key, range);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SCHEDULE_RANGE_KEY });
    },
  });
}
