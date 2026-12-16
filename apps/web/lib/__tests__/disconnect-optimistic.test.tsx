import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useDisconnectAccountMutation, useUpdatePersonaMutation } from '@/lib/api';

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
});

describe('useDisconnectAccountMutation', () => {
  it('removes only the matching provider and account optimistically, then invalidates', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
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

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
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
  it('invalidates both persona list queries after a successful update', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true }));
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useUpdatePersonaMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ personaId: 'p1', formData: new FormData() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['persona-list'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['personas'] });
  });
});
