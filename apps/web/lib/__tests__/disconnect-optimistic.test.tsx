import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useDisconnectAccountMutation, usePersonaListQuery, usePersonasQuery, useUpdatePersonaMutation } from '@/lib/api';
import { useUploadStore } from '@/lib/store';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => data } as unknown as Response;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function wrapper(client: QueryClient): (props: { children: ReactNode }) => ReactNode {
  return function HookProviders({ children }: { children: ReactNode }): ReactNode {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

const ACCOUNTS = {
  authenticated: true,
  accounts: [
    { provider: 'youtube', providerAccountId: 'ch1' },
    { provider: 'youtube', providerAccountId: 'ch2' },
    { provider: 'bluesky', providerAccountId: 'ch1' },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  useUploadStore.setState(useUploadStore.getInitialState(), true);
});

describe('useDisconnectAccountMutation', () => {
  it('removes only the matching provider and account optimistically, then invalidates', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['social-accounts'], ACCOUNTS);
    const { result } = renderHook(() => useDisconnectAccountMutation('youtube'), { wrapper: wrapper(client) });

    result.current.mutate({ providerAccountId: 'ch1' });
    await waitFor(() => {
      const data = client.getQueryData<typeof ACCOUNTS>(['social-accounts']);
      expect(data?.accounts).toEqual([
        { provider: 'youtube', providerAccountId: 'ch2' },
        { provider: 'bluesky', providerAccountId: 'ch1' },
      ]);
      expect(data?.authenticated).toBe(true);
    });
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
  });

  it('deselects the disconnected account on success', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true }));
    const client = newClient();
    client.setQueryData(['social-accounts'], ACCOUNTS);
    useUploadStore.setState((state) => ({ selectedAccountIds: { ...state.selectedAccountIds, youtube: ['ch1', 'ch2'] } }));
    const { result } = renderHook(() => useDisconnectAccountMutation('youtube'), { wrapper: wrapper(client) });

    result.current.mutate({ providerAccountId: 'ch1' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(useUploadStore.getState().selectedAccountIds['youtube']).toEqual(['ch2']);
  });

  it('restores the snapshot when the disconnect request throws', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['social-accounts'], ACCOUNTS);
    const { result } = renderHook(() => useDisconnectAccountMutation('youtube'), { wrapper: wrapper(client) });

    result.current.mutate({ providerAccountId: 'ch1' });
    await waitFor(() => {
      const data = client.getQueryData<typeof ACCOUNTS>(['social-accounts']);
      expect(data?.accounts).toHaveLength(2);
    });

    pending.reject(new Error('network down'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(['social-accounts'])).toEqual(ACCOUNTS);
  });

  it('restores the snapshot and keeps the selection when the server answers failure as a value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false, error: 'nope' }));
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['social-accounts'], ACCOUNTS);
    useUploadStore.setState((state) => ({ selectedAccountIds: { ...state.selectedAccountIds, youtube: ['ch1'] } }));
    const { result } = renderHook(() => useDisconnectAccountMutation('youtube'), { wrapper: wrapper(client) });

    result.current.mutate({ providerAccountId: 'ch1' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['social-accounts'])).toEqual(ACCOUNTS);
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(useUploadStore.getState().selectedAccountIds['youtube']).toEqual(['ch1']);
  });

  it('does not crash or seed when the accounts list was never loaded', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const { result } = renderHook(() => useDisconnectAccountMutation('youtube'), { wrapper: wrapper(client) });

    result.current.mutate({ providerAccountId: 'ch1' });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(client.getQueryData(['social-accounts'])).toBeUndefined();

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['social-accounts'])).toBeUndefined();
  });
});

describe('useUpdatePersonaMutation', () => {
  it('refreshes the consumers of both persona list hooks after a successful update', async () => {
    const lists = [[{ id: 'p1', name: 'Before' }], [{ id: 'p1', name: 'After' }]];
    let updated = false;
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      if (init?.method === 'PATCH') {
        updated = true;
        return jsonResponse({ success: true });
      }
      return jsonResponse({ authenticated: true, personas: updated ? lists[1] : lists[0] });
    });
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(
      () => ({ update: useUpdatePersonaMutation(), personas: usePersonasQuery(), list: usePersonaListQuery() }),
      { wrapper: wrapper(client) },
    );
    await waitFor(() => expect(result.current.personas.data).toEqual(lists[0]));
    await waitFor(() => expect(result.current.list.data).toEqual(lists[0]));

    result.current.update.mutate({ personaId: 'p1', formData: new FormData() });
    await waitFor(() => expect(result.current.update.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['persona-list'] });
    await waitFor(() => expect(result.current.personas.data).toEqual(lists[1]));
    await waitFor(() => expect(result.current.list.data).toEqual(lists[1]));
  });
});
