import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  Last24hResponseSchema,
  last24hSearchParams,
  type Last24hQuery,
  type Last24hResponse,
  type Last24hRowView,
  type MetricsQuery,
} from '@/lib/contracts/metrics';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

export type Last24hFetchResult = Last24hResponse | { success: false; error: string };

export interface Last24hTotalsView {
  videos: number;
  measurements: number;
  views: number | null;
  engagement: number | null;
}

export function toLast24hQuery(query: MetricsQuery): Last24hQuery {
  return {
    personaId: query.personaId,
    accountId: query.accountId,
    provider: query.provider,
  };
}

export function counterTotal(values: ReadonlyArray<number | null>): number | null {
  const reported = values.filter((value): value is number => value !== null);
  if (values.length > 0 && reported.length === 0) return null;
  return reported.reduce((sum, value) => sum + value, 0);
}

export function engagementOf(row: Pick<Last24hRowView, 'likes' | 'comments' | 'saves'>): number | null {
  return counterTotal([row.likes, row.comments, row.saves]);
}

export function last24hTotals(rows: readonly Last24hRowView[]): Last24hTotalsView {
  return {
    videos: new Set(rows.map((row) => row.postId)).size,
    measurements: rows.length,
    views: counterTotal(rows.map((row) => row.views)),
    engagement: counterTotal(rows.map(engagementOf)),
  };
}

export function skippedCount(skipped: Last24hResponse['skipped']): number {
  return skipped.noBaseline + skipped.stale;
}

export function last24hUrl(query: Last24hQuery): string {
  const params = last24hSearchParams(query).toString();
  if (params === '') return '/api/metrics/last-24h';
  return `/api/metrics/last-24h?${params}`;
}

export async function fetchLast24hMetrics(query: Last24hQuery): Promise<Last24hFetchResult> {
  try {
    const response = await fetch(last24hUrl(query));
    if (!response.ok) {
      notifyIfSessionExpired(response);
      return { success: false, error: `status ${response.status}` };
    }
    const body: unknown = await response.json().catch(() => null);
    const parsed = Last24hResponseSchema.safeParse(body);
    if (!parsed.success) return { success: false, error: 'unexpected response' };
    return parsed.data;
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function useLast24hQuery(
  query: Last24hQuery,
  options: { enabled?: boolean } = {},
): UseQueryResult<Last24hFetchResult, Error> {
  return useQuery<Last24hFetchResult, Error>({
    queryKey: ['metrics-last-24h', query.personaId, query.accountId, query.provider],
    queryFn: () => fetchLast24hMetrics(query),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}
