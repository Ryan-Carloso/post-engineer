import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  ListPersonaPersonalityProposalsResponseSchema,
  PersonaPersonalityProposalResponseSchema,
  type PersonaPersonalityProposal,
} from './contracts/persona-personality';
import { HttpStatusError } from './errors';
import { PERSONA_PERSONALITY_QUERY_KEY, PERSONA_PERSONALITY_VERSIONS_QUERY_KEY, PERSONA_PERSONALITY_WRITE_KEY } from './persona-personality-api';

const PERSONA_PERSONALITY_PROPOSALS_QUERY_KEY = 'persona-personality-proposals';

export interface OwnerDecision {
  id: string;
  approve: boolean;
}

const ErrorBodySchema = z.object({ error: z.string().min(1) });

async function readJson<T>(response: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const serverError = ErrorBodySchema.safeParse(body);
    const detail = serverError.success ? `: ${serverError.data.error}` : '';
    throw new HttpStatusError(`${what} failed with status ${response.status}${detail}`, response.status);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error(`${what} returned an unexpected payload.`);
  return parsed.data;
}

async function fetchProposals(personaId: string): Promise<PersonaPersonalityProposal[]> {
  const response = await fetch(`/api/persona/personality/proposals?personaId=${encodeURIComponent(personaId)}`);
  return (await readJson(response, ListPersonaPersonalityProposalsResponseSchema, 'Personality proposals request')).proposals;
}

async function postProposalDecision(decision: OwnerDecision): Promise<PersonaPersonalityProposal> {
  const action = decision.approve ? 'approve' : 'reject';
  const response = await fetch(`/api/persona/personality/proposals/${encodeURIComponent(decision.id)}/${action}`, { method: 'POST' });
  return (await readJson(response, PersonaPersonalityProposalResponseSchema, `Personality proposal ${action}`)).proposal;
}

export function usePersonaPersonalityProposalsQuery(personaId: string) {
  return useQuery({
    queryKey: [PERSONA_PERSONALITY_PROPOSALS_QUERY_KEY, personaId],
    queryFn: () => fetchProposals(personaId),
    staleTime: 30_000,
  });
}

export function useDecideProposalMutation(personaId: string) {
  const queryClient = useQueryClient();
  const key = [PERSONA_PERSONALITY_PROPOSALS_QUERY_KEY, personaId];
  return useMutation<PersonaPersonalityProposal, Error, OwnerDecision, { snapshot: PersonaPersonalityProposal[] | undefined }>({
    mutationKey: [PERSONA_PERSONALITY_WRITE_KEY, personaId, 'proposal'],
    mutationFn: postProposalDecision,
    onMutate: async (decision) => {
      await queryClient.cancelQueries({ queryKey: key });
      const snapshot = queryClient.getQueryData<PersonaPersonalityProposal[]>(key);
      if (snapshot !== undefined) queryClient.setQueryData<PersonaPersonalityProposal[]>(key, snapshot.filter((item) => item.id !== decision.id));
      return { snapshot };
    },
    onError: (_error, _decision, context) => {
      if (context?.snapshot !== undefined) queryClient.setQueryData(key, context.snapshot);
    },
    onSuccess: (_result, decision) => {
      if (!decision.approve) return;
      void queryClient.invalidateQueries({ queryKey: [PERSONA_PERSONALITY_QUERY_KEY, personaId] });
      void queryClient.invalidateQueries({ queryKey: [PERSONA_PERSONALITY_VERSIONS_QUERY_KEY, personaId] });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
