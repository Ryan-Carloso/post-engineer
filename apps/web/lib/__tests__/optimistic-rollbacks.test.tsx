import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => data } as unknown as Response;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function wrapper(client: QueryClient): (props: { children: ReactNode }) => ReactNode {
  return function HookProviders({ children }: { children: ReactNode }): ReactNode {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe('slot optimistic updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('reschedule flips slotAt everywhere immediately and restores on failure', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['post-detail', 's1'], { slot: { id: 's1', slotAt: '2026-01-01T00:00:00.000Z' } });
    client.setQueryData(['schedule-status', 'default'], {
      upcoming: [{ id: 's1', slotAt: '2026-01-01T00:00:00.000Z' }],
      recent: [],
      hasAnyPost: true,
    });
    const { useRescheduleSlotMutation } = await import('@/lib/api-slot-reschedule');
    const { result } = renderHook(() => useRescheduleSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slotId: 's1', slotAt: '2026-01-02T00:00:00.000Z' });
    await waitFor(() =>
      expect(client.getQueryData<{ slot: { slotAt: string } }>(['post-detail', 's1'])?.slot.slotAt).toBe(
        '2026-01-02T00:00:00.000Z',
      ),
    );
    expect(
      client.getQueryData<{ upcoming: Array<{ slotAt: string }> }>(['schedule-status', 'default'])?.upcoming[0].slotAt,
    ).toBe('2026-01-02T00:00:00.000Z');

    pending.resolve(jsonResponse({ success: false, error: 'nope' }, false, 500));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData<{ slot: { slotAt: string } }>(['post-detail', 's1'])?.slot.slotAt).toBe(
      '2026-01-01T00:00:00.000Z',
    );
  });

  it('delete removes the slot from lists immediately and restores on failure', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['post-detail', 's1'], { slot: { id: 's1' } });
    client.setQueryData(['schedule-status', 'default'], {
      upcoming: [{ id: 's1' }, { id: 's2' }],
      recent: [],
      hasAnyPost: true,
    });
    const { useDeleteSlotMutation } = await import('@/lib/api');
    const { result } = renderHook(() => useDeleteSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('s1');
    await waitFor(() =>
      expect(client.getQueryData<{ upcoming: Array<{ id: string }> }>(['schedule-status', 'default'])?.upcoming).toEqual([
        { id: 's2' },
      ]),
    );

    pending.resolve(jsonResponse({ success: false, error: 'conflict' }, false, 409));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(['schedule-status', 'default'])).toEqual({
      upcoming: [{ id: 's1' }, { id: 's2' }],
      recent: [],
      hasAnyPost: true,
    });
  });

  it('disconnect removes the account immediately and restores when the server answers failure as a value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false, error: 'cannot disconnect' }));
    const client = newClient();
    client.setQueryData(['social-accounts'], {
      authenticated: true,
      accounts: [{ provider: 'youtube', providerAccountId: 'a1' }],
    });
    const { useDisconnectAccountMutation } = await import('@/lib/api');
    const { result } = renderHook(() => useDisconnectAccountMutation('youtube'), { wrapper: wrapper(client) });

    result.current.mutate({ providerAccountId: 'a1' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(client.getQueryData(['social-accounts'])).toEqual({
      authenticated: true,
      accounts: [{ provider: 'youtube', providerAccountId: 'a1' }],
    });
  });
});

