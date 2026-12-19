'use client';

import { useQuery } from '@tanstack/react-query';

import { listVideoScripts, type VideoScript } from '@/lib/contracts/video-scripts';
import { HttpStatusError } from '@/lib/errors';
import { parseJsonBody } from './api-response';

const READY_SCRIPTS_QUERY_KEY = ['video-scripts', 'ready'] as const;

export interface ReadyScripts {
  scripts: VideoScript[];
  truncated: boolean;
}

export async function fetchReadyScripts(personaId?: string): Promise<ReadyScripts> {
  const params = new URLSearchParams({ status: 'ready', ...(personaId === undefined ? {} : { personaId }) });
  const response = await fetch(`/api/scripts?${params.toString()}`);
  if (!response.ok) throw new HttpStatusError('Failed to load scripts', response.status);
  const parsed = listVideoScripts.response.safeParse(await parseJsonBody<unknown>(response));
  if (!parsed.success) throw new HttpStatusError('Malformed scripts response', response.status);
  return { scripts: parsed.data.scripts, truncated: parsed.data.truncated };
}

export function useReadyScriptsQuery(personaId?: string) {
  return useQuery<ReadyScripts>({
    queryKey: [...READY_SCRIPTS_QUERY_KEY, personaId ?? null],
    queryFn: () => fetchReadyScripts(personaId),
    staleTime: 15_000,
  });
}
