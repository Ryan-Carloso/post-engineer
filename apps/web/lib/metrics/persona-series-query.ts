import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  PersonaSeriesResponseSchema,
  personaSeriesSearchParams,
  type PersonaSeriesPeriod,
  type PersonaSeriesResponse,
} from '@/lib/contracts/persona-series';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

export type PersonaSeriesFetchResult = PersonaSeriesResponse | { success: false; error: string };

export function personaSeriesUrl(personaId: string, period: PersonaSeriesPeriod): string {
  const params = personaSeriesSearchParams({ personaId, period }).toString();
  return `/api/metrics/persona-series?${params}`;
}

export async function fetchPersonaSeriesMetrics(
  personaId: string,
  period: PersonaSeriesPeriod,
): Promise<PersonaSeriesFetchResult> {
  try {
    const response = await fetch(personaSeriesUrl(personaId, period), { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) {
      notifyIfSessionExpired(response);
      return { success: false, error: `status ${response.status}` };
    }
    const body: unknown = await response.json().catch(() => null);
    const parsed = PersonaSeriesResponseSchema.safeParse(body);
    if (!parsed.success) return { success: false, error: 'unexpected response' };
    return parsed.data;
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function usePersonaSeriesQuery(
  personaId: string,
  period: PersonaSeriesPeriod,
): UseQueryResult<PersonaSeriesFetchResult, Error> {
  return useQuery<PersonaSeriesFetchResult, Error>({
    queryKey: ['persona-series', personaId, period],
    queryFn: () => fetchPersonaSeriesMetrics(personaId, period),
    staleTime: 60_000,
  });
}
