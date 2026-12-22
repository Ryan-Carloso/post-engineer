import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  GetPersonaPersonalityResponseSchema,
  SavedPersonaPersonalityResponseSchema,
} from './contracts/persona-personality';
import { HttpStatusError } from './errors';

export const PERSONA_PERSONALITY_QUERY_KEY = 'persona-personality';
export const PERSONA_PERSONALITY_VERSIONS_QUERY_KEY = 'persona-personality-versions';
export const PERSONA_PERSONALITY_WRITE_KEY = 'persona-personality-write';

export interface PersonaPersonalityState {
  markdown: string;
  updatedAt: string | null;
  version: number | null;
}

export class PersonaPersonalitySaveError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail: string | null,
    readonly code: string | null,
    readonly currentVersion: number | null = null,
  ) {
    super(message);
    this.name = 'PersonaPersonalitySaveError';
  }
}

const ErrorBodySchema = z.object({
  error: z.string().min(1),
  code: z.string().min(1).nullable(),
  currentVersion: z.number().int().positive().nullable().optional(),
});

function errorBody(value: unknown): z.infer<typeof ErrorBodySchema> | null {
  const parsed = ErrorBodySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function fetchPersonaPersonality(personaId: string): Promise<PersonaPersonalityState> {
  const response = await fetch(`/api/persona/personality?personaId=${encodeURIComponent(personaId)}`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Persona personality request failed with status ${response.status}`, response.status);
  }
  const parsed = GetPersonaPersonalityResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona personality request returned an unexpected payload.');
  return { markdown: parsed.data.personalityMarkdown, updatedAt: parsed.data.personalityUpdatedAt, version: parsed.data.version };
}

export interface SavePersonaPersonalityVariables {
  markdown: string;
  expectedVersion: number | null;
  writeId: string;
}

async function savePersonaPersonality(
  personaId: string,
  variables: SavePersonaPersonalityVariables,
): Promise<PersonaPersonalityState> {
  const response = await fetch('/api/persona/personality', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ personaId, ...variables }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = errorBody(body);
    throw new PersonaPersonalitySaveError(
      `Persona personality save failed with status ${response.status}`,
      response.status,
      failure?.error ?? null,
      failure?.code ?? null,
      failure?.currentVersion ?? null,
    );
  }
  const parsed = SavedPersonaPersonalityResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona personality save returned an unexpected payload.');
  return { markdown: parsed.data.personalityMarkdown, updatedAt: parsed.data.personalityUpdatedAt, version: parsed.data.version };
}

export function usePersonaPersonalityQuery(personaId: string | null) {
  return useQuery<PersonaPersonalityState>({
    queryKey: [PERSONA_PERSONALITY_QUERY_KEY, personaId],
    queryFn: () => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchPersonaPersonality(personaId);
    },
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

export function usePersonaPersonalityWriting(personaId: string | null): boolean {
  return useIsMutating({ mutationKey: [PERSONA_PERSONALITY_WRITE_KEY, personaId] }) > 0;
}

export function useSavePersonaPersonalityMutation(personaId: string | null) {
  const queryClient = useQueryClient();
  return useMutation<PersonaPersonalityState, Error, SavePersonaPersonalityVariables, { snapshot: PersonaPersonalityState | undefined }>({
    mutationKey: [PERSONA_PERSONALITY_WRITE_KEY, personaId, 'save'],
    mutationFn: (variables) => {
      if (personaId === null) throw new Error('personaId is required.');
      return savePersonaPersonality(personaId, variables);
    },
    onMutate: async ({ markdown }) => {
      await queryClient.cancelQueries({ queryKey: [PERSONA_PERSONALITY_QUERY_KEY, personaId] });
      const snapshot = queryClient.getQueryData<PersonaPersonalityState>([PERSONA_PERSONALITY_QUERY_KEY, personaId]);
      if (snapshot !== undefined) {
        queryClient.setQueryData<PersonaPersonalityState>([PERSONA_PERSONALITY_QUERY_KEY, personaId], { ...snapshot, markdown });
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData([PERSONA_PERSONALITY_QUERY_KEY, personaId], context.snapshot);
      }
    },
    onSuccess: (saved) => {
      queryClient.setQueryData([PERSONA_PERSONALITY_QUERY_KEY, personaId], saved);
      void queryClient.invalidateQueries({ queryKey: [PERSONA_PERSONALITY_VERSIONS_QUERY_KEY, personaId] });
    },
  });
}
