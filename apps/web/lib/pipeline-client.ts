'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PipelineStatus } from '@/lib/pipeline-contract';

export interface PipelinePostView {
  id: string;
  title: string | null;
  pipelineStatus: PipelineStatus;
  pipelineError: string | null;
  script: string | null;
  rejectedReason: string | null;
  slotAt: string;
  status: string;
  personaId: string | null;
  personaName: string | null;
  providers: string[];
  createdByKeyId: string | null;
  createdByKeyName: string | null;
  mediaKind: string | null;
  mediaRef: string | null;
}

interface PipelineList {
  posts: PipelinePostView[];
  truncated: boolean;
}

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : null;
}

export async function fetchPipelinePosts(): Promise<PipelineList> {
  const response = await fetch('/api/pipeline/posts');
  const data = await readJson(response);
  if (!response.ok || data?.success !== true || !Array.isArray(data.posts)) {
    throw new Error('pipeline list failed');
  }
  return { posts: data.posts as PipelinePostView[], truncated: data.truncated === true };
}

export function usePipelinePostsQuery() {
  return useQuery({
    queryKey: ['pipeline-posts'],
    queryFn: fetchPipelinePosts,
  });
}

export function usePipelineMoveMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; status: PipelineStatus; reason?: string }) => {
      const response = await fetch(`/api/pipeline/posts/${encodeURIComponent(input.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: input.status, reason: input.reason }),
      });
      const data = await readJson(response);
      if (!response.ok || data?.success !== true) throw new Error('pipeline move failed');
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['pipeline-posts'] });
      void queryClient.invalidateQueries({ queryKey: ['schedule-range'] });
    },
  });
}
