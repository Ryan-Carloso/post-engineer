import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ListPersonaBibleVersionsResponseSchema,
  RollbackPersonaBibleResponseSchema,
  type PersonaBibleVersion,
} from './contracts/persona-bible';
import { HttpStatusError } from './errors';
import {
  PERSONA_BIBLE_QUERY_KEY,
  PERSONA_BIBLE_VERSIONS_QUERY_KEY,
  PERSONA_BIBLE_WRITE_KEY,
  type PersonaBibleState,
} from './persona-bible-api';

const FIRST_PAGE: number | null = null;

export interface PersonaBibleVersionPage {
  versions: PersonaBibleVersion[];
  nextBefore: number | null;
}

interface PersonaBibleRollback {
  version: number;
  restoredFrom: number;
}

interface RollbackResult {
  state: PersonaBibleState;
  rollback: PersonaBibleRollback;
}

async function fetchVersionPage(personaId: string, before: number | null): Promise<PersonaBibleVersionPage> {
  const params = new URLSearchParams({ personaId });
  if (before !== null) params.set('before', String(before));
  const response = await fetch(`/api/persona/bible/versions?${params.toString()}`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Persona bible history request failed with status ${response.status}`, response.status);
  }
  const parsed = ListPersonaBibleVersionsResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona bible history request returned an unexpected payload.');
  return { versions: parsed.data.versions, nextBefore: parsed.data.nextBefore };
}

async function postRollback(personaId: string, version: number): Promise<RollbackResult> {
  const response = await fetch('/api/persona/bible/rollback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ personaId, version }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Persona bible rollback failed with status ${response.status}`, response.status);
  }
  const parsed = RollbackPersonaBibleResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona bible rollback returned an unexpected payload.');
  return {
    state: { bible: parsed.data.bible, bibleUpdatedAt: parsed.data.bibleUpdatedAt },
    rollback: { version: parsed.data.version, restoredFrom: parsed.data.restoredFrom },
  };
}

export function usePersonaBibleVersionsQuery(personaId: string | null) {
  return useInfiniteQuery({
    queryKey: [PERSONA_BIBLE_VERSIONS_QUERY_KEY, personaId],
    queryFn: ({ pageParam }) => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchVersionPage(personaId, pageParam);
    },
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (page: PersonaBibleVersionPage) => page.nextBefore,
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

export function useRollbackPersonaBibleMutation(personaId: string | null) {
  const queryClient = useQueryClient();
  return useMutation<RollbackResult, Error, PersonaBibleVersion, { snapshot: PersonaBibleState | undefined }>({
    mutationKey: [PERSONA_BIBLE_WRITE_KEY, personaId, 'rollback'],
    mutationFn: (target) => {
      if (personaId === null) throw new Error('personaId is required.');
      return postRollback(personaId, target.version);
    },
    onMutate: async (target) => {
      await queryClient.cancelQueries({ queryKey: [PERSONA_BIBLE_QUERY_KEY, personaId] });
      const snapshot = queryClient.getQueryData<PersonaBibleState>([PERSONA_BIBLE_QUERY_KEY, personaId]);
      if (snapshot !== undefined) {
        queryClient.setQueryData<PersonaBibleState>([PERSONA_BIBLE_QUERY_KEY, personaId], {
          bible: target.bible,
          bibleUpdatedAt: snapshot.bibleUpdatedAt,
        });
      }
      return { snapshot };
    },
    onError: (_error, _target, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData([PERSONA_BIBLE_QUERY_KEY, personaId], context.snapshot);
      }
      void queryClient.invalidateQueries({ queryKey: [PERSONA_BIBLE_QUERY_KEY, personaId] });
    },
    onSuccess: (result) => {
      queryClient.setQueryData<PersonaBibleState>([PERSONA_BIBLE_QUERY_KEY, personaId], result.state);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [PERSONA_BIBLE_VERSIONS_QUERY_KEY, personaId] }),
  });
}
