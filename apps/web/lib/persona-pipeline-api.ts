import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GetPersonaPipelineResponseSchema,
  SavePersonaPipelineResponseSchema,
  type PersonaPipelineGraph,
} from '@/lib/contracts/persona-pipeline';

const QUERY_KEY = 'persona-pipeline';

interface PipelineGraphState {
  version: number | null;
  pipelineId: string | null;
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
      pipelineId: parsed.data.pipelineId ?? null,
      graph: { nodes: parsed.data.nodes, edges: parsed.data.edges },
      counts: parsed.data.counts,
    },
  };
}

async function savePersonaPipeline(personaId: string, graph: PersonaPipelineGraph): Promise<PipelineLoadResult> {
  const response = await fetch('/api/persona/pipeline', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ personaId, nodes: graph.nodes, edges: graph.edges }),
  });
  const body = await readJson(response);
  if (!response.ok) return { ok: false };
  const parsed = SavePersonaPipelineResponseSchema.safeParse(body);
  if (!parsed.success) return { ok: false };
  return { ok: true, value: { version: parsed.data.version, pipelineId: parsed.data.pipelineId ?? null, graph: { nodes: parsed.data.nodes, edges: parsed.data.edges }, counts: {} } };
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
    mutationFn: (graph: PersonaPipelineGraph) => {
      if (personaId === null) return Promise.resolve({ ok: false } as PipelineLoadResult);
      return savePersonaPipeline(personaId, graph);
    },
    onSuccess: (saved) => {
      if (!saved.ok || personaId === null) return;
      queryClient.setQueryData([QUERY_KEY, personaId], (current: PipelineLoadResult | undefined) => {
        if (current === undefined || !current.ok) return { ok: true, value: saved.value };
        return { ok: true, value: { ...saved.value, counts: current.value.counts } };
      });
    },
  });
}
