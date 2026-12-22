import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  ListExperimentTestsResponseSchema,
  type ExperimentTest,
} from '@/lib/contracts/experiment-tests';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

async function fetchExperimentTests(personaId: string): Promise<ExperimentTest[]> {
  const response = await fetch(`/api/experiments/tests?${new URLSearchParams({ personaId }).toString()}`);
  notifyIfSessionExpired(response);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body: unknown = await response.json().catch(() => null);
  const parsed = ListExperimentTestsResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('unexpected response');
  return parsed.data.tests;
}

export function useExperimentTestsQuery(personaId: string): UseQueryResult<ExperimentTest[], Error> {
  return useQuery<ExperimentTest[], Error>({
    queryKey: ['experiment-tests', personaId],
    queryFn: () => fetchExperimentTests(personaId),
    enabled: personaId.trim() !== '',
    staleTime: 60_000,
  });
}
