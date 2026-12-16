import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import {
  PublishFailuresResponseSchema,
  publishFailuresSearchParams,
  type FailurePeriod,
  type MetricsQuery,
  type PublishFailuresQuery,
  type PublishFailuresResponse,
} from './metrics-query';

export type PublishFailuresFetchResult = PublishFailuresResponse | { success: false; error: string };

export function toPublishFailuresQuery(query: MetricsQuery, period: FailurePeriod): PublishFailuresQuery {
  return {
    period,
    personaId: query.personaId,
    accountId: query.accountId,
    provider: query.provider,
  };
}

export function publishFailuresUrl(query: PublishFailuresQuery): string {
  return `/api/metrics/publish-failures?${publishFailuresSearchParams(query).toString()}`;
}

export async function fetchPublishFailuresMetrics(query: PublishFailuresQuery): Promise<PublishFailuresFetchResult> {
  try {
    const response = await fetch(publishFailuresUrl(query));
    if (!response.ok) {
      notifyIfSessionExpired(response);
      return { success: false, error: `status ${response.status}` };
    }
    const body: unknown = await response.json().catch(() => null);
    const parsed = PublishFailuresResponseSchema.safeParse(body);
    if (!parsed.success) return { success: false, error: 'unexpected response' };
    return parsed.data;
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function publishFailuresQueryKey(query: PublishFailuresQuery): readonly unknown[] {
  return ['metrics-publish-failures', query.period, query.personaId, query.accountId, query.provider];
}

export function usePublishFailuresQuery(
  query: PublishFailuresQuery,
  options: { enabled?: boolean } = {},
): UseQueryResult<PublishFailuresFetchResult, Error> {
  return useQuery<PublishFailuresFetchResult, Error>({
    queryKey: publishFailuresQueryKey(query),
    queryFn: () => fetchPublishFailuresMetrics(query),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}
