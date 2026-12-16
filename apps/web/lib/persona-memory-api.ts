import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  ListPersonaMemoriesResponseSchema,
  PERSONA_MEMORY_MAX_PER_PERSONA,
  PersonaMemorySchema,
  type PersonaMemory,
  type PersonaMemoryKind,
} from './contracts/persona-memory';
import { HttpStatusError } from './errors';

const PERSONA_MEMORY_QUERY_KEY = 'persona-memory';
const MemoryResponseSchema = z.object({ success: z.literal(true), memory: PersonaMemorySchema });

export interface PersonaMemoryList {
  memories: PersonaMemory[];
  total: number;
}

export class PersonaMemoryError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null, readonly detail: string | null) {
    super(message);
    this.name = 'PersonaMemoryError';
  }
}

function stringField(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

async function send(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new PersonaMemoryError(
      `Persona memory request failed with status ${response.status}`,
      response.status,
      stringField(body, 'code'),
      stringField(body, 'error'),
    );
  }
  return body;
}

async function fetchPersonaMemories(personaId: string): Promise<PersonaMemoryList> {
  const params = new URLSearchParams({ personaId, limit: String(PERSONA_MEMORY_MAX_PER_PERSONA) });
  const response = await fetch(`/api/persona/memory?${params.toString()}`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Persona memory request failed with status ${response.status}`, response.status);
  }
  const parsed = ListPersonaMemoriesResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona memory request returned an unexpected payload.');
  return { memories: parsed.data.memories, total: parsed.data.total };
}

function parseMemory(body: unknown): PersonaMemory {
  const parsed = MemoryResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona memory request returned an unexpected payload.');
  return parsed.data.memory;
}

export function usePersonaMemoriesQuery(personaId: string | null) {
  return useQuery<PersonaMemoryList>({
    queryKey: [PERSONA_MEMORY_QUERY_KEY, personaId],
    queryFn: () => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchPersonaMemories(personaId);
    },
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

export interface NewPersonaMemory {
  kind: PersonaMemoryKind;
  content: string;
  pinned: boolean;
}

export type PersonaMemoryChange =
  | { type: 'pin'; id: string; pinned: boolean }
  | { type: 'delete'; id: string };

export function useAddPersonaMemoryMutation(personaId: string) {
  const queryClient = useQueryClient();
  const queryKey = [PERSONA_MEMORY_QUERY_KEY, personaId] as const;
  return useMutation<PersonaMemory, Error, NewPersonaMemory, { snapshot: PersonaMemoryList | undefined }>({
    mutationFn: async (memory) =>
      parseMemory(
        await send('/api/persona/memory', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ personaId, ...memory }),
        }),
      ),
    onMutate: async (memory) => {
      await queryClient.cancelQueries({ queryKey });
      const snapshot = queryClient.getQueryData<PersonaMemoryList>(queryKey);
      if (snapshot !== undefined) {
        const now = new Date().toISOString();
        const temp: PersonaMemory = {
          id: `temp-${crypto.randomUUID()}`,
          personaId,
          kind: memory.kind,
          content: memory.content,
          source: 'manual',
          pinned: memory.pinned,
          createdAt: now,
          updatedAt: now,
        };
        queryClient.setQueryData<PersonaMemoryList>(queryKey, {
          memories: [temp, ...snapshot.memories],
          total: snapshot.total + 1,
        });
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(queryKey, context.snapshot);
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
}

export function useChangePersonaMemoryMutation(personaId: string) {
  const queryClient = useQueryClient();
  const queryKey = [PERSONA_MEMORY_QUERY_KEY, personaId] as const;
  return useMutation<unknown, Error, PersonaMemoryChange, { snapshot: PersonaMemoryList | undefined }>({
    mutationFn: (change) => {
      const url = `/api/persona/memory/${encodeURIComponent(change.id)}`;
      if (change.type === 'delete') return send(url, { method: 'DELETE' });
      return send(url, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pinned: change.pinned }),
      });
    },
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey });
      const snapshot = queryClient.getQueryData<PersonaMemoryList>(queryKey);
      if (snapshot !== undefined) {
        if (change.type === 'delete') {
          queryClient.setQueryData<PersonaMemoryList>(queryKey, {
            memories: snapshot.memories.filter((memory) => memory.id !== change.id),
            total: Math.max(0, snapshot.total - 1),
          });
        } else {
          queryClient.setQueryData<PersonaMemoryList>(queryKey, {
            ...snapshot,
            memories: snapshot.memories.map((memory) =>
              memory.id === change.id ? { ...memory, pinned: change.pinned } : memory,
            ),
          });
        }
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(queryKey, context.snapshot);
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
}
