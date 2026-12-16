import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { PersonaMemory } from '@/lib/contracts/persona-memory';
import { PersonaMemoryError, useAddPersonaMemoryMutation, useChangePersonaMemoryMutation, usePersonaMemoriesQuery, type PersonaMemoryList } from '@/lib/persona-memory-api';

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

const MEMORY_1: PersonaMemory = {
  id: 'm1',
  personaId: 'p1',
  kind: 'note',
  content: 'Likes tea',
  source: 'manual',
  pinned: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const MEMORY_2: PersonaMemory = { ...MEMORY_1, id: 'm2', content: 'Runs at dawn' };

function cached(client: QueryClient): PersonaMemoryList | undefined {
  return client.getQueryData<PersonaMemoryList>(['persona-memory', 'p1']);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
});

describe('useAddPersonaMemoryMutation', () => {
  it('prepends a temp memory and bumps the total, then invalidates on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['persona-memory', 'p1'], { memories: [MEMORY_1], total: 1 });
    const { result } = renderHook(() => useAddPersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ kind: 'learning', content: 'Morning pages', pinned: true });
    await waitFor(() => expect(cached(client)?.memories).toHaveLength(2));
    const cache = cached(client);
    expect(cache?.total).toBe(2);
    expect(cache?.memories[0]?.id).toMatch(/^temp-/);
    expect(cache?.memories[0]).toMatchObject({
      personaId: 'p1',
      kind: 'learning',
      content: 'Morning pages',
      source: 'manual',
      pinned: true,
    });
    expect(cache?.memories[1]).toEqual(MEMORY_1);
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['persona-memory', 'p1'] });
    expect(fetch).toHaveBeenCalledWith('/api/persona/memory', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ personaId: 'p1', kind: 'learning', content: 'Morning pages', pinned: true }),
    });

    pending.resolve(jsonResponse({ success: true, memory: { ...MEMORY_1, id: '33333333-3333-4333-8333-333333333333' } }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true),);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['persona-memory', 'p1'] });
  });

  it('restores the snapshot when the create fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'X', error: 'nope' }, false, 500));
    const client = newClient();
    const seeded: PersonaMemoryList = { memories: [MEMORY_1], total: 1 };
    client.setQueryData(['persona-memory', 'p1'], seeded);
    const { result } = renderHook(() => useAddPersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ kind: 'note', content: 'New', pinned: false });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached(client)).toEqual(seeded);
  });

  it('surfaces the classified PersonaMemoryError with code and detail from the body', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'LIMIT', error: 'too many memories' }, false, 422));
    const client = newClient();
    client.setQueryData(['persona-memory', 'p1'], { memories: [], total: 0 });
    const { result } = renderHook(() => useAddPersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ kind: 'note', content: 'New', pinned: false });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error;
    expect(error).toBeInstanceOf(PersonaMemoryError);
    expect(error?.name).toBe('PersonaMemoryError');
    expect(error?.message).toBe('Persona memory request failed with status 422');
    expect(error instanceof PersonaMemoryError && error.status).toBe(422);
    expect(error instanceof PersonaMemoryError && error.code).toBe('LIMIT');
    expect(error instanceof PersonaMemoryError && error.detail).toBe('too many memories');
  });

  it('surfaces null code and detail when the failure body is not an object', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(null, false, 500));
    const client = newClient();
    client.setQueryData(['persona-memory', 'p1'], { memories: [], total: 0 });
    const { result } = renderHook(() => useAddPersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ kind: 'note', content: 'New', pinned: false });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error;
    expect(error).toBeInstanceOf(PersonaMemoryError);
    expect(error instanceof PersonaMemoryError && error.code).toBeNull();
    expect(error instanceof PersonaMemoryError && error.detail).toBeNull();
  });

  it('fails with the unexpected payload error when the created memory does not match the schema', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true }));
    const client = newClient();
    client.setQueryData(['persona-memory', 'p1'], { memories: [], total: 0 });
    const { result } = renderHook(() => useAddPersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ kind: 'note', content: 'New', pinned: false });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Persona memory request returned an unexpected payload.');
  });

  it('does not seed a temp memory when the list was never loaded', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const { result } = renderHook(() => useAddPersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ kind: 'note', content: 'New', pinned: false });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(cached(client)).toBeUndefined();

    pending.resolve(jsonResponse({ success: true, memory: { ...MEMORY_1, id: '33333333-3333-4333-8333-333333333333' } }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(cached(client)).toBeUndefined();
  });
});

