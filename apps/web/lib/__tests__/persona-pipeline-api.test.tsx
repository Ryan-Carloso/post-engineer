import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import { usePersonaPipelineQuery, useSavePersonaPipelineMutation } from '@/lib/persona-pipeline-api';

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function QueryWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  QueryWrapper.displayName = 'QueryWrapper';
  return QueryWrapper;
}

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: () => Promise.resolve(body) } as Response;
}

describe('persona pipeline client', () => {
  it('loads a graph and treats a bad response as a failure', async () => {
    const graph = defaultPersonaPipelineGraph();
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe(`/api/persona/pipeline?personaId=${PERSONA_ID}`);
      return jsonResponse({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 2, nodes: graph.nodes, edges: graph.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: { ideas: { ready: 1, claimed: 0 } } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => usePersonaPipelineQuery(PERSONA_ID), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      ok: true,
      value: { version: 2, pipelineSlug: 'default', name: 'Pipeline', isDefault: true, template: null, graph: { nodes: graph.nodes, edges: graph.edges }, counts: { ideas: { ready: 1, claimed: 0 } } },
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ success: false }, false));
    const failed = renderHook(() => usePersonaPipelineQuery('22222222-2222-4222-8222-222222222222'), { wrapper: wrapper() });
    await waitFor(() => expect(failed.result.current.isSuccess).toBe(true));
    expect(failed.result.current.data).toEqual({ ok: false });

    fetchMock.mockResolvedValueOnce({ ok: true, json: () => Promise.reject(new Error('html')) } as Response);
    const broken = renderHook(() => usePersonaPipelineQuery('33333333-3333-4333-8333-333333333333'), { wrapper: wrapper() });
    await waitFor(() => expect(broken.result.current.isSuccess).toBe(true));
    expect(broken.result.current.data).toEqual({ ok: false });
  });

  it('does not fetch when the persona is still unsaved', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => usePersonaPipelineQuery(null), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('saves the graph body and keeps the loaded counts', async () => {
    const graph = defaultPersonaPipelineGraph();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        expect(url).toBe('/api/persona/pipeline');
        expect(init.headers).toEqual({ 'content-type': 'application/json' });
        expect(JSON.parse(String(init.body))).toEqual({ personaId: PERSONA_ID, pipeline: 'my-flow', name: 'My flow', isDefault: false, nodes: graph.nodes, edges: graph.edges });
        return jsonResponse({ success: true, pipeline: 'my-flow', name: 'My flow', isDefault: false, version: 5, template: { slug: 'default', name: 'Default pipeline', roles: [{ nodeId: 'ideas', role: 'Ideator', suggestedPromptKind: 'script' }] }, nodes: graph.nodes, edges: graph.edges });
      }
      return jsonResponse({ success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 2, nodes: graph.nodes, edges: graph.edges, queue: { ready: 0, claimed: 0, oldestReadyAt: null }, counts: { ideas: { ready: 4, claimed: 1 } } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function QueryWrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    QueryWrapper.displayName = 'SaveWrapper';
    const loaded = renderHook(() => usePersonaPipelineQuery(PERSONA_ID), { wrapper: QueryWrapper });
    await waitFor(() => expect(loaded.result.current.isSuccess).toBe(true));
    const saved = renderHook(() => useSavePersonaPipelineMutation(PERSONA_ID), { wrapper: QueryWrapper });
    const result = await saved.result.current.mutateAsync({ pipeline: 'my-flow', name: 'My flow', isDefault: false, nodes: graph.nodes, edges: graph.edges });
    expect(result).toEqual({ ok: true, value: { version: 5, pipelineSlug: 'my-flow', name: 'My flow', isDefault: false, template: { slug: 'default', name: 'Default pipeline', roles: [{ nodeId: 'ideas', role: 'Ideator', suggestedPromptKind: 'script' }] }, graph: { nodes: graph.nodes, edges: graph.edges }, counts: {} } });
    await waitFor(() => {
      const current = client.getQueryData(['persona-pipeline', PERSONA_ID]) as { ok: true; value: { counts: unknown; version: number } };
      expect(current.value.version).toBe(5);
      expect(current.value.counts).toEqual({ ideas: { ready: 4, claimed: 1 } });
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ success: false }, false));
    await expect(saved.result.current.mutateAsync({ pipeline: 'my-flow', name: 'My flow', isDefault: false, nodes: graph.nodes, edges: graph.edges })).resolves.toEqual({ ok: false });
  });

  it('does not save when the persona is still unsaved', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useSavePersonaPipelineMutation(null), { wrapper: wrapper() });
    const g = defaultPersonaPipelineGraph();
    await expect(result.current.mutateAsync({ pipeline: 'default', name: 'Pipeline', isDefault: true, nodes: g.nodes, edges: g.edges })).resolves.toEqual({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('patches the graph before the save answers and keeps the loaded counts', async () => {
    const graph = defaultPersonaPipelineGraph();
    const edited = { pipeline: 'default', name: 'Pipeline', isDefault: true, nodes: graph.nodes, edges: [] };
    let resolveFetch!: (value: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function QueryWrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    QueryWrapper.displayName = 'OptimisticWrapper';
    const counts = { ideas: { ready: 4, claimed: 1 } };
    client.setQueryData(['persona-pipeline', PERSONA_ID], {
      ok: true,
      value: { version: 2, pipelineSlug: 'default', graph: { nodes: [], edges: graph.edges }, counts },
    });
    const { result } = renderHook(() => useSavePersonaPipelineMutation(PERSONA_ID), { wrapper: QueryWrapper });

    result.current.mutate(edited);
    await waitFor(() => {
      const current = client.getQueryData(['persona-pipeline', PERSONA_ID]) as {
        ok: boolean;
        value: { graph: unknown; counts: unknown };
      };
      expect(current.value.graph).toEqual({ nodes: graph.nodes, edges: [] });
      expect(current.value.counts).toEqual(counts);
    });

    resolveFetch(
      jsonResponse({
        success: true,
        pipeline: 'default',
        name: 'Pipeline',
        isDefault: true,
        version: 5,
        nodes: edited.nodes,
        edges: edited.edges,
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('does not patch a failed load and restores it when the save is refused', async () => {
    const graph = defaultPersonaPipelineGraph();
    let resolveFetch!: (value: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function QueryWrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    QueryWrapper.displayName = 'FailedLoadWrapper';
    client.setQueryData(['persona-pipeline', PERSONA_ID], { ok: false });
    const { result } = renderHook(() => useSavePersonaPipelineMutation(PERSONA_ID), { wrapper: QueryWrapper });

    result.current.mutate({ pipeline: 'default', name: 'Pipeline', isDefault: true, nodes: graph.nodes, edges: graph.edges });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(client.getQueryData(['persona-pipeline', PERSONA_ID])).toEqual({ ok: false });

    resolveFetch(jsonResponse({ success: false }, false));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['persona-pipeline', PERSONA_ID])).toEqual({ ok: false });
  });
});
