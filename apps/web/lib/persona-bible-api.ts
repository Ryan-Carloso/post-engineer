import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GetPersonaBibleResponseSchema,
  SetPersonaBibleResponseSchema,
  type PersonaBible,
} from './contracts/persona-bible';
import { HttpStatusError } from './errors';

const PERSONA_BIBLE_QUERY_KEY = 'persona-bible';

export interface PersonaBibleState {
  bible: PersonaBible | null;
  bibleUpdatedAt: string | null;
}

export class PersonaBibleSaveError extends Error {
  constructor(message: string, readonly status: number, readonly detail: string | null) {
    super(message);
    this.name = 'PersonaBibleSaveError';
  }
}

async function fetchPersonaBible(personaId: string): Promise<PersonaBibleState> {
  const response = await fetch(`/api/persona/bible?personaId=${encodeURIComponent(personaId)}`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Persona bible request failed with status ${response.status}`, response.status);
  }
  const parsed = GetPersonaBibleResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona bible request returned an unexpected payload.');
  return { bible: parsed.data.bible, bibleUpdatedAt: parsed.data.bibleUpdatedAt };
}

function errorDetail(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { error?: unknown }).error;
  return typeof error === 'string' ? error : null;
}

async function savePersonaBible(personaId: string, bible: PersonaBible | null): Promise<PersonaBibleState> {
  const response = await fetch('/api/persona/bible', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ personaId, bible }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new PersonaBibleSaveError(`Persona bible save failed with status ${response.status}`, response.status, errorDetail(body));
  }
  const parsed = SetPersonaBibleResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona bible save returned an unexpected payload.');
  return { bible: parsed.data.bible, bibleUpdatedAt: parsed.data.bibleUpdatedAt };
}

export function usePersonaBibleQuery(personaId: string | null) {
  return useQuery<PersonaBibleState>({
    queryKey: [PERSONA_BIBLE_QUERY_KEY, personaId],
    queryFn: () => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchPersonaBible(personaId);
    },
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

export function useSavePersonaBibleMutation(personaId: string | null) {
  const queryClient = useQueryClient();
  return useMutation<PersonaBibleState, Error, PersonaBible | null>({
    mutationFn: (bible) => {
      if (personaId === null) throw new Error('personaId is required.');
      return savePersonaBible(personaId, bible);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData([PERSONA_BIBLE_QUERY_KEY, personaId], saved);
    },
  });
}
