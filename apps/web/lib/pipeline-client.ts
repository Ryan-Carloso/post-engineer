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
  lastMovedByKeyName: string | null;
  mediaKind: string | null;
  mediaRef: string | null;
  mediaUrl: string | null;
}

export interface PipelineMoveInput {
  id: string;
  status: PipelineStatus;
  reason?: string;
  script?: string;
  error?: string;
  uploadId?: string;
  publishAt?: string;
  publishNow?: boolean;
}

export function pipelineMoveBody(input: PipelineMoveInput): Record<string, unknown> {
  const body: Record<string, unknown> = { status: input.status };
  if (input.reason !== undefined) body.reason = input.reason;
  if (input.script !== undefined) body.script = input.script;
  if (input.error !== undefined) body.error = input.error;
  if (input.uploadId !== undefined) body.uploadId = input.uploadId;
  if (input.publishAt !== undefined) body.publishAt = input.publishAt;
  if (input.publishNow !== undefined) body.publishNow = input.publishNow;
  return body;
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
    mutationFn: async (input: PipelineMoveInput) => {
      const response = await fetch(`/api/pipeline/posts/${encodeURIComponent(input.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pipelineMoveBody(input)),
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
