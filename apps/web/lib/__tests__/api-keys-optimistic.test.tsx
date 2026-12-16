import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ApiKeyItem } from '@/lib/api-keys-client';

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

const KEY_A: ApiKeyItem = {
  id: 'k1',
  name: 'One',
  keyPrefix: 'pe_live_one',
  personaIds: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
};
const KEY_B: ApiKeyItem = {
  id: 'k2',
  name: 'Two',
  keyPrefix: 'pe_live_two',
  personaIds: ['11111111-1111-4111-8111-111111111111'],
  createdAt: '2026-01-02T00:00:00.000Z',
  lastUsedAt: '2026-01-03T00:00:00.000Z',
  revokedAt: null,
};

function cached(client: QueryClient): ApiKeyItem[] | undefined {
  return client.getQueryData<ApiKeyItem[]>(['user-api-keys']);
}

describe('api key optimistic builders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('create prepends a temp key and invalidates on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['user-api-keys'], [KEY_A]);
    const { useCreateApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useCreateApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ name: 'Fresh' });
    await waitFor(() => expect(cached(client)).toHaveLength(2));
    const temp = cached(client)?.[0];
    expect(temp?.id).toMatch(/^temp-/);
    expect(temp?.name).toBe('Fresh');
    expect(temp?.keyPrefix).toBe('…');
    expect(temp?.personaIds).toBeNull();
    expect(temp?.lastUsedAt).toBeNull();
    expect(temp?.revokedAt).toBeNull();
    expect(typeof temp?.createdAt).toBe('string');
    expect(cached(client)?.[1]).toEqual(KEY_A);
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['user-api-keys'] });

    pending.resolve(
      jsonResponse({
        id: 'k-real',
        name: 'Fresh',
        key: 'pe_live_raw',
        keyPrefix: 'pe_live_fresh',
        personaIds: null,
        createdAt: '2026-02-01T00:00:00.000Z',
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-api-keys'] });
  });

  it('create keeps the requested persona scope on the temp key', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['user-api-keys'], []);
    const { useCreateApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useCreateApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ name: 'Scoped', personaIds: ['p1'] });
    await waitFor(() => expect(cached(client)).toHaveLength(1));
    expect(cached(client)?.[0]?.personaIds).toEqual(['p1']);

    pending.resolve(jsonResponse({ code: 'X' }, false, 500));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached(client)).toEqual([]);
  });

  it('create does not seed a temp key when the list was never loaded', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const { useCreateApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useCreateApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ name: 'Fresh' });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(cached(client)).toBeUndefined();

    pending.resolve(jsonResponse({ code: 'X' }, false, 500));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached(client)).toBeUndefined();
  });

  it('revoke removes only the revoked key immediately and invalidates on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['user-api-keys'], [KEY_A, KEY_B]);
    const { useRevokeApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useRevokeApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate('k1');
    await waitFor(() => expect(cached(client)).toEqual([KEY_B]));
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['user-api-keys'] });

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-api-keys'] });
  });

  it('revoke restores the list when the revoke fails', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const seeded = [KEY_A, KEY_B];
    client.setQueryData(['user-api-keys'], seeded);
    const { useRevokeApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useRevokeApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate('k1');
    await waitFor(() => expect(cached(client)).toEqual([KEY_B]));

    pending.resolve(jsonResponse({ error: 'nope' }, false, 500));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached(client)).toEqual(seeded);
  });

  it('update patches only the name when only the name is sent', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    client.setQueryData(['user-api-keys'], [KEY_A, KEY_B]);
    const { useUpdateApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useUpdateApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 'k2', name: 'Renamed' });
    await waitFor(() => expect(cached(client)?.[1]?.name).toBe('Renamed'));
    expect(cached(client)?.[1]?.personaIds).toEqual(KEY_B.personaIds);
    expect(cached(client)?.[0]).toEqual(KEY_A);
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['user-api-keys'] });

    pending.resolve(jsonResponse({ success: true, key: { ...KEY_B, name: 'Renamed' } }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('update patches only the persona scope when only the scope is sent, and restores on failure', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const seeded = [KEY_A, KEY_B];
    client.setQueryData(['user-api-keys'], seeded);
    const { useUpdateApiKeyMutation } = await import('@/lib/api-keys-client');
    const { result } = renderHook(() => useUpdateApiKeyMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 'k2', personaIds: null });
    await waitFor(() => expect(cached(client)?.[1]?.personaIds).toBeNull());
    expect(cached(client)?.[1]?.name).toBe('Two');

    pending.resolve(jsonResponse({ error: 'nope' }, false, 500));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached(client)).toEqual(seeded);
  });
});
