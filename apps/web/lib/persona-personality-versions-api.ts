import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ListPersonaPersonalityVersionsResponseSchema,
  RollbackPersonaPersonalityResponseSchema,
  type PersonaPersonalityVersion,
} from './contracts/persona-personality';
import { HttpStatusError } from './errors';
import {
  PERSONA_PERSONALITY_QUERY_KEY,
  PERSONA_PERSONALITY_VERSIONS_QUERY_KEY,
  PERSONA_PERSONALITY_WRITE_KEY,
  type PersonaPersonalityState,
} from './persona-personality-api';

const FIRST_PAGE: number | null = null;

export interface PersonaPersonalityVersionPage {
  versions: PersonaPersonalityVersion[];
  nextBefore: number | null;
}

interface PersonaPersonalityRollback {
  version: number;
  restoredFrom: number;
}

interface RollbackResult {
  state: PersonaPersonalityState;
  rollback: PersonaPersonalityRollback;
}

async function fetchVersionPage(personaId: string, before: number | null): Promise<PersonaPersonalityVersionPage> {
  const params = new URLSearchParams({ personaId });
  if (before !== null) params.set('before', String(before));
  const response = await fetch(`/api/persona/personality/versions?${params.toString()}`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Persona personality history request failed with status ${response.status}`, response.status);
  }
  const parsed = ListPersonaPersonalityVersionsResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona personality history request returned an unexpected payload.');
  return { versions: parsed.data.versions, nextBefore: parsed.data.nextBefore };
}

async function postRollback(personaId: string, version: number): Promise<RollbackResult> {
  const response = await fetch('/api/persona/personality/rollback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ personaId, version }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Persona personality rollback failed with status ${response.status}`, response.status);
  }
  const parsed = RollbackPersonaPersonalityResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona personality rollback returned an unexpected payload.');
  return {
    state: { markdown: parsed.data.personalityMarkdown, updatedAt: parsed.data.personalityUpdatedAt, version: parsed.data.version },
    rollback: { version: parsed.data.version, restoredFrom: parsed.data.restoredFrom },
  };
}

export function usePersonaPersonalityVersionsQuery(personaId: string | null) {
  return useInfiniteQuery({
    queryKey: [PERSONA_PERSONALITY_VERSIONS_QUERY_KEY, personaId],
    queryFn: ({ pageParam }) => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchVersionPage(personaId, pageParam);
    },
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page: PersonaPersonalityVersionPage) => page.nextBefore,
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

export function useRollbackPersonaPersonalityMutation(personaId: string | null) {
  const queryClient = useQueryClient();
  return useMutation<RollbackResult, Error, PersonaPersonalityVersion, { snapshot: PersonaPersonalityState | undefined }>({
    mutationKey: [PERSONA_PERSONALITY_WRITE_KEY, personaId, 'rollback'],
    mutationFn: (target) => {
      if (personaId === null) throw new Error('personaId is required.');
      return postRollback(personaId, target.version);
    },
    onMutate: async (target) => {
      await queryClient.cancelQueries({ queryKey: [PERSONA_PERSONALITY_QUERY_KEY, personaId] });
      const snapshot = queryClient.getQueryData<PersonaPersonalityState>([PERSONA_PERSONALITY_QUERY_KEY, personaId]);
      if (snapshot !== undefined) {
        queryClient.setQueryData<PersonaPersonalityState>([PERSONA_PERSONALITY_QUERY_KEY, personaId], { ...snapshot, markdown: target.markdown });
      }
      return { snapshot };
    },
    onError: (_error, _target, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData([PERSONA_PERSONALITY_QUERY_KEY, personaId], context.snapshot);
      }
      void queryClient.invalidateQueries({ queryKey: [PERSONA_PERSONALITY_QUERY_KEY, personaId] });
    },
    onSuccess: (result) => {
      queryClient.setQueryData<PersonaPersonalityState>([PERSONA_PERSONALITY_QUERY_KEY, personaId], result.state);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [PERSONA_PERSONALITY_VERSIONS_QUERY_KEY, personaId] }),
  });
}
