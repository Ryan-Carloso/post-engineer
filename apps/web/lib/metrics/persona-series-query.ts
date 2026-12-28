import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  PersonaSeriesResponseSchema,
  personaSeriesSearchParams,
  type PersonaSeriesQuery,
  type PersonaSeriesRange,
  type PersonaSeriesResponse,
} from '@/lib/contracts/persona-series';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

export type PersonaSeriesFetchResult = PersonaSeriesResponse | { success: false; error: string };

function personaSeriesUrl(query: PersonaSeriesQuery): string {
  const params = personaSeriesSearchParams(query).toString();
  return `/api/metrics/persona-series?${params}`;
}

async function fetchPersonaSeriesMetrics(query: PersonaSeriesQuery): Promise<PersonaSeriesFetchResult> {
  try {
    const response = await fetch(personaSeriesUrl(query), { signal: AbortSignal.timeout(15_000) });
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
  range: PersonaSeriesRange,
): UseQueryResult<PersonaSeriesFetchResult, Error> {
  return useQuery<PersonaSeriesFetchResult, Error>({
    queryKey: ['persona-series', personaId, range],
    queryFn: () => fetchPersonaSeriesMetrics({ personaId, ...range }),
    staleTime: 60_000,
  });
}
