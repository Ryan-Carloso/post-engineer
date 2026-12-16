'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';

export const GATE_LIST_LIMIT = 100;

export interface GatePayloadView {
  text: string | null;
  links: string[];
  media: string[];
}

export interface GateDecisionInput {
  itemId: string;
  nodeId: string;
  decision: 'approve' | 'reject';
  comment?: string;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function mediaList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const urls: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { url } = entry as Record<string, unknown>;
    if (typeof url === 'string') urls.push(url);
  }
  return urls;
}

export function gatePayloadView(output: unknown): GatePayloadView {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return { text: null, links: [], media: [] };
  }
  const { text, links, media } = output as Record<string, unknown>;
  return {
    text: typeof text === 'string' && text.length > 0 ? text : null,
    links: stringList(links),
    media: mediaList(media),
  };
}

async function readGateItems(): Promise<PipelineGateItem[]> {
  const response = await fetch('/api/pipeline/items?gate=1');
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error('gate list failed');
  if (typeof body !== 'object' || body === null) throw new Error('gate list failed');
  const { success, items } = body as Record<string, unknown>;
  if (success !== true || !Array.isArray(items)) throw new Error('gate list failed');
  return items as PipelineGateItem[];
}

export function usePipelineGateQuery() {
  return useQuery({ queryKey: ['pipeline-gate'], queryFn: readGateItems });
}

function decisionBody(input: GateDecisionInput): Record<string, unknown> {
  const body: Record<string, unknown> = { itemId: input.itemId, nodeId: input.nodeId, decision: input.decision };
  if (input.comment !== undefined && input.comment.trim().length > 0) body.comment = input.comment.trim();
  return body;
}

export function usePipelineGateDecision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: GateDecisionInput) => {
      const response = await fetch('/api/pipeline/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(decisionBody(input)),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error('gate decision failed');
      if (typeof body === 'object' && body !== null && 'success' in body && body.success === false) {
        throw new Error('gate decision failed');
      }
      return body;
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ['pipeline-gate'] });
      const snapshot = queryClient.getQueryData<PipelineGateItem[]>(['pipeline-gate']);
      if (snapshot !== undefined) {
        queryClient.setQueryData<PipelineGateItem[]>(
          ['pipeline-gate'],
          snapshot.filter((item) => item.id !== input.itemId),
        );
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(['pipeline-gate'], context.snapshot);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['pipeline-gate'] });
    },
  });
}
