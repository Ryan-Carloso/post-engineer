import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import { HttpStatusError } from '@/lib/errors';
import { fetchScheduleStatus, mapSlot, type AttentionDismissal, type ScheduledSlot, type SlotRow } from '@/lib/api';
import { narrowAttentionMutes, type AttentionMute } from '@/lib/attention-mutes';
import { scheduleRangePollInterval } from '@/lib/polling';

export const RANGE_MAX_SLOTS = 1000;
const HAS_ANY_POST_KEY = ['schedule-has-any-post'] as const;

export interface ScheduleRange {
  slots: ScheduledSlot[];
  truncated: boolean;
  dismissals: AttentionDismissal[];
  mutes: AttentionMute[];
}

interface RangePayload {
  success: boolean;
  slots?: SlotRow[];
  truncated?: boolean;
  dismissals?: AttentionDismissal[];
  mutes?: unknown;
}

function narrowDismissals(value: unknown): AttentionDismissal[] {
  if (!Array.isArray(value)) return [];
  const dismissals: AttentionDismissal[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.slotId !== 'string' || typeof record.provider !== 'string' || typeof record.code !== 'string') continue;
    dismissals.push({
      slotId: record.slotId,
      provider: record.provider,
      accountId: typeof record.accountId === 'string' ? record.accountId : '',
      code: record.code,
    });
  }
  return dismissals;
}

export async function fetchScheduleRange(from: string, to: string, mediaUrls = true): Promise<ScheduleRange> {
  const params = new URLSearchParams({ from, to, mediaUrls: String(mediaUrls) });
  const response = await fetch(`/api/schedule/status?${params.toString()}`);
  const data: RangePayload | null = await response.json().catch(() => null);
  if (!response.ok || !data?.success || !Array.isArray(data.slots)) {
    throw new HttpStatusError('Failed to fetch schedule range', response.status);
  }
  return {
    slots: data.slots.map(mapSlot),
    truncated: data.truncated === true,
    dismissals: narrowDismissals(data.dismissals),
    mutes: narrowAttentionMutes(data.mutes),
  };
}

export function scheduleRangeQueryOptions(monthKey: string, from: string, to: string, mediaUrls = true) {
  return {
    queryKey: ['schedule-range', monthKey, from, to, mediaUrls] as const,
    queryFn: async ({ client }: { client: QueryClient }) => {
      const range = await fetchScheduleRange(from, to, mediaUrls);
      if (range.slots.length > 0) client.setQueryData(HAS_ANY_POST_KEY, true);
      return range;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query: { state: { data: ScheduleRange | undefined } }) =>
      scheduleRangePollInterval(query.state.data),
    placeholderData: keepPreviousData,
  };
}

export function useScheduleRangeQuery(monthKey: string, from: string, to: string, enabled: boolean, mediaUrls = true) {
  return useQuery<ScheduleRange>({
    ...scheduleRangeQueryOptions(monthKey, from, to, mediaUrls),
    enabled,
  });
}

export function useHasAnyPostQuery(enabled: boolean) {
  return useQuery<boolean>({
    queryKey: HAS_ANY_POST_KEY,
    queryFn: async () => {
      const { hasAnyPost } = await fetchScheduleStatus(1);
      return hasAnyPost;
    },
    enabled,
    staleTime: 60_000,
  });
}