describe('list optimistic updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('revoking an API key removes the row immediately and restores on failure', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }, false, 500));
    const client = newClient();
    const seeded = [{ id: 'k1', name: 'One' }];
    client.setQueryData(['user-api-keys'], seeded);
    const { useRevokeApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useRevokeApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate('k1');
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(['user-api-keys'])).toEqual(seeded);
  });

  it('pinning a memory flips immediately and restores on failure', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const memory = {
      id: 'm1',
      personaId: 'p1',
      kind: 'fact',
      content: 'Likes tea',
      source: 'manual',
      pinned: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    client.setQueryData(['persona-memory', 'p1'], { memories: [memory], total: 1 });
    const { useChangePersonaMemoryMutation } = await import('@/lib/persona-memory-api');
    const { result } = renderHook(() => useChangePersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ type: 'pin', id: 'm1', pinned: true });
    await waitFor(() =>
      expect(
        client.getQueryData<{ memories: Array<{ pinned: boolean }> }>(['persona-memory', 'p1'])?.memories[0].pinned,
      ).toBe(true),
    );

    pending.resolve(jsonResponse({ success: false, error: 'nope', code: 'X' }, false, 500));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(
      client.getQueryData<{ memories: Array<{ pinned: boolean }> }>(['persona-memory', 'p1'])?.memories[0].pinned,
    ).toBe(false);
  });

  it('deleting a prompt removes it immediately and restores when the server answers failure as a value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'CONFLICT' }, false, 409));
    const client = newClient();
    const seeded = {
      success: true,
      body: {
        success: true,
        prompts: [{ slug: 'a', title: 'A', source: 'own', visibility: 'private', verified: false }],
      },
    };
    client.setQueryData(['user-prompts'], seeded);
    const { useDeletePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useDeletePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate('a');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['user-prompts'])).toEqual(seeded);
  });

  it('dispatch retry flips scheduled immediately and restores on failure', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['post-detail', 's1'], { slot: { dispatch: { scheduled: false } } });
    const { useSlotDispatchRetryMutation } = await import('@/lib/api-slot-dispatch');
    const { result } = renderHook(() => useSlotDispatchRetryMutation('s1'), { wrapper: wrapper(client) });

    result.current.mutate(undefined);
    await waitFor(() =>
      expect(
        client.getQueryData<{ slot: { dispatch: { scheduled: boolean } } }>(['post-detail', 's1'])?.slot.dispatch
          .scheduled,
      ).toBe(true),
    );

    pending.resolve(jsonResponse({ success: false, error: 'nope' }, false, 502));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(
      client.getQueryData<{ slot: { dispatch: { scheduled: boolean } } }>(['post-detail', 's1'])?.slot.dispatch
        .scheduled,
    ).toBe(false);
  });

  it('personality save patches immediately and restores on failure', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['persona-personality', 'p1'], { markdown: 'old', updatedAt: 't0', version: 1 });
    const { useSavePersonaPersonalityMutation } = await import('@/lib/persona-personality-api');
    const { result } = renderHook(() => useSavePersonaPersonalityMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ markdown: 'new', expectedVersion: 1, writeId: '33333333-3333-4333-8333-333333333333' });
    await waitFor(() =>
      expect(client.getQueryData<{ markdown: string }>(['persona-personality', 'p1'])?.markdown).toBe('new'),
    );

    pending.resolve(jsonResponse({ success: false, error: 'nope' }, false, 500));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData<{ markdown: string }>(['persona-personality', 'p1'])?.markdown).toBe('old');
  });

  it('personality save works when nothing was loaded yet', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const { useSavePersonaPersonalityMutation } = await import('@/lib/persona-personality-api');
    const { result } = renderHook(() => useSavePersonaPersonalityMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ markdown: 'new', expectedVersion: 1, writeId: '33333333-3333-4333-8333-333333333333' });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(client.getQueryData(['persona-personality', 'p1'])).toBeUndefined();

    pending.resolve(jsonResponse({ success: true, personalityMarkdown: 'new', personalityUpdatedAt: 't1', version: 2 }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('pipeline save patches the graph immediately and restores when the server answers failure as a value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }, false, 500));
    const client = newClient();
    const seeded = {
      ok: true,
      value: { version: 1, pipelineSlug: 'slug', graph: { nodes: [{ id: 'a' }], edges: [] }, counts: {} },
    };
    client.setQueryData(['persona-pipeline', 'p1'], seeded);
    const { useSavePersonaPipelineMutation } = await import('@/lib/persona-pipeline-api');
    const { result } = renderHook(() => useSavePersonaPipelineMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ nodes: [], edges: [] } as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['persona-pipeline', 'p1'])).toEqual(seeded);
  });
});
