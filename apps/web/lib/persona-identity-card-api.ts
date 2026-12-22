import { useQuery } from '@tanstack/react-query';
import { GetIdentityCardResponseSchema, type IdentityCard } from './contracts/persona-identity-card';
import { HttpStatusError } from './errors';

export const PERSONA_IDENTITY_CARD_QUERY_KEY = 'persona-identity-card';

export async function fetchPersonaIdentityCard(personaId: string): Promise<IdentityCard | null> {
  const response = await fetch(`/api/persona/identity-card?personaId=${encodeURIComponent(personaId)}`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new HttpStatusError(`Identity card request failed with status ${response.status}`, response.status);
  }
  const parsed = GetIdentityCardResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error('Identity card request returned an unexpected payload.');
  }
  return parsed.data.identityCard;
}

export function usePersonaIdentityCardQuery(personaId: string | null) {
  return useQuery<IdentityCard | null>({
    queryKey: [PERSONA_IDENTITY_CARD_QUERY_KEY, personaId],
    queryFn: () => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchPersonaIdentityCard(personaId);
    },
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ListPersonaIdentityCardVersionsResponseSchema,
  RollbackPersonaIdentityCardResponseSchema,
  type PersonaIdentityCardVersion,
} from './contracts/persona-identity-card';

const PERSONA_IDENTITY_CARD_VERSIONS_QUERY_KEY = 'persona-identity-card-versions';

async function fetchIdentityCardVersions(personaId: string): Promise<PersonaIdentityCardVersion[]> {
  const response = await fetch(`/api/persona/identity-card/versions?personaId=${encodeURIComponent(personaId)}`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new HttpStatusError(`Identity card history request failed with status ${response.status}`, response.status);
  const parsed = ListPersonaIdentityCardVersionsResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('Identity card history request returned an unexpected payload.');
  return parsed.data.versions;
}

export function usePersonaIdentityCardVersionsQuery(personaId: string | null) {
  return useQuery<PersonaIdentityCardVersion[]>({
    queryKey: [PERSONA_IDENTITY_CARD_VERSIONS_QUERY_KEY, personaId],
    queryFn: () => {
      if (personaId === null) throw new Error('personaId is required.');
      return fetchIdentityCardVersions(personaId);
    },
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

export function useRollbackPersonaIdentityCardMutation(personaId: string | null) {
  const queryClient = useQueryClient();
  return useMutation<{ identityCard: IdentityCard | null; version: number | null; restoredFrom: number }, Error, number>({
    mutationFn: async (version) => {
      if (personaId === null) throw new Error('personaId is required.');
      const response = await fetch('/api/persona/identity-card/rollback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ personaId, version }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new HttpStatusError(`Identity card rollback failed with status ${response.status}`, response.status);
      const parsed = RollbackPersonaIdentityCardResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error('Identity card rollback returned an unexpected payload.');
      return { identityCard: parsed.data.identityCard, version: parsed.data.version, restoredFrom: parsed.data.restoredFrom };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [PERSONA_IDENTITY_CARD_QUERY_KEY, personaId] });
      void queryClient.invalidateQueries({ queryKey: [PERSONA_IDENTITY_CARD_VERSIONS_QUERY_KEY, personaId] });
    },
  });
}
