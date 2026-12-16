'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';

import { listVideoScripts, reviewVideoScript, type VideoScript } from '@/lib/contracts/video-scripts';
import { HttpStatusError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { parseJsonBody } from './api-response';

const DRAFT_SCRIPTS_QUERY_KEY = ['video-scripts', 'draft'] as const;

export interface DraftScripts {
  scripts: VideoScript[];
  truncated: boolean;
}

export type ScriptDecision = 'approve' | 'reject';

export type ReviewScriptResult =
  | { success: true; script: VideoScript }
  | { success: false; status: number; code: string | null };

export async function fetchDraftScripts(personaId?: string): Promise<DraftScripts> {
  const params = new URLSearchParams({ status: 'draft', ...(personaId === undefined ? {} : { personaId }) });
  const response = await fetch(`/api/scripts?${params.toString()}`);
  if (!response.ok) throw new HttpStatusError('Failed to load scripts', response.status);
  const parsed = listVideoScripts.response.safeParse(await parseJsonBody<unknown>(response));
  if (!parsed.success) throw new HttpStatusError('Malformed scripts response', response.status);
  return { scripts: parsed.data.scripts, truncated: parsed.data.truncated };
}

function codeOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('code' in body)) return null;
  return typeof body.code === 'string' ? body.code : null;
}

export async function reviewScript(id: string, decision: ScriptDecision, note: string | null): Promise<ReviewScriptResult> {
  let response: Response;
  try {
    response = await fetch(`/api/scripts/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(note === null ? { decision } : { decision, note }),
    });
  } catch (error) {
    logger.error('[api/scripts] review request failed', error);
    return { success: false, status: 0, code: null };
  }
  const body = await parseJsonBody<unknown>(response);
  if (!response.ok) {
    logger.error('[api/scripts] review failed', new Error(`status ${response.status}`));
    return { success: false, status: response.status, code: codeOf(body) };
  }
  const parsed = reviewVideoScript.response.safeParse(body);
  if (!parsed.success) {
    logger.error('[api/scripts] review returned an unreadable body', parsed.error);
    return { success: false, status: response.status, code: null };
  }
  return { success: true, script: parsed.data.script };
}

export function useDraftScriptsQuery(personaId?: string) {
  return useQuery<DraftScripts>({
    queryKey: [...DRAFT_SCRIPTS_QUERY_KEY, personaId ?? null],
    queryFn: () => fetchDraftScripts(personaId),
    staleTime: 15_000,
  });
}

type DraftScriptsSnapshot = Array<readonly [QueryKey, DraftScripts | undefined]>;

function restoreDraftScripts(queryClient: QueryClient, snapshot: DraftScriptsSnapshot | undefined): void {
  if (snapshot === undefined) return;
  for (const [key, data] of snapshot) {
    queryClient.setQueryData(key, data);
  }
}

export function useReviewScriptMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: ScriptDecision; note: string | null }) =>
      reviewScript(id, decision, note),
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: DRAFT_SCRIPTS_QUERY_KEY });
      const snapshot = queryClient.getQueriesData<DraftScripts>({ queryKey: DRAFT_SCRIPTS_QUERY_KEY });
      for (const [key, data] of snapshot) {
        if (data === undefined) continue;
        queryClient.setQueryData<DraftScripts>(key, {
          ...data,
          scripts: data.scripts.filter((script) => script.id !== id),
        });
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      restoreDraftScripts(queryClient, context?.snapshot);
    },
    onSuccess: (result, _variables, context) => {
      if (result.success || result.code === 'SCRIPT_STATE_CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: DRAFT_SCRIPTS_QUERY_KEY });
        return;
      }
      restoreDraftScripts(queryClient, context?.snapshot);
    },
  });
}
