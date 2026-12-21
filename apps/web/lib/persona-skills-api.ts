'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CreatePersonaSkillBodySchema,
  GetPersonaSkillResponseSchema,
  ListPersonaSkillsResponseSchema,
  PersonaSkillResponseSchema,
  UpdatePersonaSkillBodySchema,
  type PersonaSkill,
  type PersonaSkillSummary,
} from './contracts/persona-skills';

const PERSONA_SKILLS_KEY = 'persona-skills';

export class PersonaSkillApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    readonly detail: string | null,
  ) {
    super(message);
    this.name = 'PersonaSkillApiError';
  }
}

function stringField(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new PersonaSkillApiError(
      `Persona skill request failed with status ${response.status}`,
      response.status,
      stringField(body, 'code'),
      stringField(body, 'error'),
    );
  }
  return body;
}

async function fetchPersonaSkills(personaId: string): Promise<PersonaSkillSummary[]> {
  const params = new URLSearchParams({ personaId });
  const body = await requestJson(`/api/persona/skills?${params.toString()}`);
  const parsed = ListPersonaSkillsResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona skills request returned an unexpected payload.');
  return parsed.data.skills;
}

async function fetchPersonaSkill(personaId: string, slug: string): Promise<PersonaSkill> {
  const params = new URLSearchParams({ personaId });
  const body = await requestJson(`/api/persona/skills/${encodeURIComponent(slug)}?${params.toString()}`);
  const parsed = GetPersonaSkillResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Persona skill request returned an unexpected payload.');
  return parsed.data.skill;
}

export function usePersonaSkillsQuery(personaId: string | null) {
  return useQuery<PersonaSkillSummary[]>({
    queryKey: [PERSONA_SKILLS_KEY, personaId],
    queryFn: () => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchPersonaSkills(personaId);
    },
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

export function usePersonaSkillQuery(personaId: string | null, slug: string | null) {
  return useQuery<PersonaSkill>({
    queryKey: [PERSONA_SKILLS_KEY, personaId, 'detail', slug],
    queryFn: () => {
      if (personaId === null || slug === null) throw new Error('personaId and slug are required.');
      return fetchPersonaSkill(personaId, slug);
    },
    enabled: personaId !== null && slug !== null,
    staleTime: 30_000,
    retry: false,
  });
}

export function useCreatePersonaSkillMutation(personaId: string) {
  const queryClient = useQueryClient();
  return useMutation<PersonaSkill, Error, { slug: string; markdown: string }>({
    mutationFn: async (input) => {
      const body = CreatePersonaSkillBodySchema.parse({ personaId, slug: input.slug, markdown: input.markdown });
      const response = await requestJson('/api/persona/skills', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const parsed = PersonaSkillResponseSchema.safeParse(response);
      if (!parsed.success) throw new Error('Persona skill request returned an unexpected payload.');
      return parsed.data.skill;
    },
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: [PERSONA_SKILLS_KEY, personaId] }),
  });
}

export function useUpdatePersonaSkillMutation(personaId: string) {
  const queryClient = useQueryClient();
  return useMutation<PersonaSkill, Error, { slug: string; markdown: string }>({
    mutationFn: async (input) => {
      const body = UpdatePersonaSkillBodySchema.parse({ personaId, markdown: input.markdown });
      const response = await requestJson(`/api/persona/skills/${encodeURIComponent(input.slug)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const parsed = PersonaSkillResponseSchema.safeParse(response);
      if (!parsed.success) throw new Error('Persona skill request returned an unexpected payload.');
      return parsed.data.skill;
    },
    onSuccess: async (_skill, input) => {
      await queryClient.invalidateQueries({ queryKey: [PERSONA_SKILLS_KEY, personaId] });
      await queryClient.invalidateQueries({ queryKey: [PERSONA_SKILLS_KEY, personaId, 'detail', input.slug] });
    },
  });
}
