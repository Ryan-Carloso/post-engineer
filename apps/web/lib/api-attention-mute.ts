'use client';

import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import { attentionCauseKey, type AttentionCause } from './attention-mutes';
import type { ScheduleRange } from './schedule-range';

export interface MuteChange {
  cause: AttentionCause;
  muted: boolean;
}

interface MuteContext {
  previous: Array<[QueryKey, ScheduleRange | undefined]>;
}

const SCHEDULE_RANGE_KEY = ['schedule-range'] as const;
const MUTE_ERROR = 'Failed to change the alert';

function withMuteChange(range: ScheduleRange, { cause, muted }: MuteChange): ScheduleRange {
  const key = attentionCauseKey(cause);
  const others = range.mutes.filter((mute) => attentionCauseKey(mute) !== key);
  return { ...range, mutes: muted ? [...others, { ...cause, accountName: null }] : others };
}

async function saveMute({ cause, muted }: MuteChange): Promise<void> {
  const response = await fetch('/api/schedule/attention/mute', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...cause, muted }),
  });
  if (!response.ok) await throwForBadResponse(response, MUTE_ERROR);
  const data = await parseJsonBody<{ success: boolean }>(response);
  if (data?.success !== true) throw new Error(MUTE_ERROR);
}

export function useMuteAttentionMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, MuteChange, MuteContext>({
    mutationKey: ['mute-attention'],
    retry: false,
    mutationFn: saveMute,
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: SCHEDULE_RANGE_KEY });
      const previous = queryClient.getQueriesData<ScheduleRange>({ queryKey: SCHEDULE_RANGE_KEY });
      for (const [key, range] of previous) {
        if (range !== undefined) queryClient.setQueryData<ScheduleRange>(key, withMuteChange(range, change));
      }
      return { previous };
    },
    onError: (_error, _change, context) => {
      if (context === undefined) return;
      for (const [key, range] of context.previous) queryClient.setQueryData(key, range);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SCHEDULE_RANGE_KEY });
    },
  });
}
