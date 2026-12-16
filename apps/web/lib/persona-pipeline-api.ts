import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GetPersonaPipelineResponseSchema,
  SavePersonaPipelineResponseSchema,
  type PersonaPipelineGraph,
  type PipelineTemplateSummary,
} from '@/lib/contracts/persona-pipeline';

const QUERY_KEY = 'persona-pipeline';

export interface PipelineSaveTarget {
  pipeline: string;
  name: string;
  isDefault: boolean;
}

export interface PipelineSaveInput extends PipelineSaveTarget {
  nodes: PersonaPipelineGraph['nodes'];
  edges: PersonaPipelineGraph['edges'];
}

interface PipelineGraphState {
  version: number | null;
  pipelineSlug: string;
  name: string;
  isDefault: boolean;
  template: PipelineTemplateSummary | null;
  graph: PersonaPipelineGraph;
  counts: Record<string, { ready: number; claimed: number }>;
}

export type PipelineLoadResult = { ok: true; value: PipelineGraphState } | { ok: false };

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

async function fetchPersonaPipeline(personaId: string): Promise<PipelineLoadResult> {
  const response = await fetch(`/api/persona/pipeline?personaId=${encodeURIComponent(personaId)}`);
  const body = await readJson(response);
  if (!response.ok) return { ok: false };
  const parsed = GetPersonaPipelineResponseSchema.safeParse(body);
  if (!parsed.success) return { ok: false };
  return {
    ok: true,
    value: {
      version: parsed.data.version,
      pipelineSlug: parsed.data.pipeline,
      name: parsed.data.name,
      isDefault: parsed.data.isDefault,
      template: parsed.data.template ?? null,
      graph: { nodes: parsed.data.nodes, edges: parsed.data.edges },
      counts: parsed.data.counts,
    },
  };
}

async function savePersonaPipeline(personaId: string, input: PipelineSaveInput): Promise<PipelineLoadResult> {
  const response = await fetch('/api/persona/pipeline', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      personaId,
      pipeline: input.pipeline,
      name: input.name,
      isDefault: input.isDefault,
      nodes: input.nodes,
      edges: input.edges,
    }),
  });
  const body = await readJson(response);
  if (!response.ok) return { ok: false };
  const parsed = SavePersonaPipelineResponseSchema.safeParse(body);
  if (!parsed.success) return { ok: false };
  return {
    ok: true,
    value: {
      version: parsed.data.version,
      pipelineSlug: parsed.data.pipeline,
      name: parsed.data.name,
      isDefault: parsed.data.isDefault,
      template: parsed.data.template ?? null,
      graph: { nodes: parsed.data.nodes, edges: parsed.data.edges },
      counts: {},
    },
  };
}

export function usePersonaPipelineQuery(personaId: string | null) {
  return useQuery({
    queryKey: [QUERY_KEY, personaId],
    queryFn: () => {
      if (personaId === null) return Promise.resolve({ ok: false } as PipelineLoadResult);
      return fetchPersonaPipeline(personaId);
    },
    enabled: personaId !== null,
  });
}

export function useSavePersonaPipelineMutation(personaId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PipelineSaveInput) => {
      if (personaId === null) return Promise.resolve({ ok: false } as PipelineLoadResult);
      return savePersonaPipeline(personaId, input);
    },
    onMutate: async (graph) => {
      await queryClient.cancelQueries({ queryKey: [QUERY_KEY, personaId] });
      const snapshot = queryClient.getQueryData<PipelineLoadResult>([QUERY_KEY, personaId]);
      if (snapshot?.ok === true) {
        const optimistic: PipelineLoadResult = { ok: true, value: { ...snapshot.value, graph: { nodes: graph.nodes, edges: graph.edges } } };
        queryClient.setQueryData<PipelineLoadResult>([QUERY_KEY, personaId], optimistic);
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData([QUERY_KEY, personaId], context.snapshot);
      }
    },
    onSuccess: (saved, _variables, context) => {
      if (!saved.ok) {
        if (context?.snapshot !== undefined) {
          queryClient.setQueryData([QUERY_KEY, personaId], context.snapshot);
        }
        return;
      }
      if (personaId === null) return;
      queryClient.setQueryData([QUERY_KEY, personaId], (current: PipelineLoadResult | undefined) => {
        if (current === undefined || !current.ok) return { ok: true, value: saved.value };
        return { ok: true, value: { ...saved.value, counts: current.value.counts } };
      });
    },
  });
}
