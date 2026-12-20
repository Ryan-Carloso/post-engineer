import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  ListPersonaBibleProposalsResponseSchema,
  PersonaBibleProposalResponseSchema,
  type PersonaBibleProposal,
} from './contracts/persona-bible';
import { HttpStatusError } from './errors';
import { PERSONA_BIBLE_QUERY_KEY, PERSONA_BIBLE_VERSIONS_QUERY_KEY, PERSONA_BIBLE_WRITE_KEY } from './persona-bible-api';

const PERSONA_BIBLE_PROPOSALS_QUERY_KEY = 'persona-bible-proposals';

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

async function fetchProposals(personaId: string): Promise<PersonaBibleProposal[]> {
  const response = await fetch(`/api/persona/bible/proposals?personaId=${encodeURIComponent(personaId)}`);
  return (await readJson(response, ListPersonaBibleProposalsResponseSchema, 'Bible proposals request')).proposals;
}

async function postProposalDecision(decision: OwnerDecision): Promise<PersonaBibleProposal> {
  const action = decision.approve ? 'approve' : 'reject';
  const response = await fetch(`/api/persona/bible/proposals/${encodeURIComponent(decision.id)}/${action}`, { method: 'POST' });
  return (await readJson(response, PersonaBibleProposalResponseSchema, `Bible proposal ${action}`)).proposal;
}

export function usePersonaBibleProposalsQuery(personaId: string) {
  return useQuery({
    queryKey: [PERSONA_BIBLE_PROPOSALS_QUERY_KEY, personaId],
    queryFn: () => fetchProposals(personaId),
    staleTime: 30_000,
  });
}

function useOptimisticDecision<T extends { id: string }, R>(personaId: string, listKey: string, post: (decision: OwnerDecision) => Promise<R>, onApplied: () => void) {
  const queryClient = useQueryClient();
  const key = [listKey, personaId];
  return useMutation<R, Error, OwnerDecision, { snapshot: T[] | undefined }>({
    mutationKey: [PERSONA_BIBLE_WRITE_KEY, personaId, 'proposal'],
    mutationFn: post,
    onMutate: async (decision) => {
      await queryClient.cancelQueries({ queryKey: key });
      const snapshot = queryClient.getQueryData<T[]>(key);
      if (snapshot !== undefined) queryClient.setQueryData<T[]>(key, snapshot.filter((item) => item.id !== decision.id));
      return { snapshot };
    },
    onError: (_error, _decision, context) => {
      if (context?.snapshot !== undefined) queryClient.setQueryData(key, context.snapshot);
    },
    onSuccess: (_result, decision) => {
      if (decision.approve) onApplied();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

export function useDecideProposalMutation(personaId: string) {
  const queryClient = useQueryClient();
  return useOptimisticDecision<PersonaBibleProposal, PersonaBibleProposal>(personaId, PERSONA_BIBLE_PROPOSALS_QUERY_KEY, postProposalDecision, () => {
    void queryClient.invalidateQueries({ queryKey: [PERSONA_BIBLE_QUERY_KEY, personaId] });
    void queryClient.invalidateQueries({ queryKey: [PERSONA_BIBLE_VERSIONS_QUERY_KEY, personaId] });
  });
}

