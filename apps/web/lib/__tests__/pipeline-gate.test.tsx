import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => data,
  } as unknown as Response;
}

function wrapper(client: QueryClient): (props: { children: ReactNode }) => ReactNode {
  function HookProviders({ children }: { children: ReactNode }): ReactNode {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return HookProviders;
}

describe('usePipelineGateDecision optimistic update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('removes the decided item before the server answers and invalidates on settle', async () => {
    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const items = [{ id: 'item-1' }, { id: 'item-2' }];
    client.setQueryData(['pipeline-gate'], items);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { usePipelineGateDecision } = await import('@/lib/pipeline-gate');
    const { result } = renderHook(() => usePipelineGateDecision(), { wrapper: wrapper(client) });

    result.current.mutate({ itemId: 'item-1', nodeId: 'node-1', decision: 'approve' });
    await waitFor(() => expect(client.getQueryData(['pipeline-gate'])).toEqual([{ id: 'item-2' }]));

    resolveFetch(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['pipeline-gate'] });
  });

  it('restores the gate snapshot when the decision fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }, false, 500));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const items = [{ id: 'item-1' }, { id: 'item-2' }];
    client.setQueryData(['pipeline-gate'], items);
    const { usePipelineGateDecision } = await import('@/lib/pipeline-gate');
    const { result } = renderHook(() => usePipelineGateDecision(), { wrapper: wrapper(client) });

    result.current.mutate({ itemId: 'item-1', nodeId: 'node-1', decision: 'reject', comment: 'no' });
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(client.getQueryData(['pipeline-gate'])).toEqual(items);
  });

  it('restores the snapshot when an ok response still carries success false', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const items = [{ id: 'item-1' }, { id: 'item-2' }];
    client.setQueryData(['pipeline-gate'], items);
    const { usePipelineGateDecision } = await import('@/lib/pipeline-gate');
    const { result } = renderHook(() => usePipelineGateDecision(), { wrapper: wrapper(client) });

    result.current.mutate({ itemId: 'item-1', nodeId: 'node-1', decision: 'approve' });
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(client.getQueryData(['pipeline-gate'])).toEqual(items);
  });

  it('treats an unreadable ok body as a decision without throwing', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('not json');
      },
    } as unknown as Response);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['pipeline-gate'], [{ id: 'item-1' }]);
    const { usePipelineGateDecision } = await import('@/lib/pipeline-gate');
    const { result } = renderHook(() => usePipelineGateDecision(), { wrapper: wrapper(client) });

    result.current.mutate({ itemId: 'item-1', nodeId: 'node-1', decision: 'approve' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it('trims the comment and omits a blank one from the decision body', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { usePipelineGateDecision } = await import('@/lib/pipeline-gate');
    const { result } = renderHook(() => usePipelineGateDecision(), { wrapper: wrapper(client) });

    result.current.mutate({ itemId: 'item-1', nodeId: 'node-1', decision: 'approve', comment: '  ship it  ' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body))).toEqual({
      itemId: 'item-1',
      nodeId: 'node-1',
      decision: 'approve',
      comment: 'ship it',
    });

    result.current.mutate({ itemId: 'item-1', nodeId: 'node-1', decision: 'approve', comment: '   ' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1]?.[1]?.body))).toEqual({
      itemId: 'item-1',
      nodeId: 'node-1',
      decision: 'approve',
    });
  });
});