describe('useChangePersonaMemoryMutation', () => {
  it('delete removes only the matched memory and decrements the total', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['persona-memory', 'p1'], { memories: [MEMORY_1, MEMORY_2], total: 2 });
    const { result } = renderHook(() => useChangePersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ type: 'delete', id: 'm1' });
    await waitFor(() => expect(cached(client)?.memories).toEqual([MEMORY_2]));
    expect(cached(client)?.total).toBe(1);

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('delete never drives the total below zero', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['persona-memory', 'p1'], { memories: [MEMORY_1], total: 0 });
    const { result } = renderHook(() => useChangePersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ type: 'delete', id: 'm1' });
    await waitFor(() => expect(cached(client)?.memories).toEqual([]));
    expect(cached(client)?.total).toBe(0);

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('pin flips only the matched memory and keeps the total', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['persona-memory', 'p1'], { memories: [MEMORY_1, MEMORY_2], total: 2 });
    const { result } = renderHook(() => useChangePersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ type: 'pin', id: 'm2', pinned: true });
    await waitFor(() => expect(cached(client)?.memories[1]?.pinned).toBe(true));
    expect(cached(client)?.memories[0]).toEqual(MEMORY_1);
    expect(cached(client)?.total).toBe(2);
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['persona-memory', 'p1'] });

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['persona-memory', 'p1'] });
  });

  it('does not patch when the list was never loaded', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const { result } = renderHook(() => useChangePersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ type: 'delete', id: 'm1' });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(cached(client)).toBeUndefined();

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(cached(client)).toBeUndefined();
  });

  it('restores the snapshot when the change fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'X', error: 'nope' }, false, 500));
    const client = newClient();
    const seeded: PersonaMemoryList = { memories: [MEMORY_1, MEMORY_2], total: 2 };
    client.setQueryData(['persona-memory', 'p1'], seeded);
    const { result } = renderHook(() => useChangePersonaMemoryMutation('p1'), { wrapper: wrapper(client) });

    result.current.mutate({ type: 'delete', id: 'm1' });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached(client)).toEqual(seeded);
  });
});

describe('usePersonaMemoriesQuery', () => {
  it('loads the memories with the persona and limit params', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, memories: [MEMORY_1], total: 7 }));
    const client = newClient();
    const { result } = renderHook(() => usePersonaMemoriesQuery('p1'), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ memories: [MEMORY_1], total: 7 });
    const url = String(vi.mocked(fetch).mock.calls[0]?.[0]);
    expect(url).toContain('/api/persona/memory?');
    expect(url).toContain('personaId=p1');
    expect(url).toContain('limit=');
  });

  it('surfaces the status failure with the classified message', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'boom' }, false, 503));
    const client = newClient();
    const { result } = renderHook(() => usePersonaMemoriesQuery('p1'), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Persona memory request failed with status 503');
  });

  it('fails with the unexpected payload error when the list does not match the schema', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }));
    const client = newClient();
    const { result } = renderHook(() => usePersonaMemoriesQuery('p1'), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Persona memory request returned an unexpected payload.');
  });

  it('does not fetch at all when no persona is selected', async () => {
    const client = newClient();
    const { result } = renderHook(() => usePersonaMemoriesQuery(null), { wrapper: wrapper(client) });

    expect(result.current.fetchStatus).toBe('idle');
    expect(fetch).not.toHaveBeenCalled();
  });
});
