import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

import { shouldRetryQuery } from '../query-retry';
import { TIMEOUT_CONFIG } from '../timeout';
import { useSocialAccountsQuery, useSocialAccountsQueryWhenEnabled } from '../social-accounts-queries';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function wrapper(): (props: { children: ReactNode }) => ReactNode {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: shouldRetryQuery, retryDelay: 0 } },
  });
  return ({ children }) => QueryClientProvider({ client, children }) as ReactNode;
}

function accountsResponse(): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ authenticated: true, accounts: [] }),
  } as unknown as Response;
}

function hangingFetch(_url: unknown, init?: { signal?: AbortSignal }): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () =>
      reject(new DOMException('The operation was aborted.', 'AbortError')),
    );
  });
}

describe('useSocialAccountsQuery timeout', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('passes AbortSignal.timeout(30_000) to the accounts fetch on both attempts and reports the abort after one retry', async () => {
    mockFetch.mockImplementation(hangingFetch);
    const controllers: AbortController[] = [];
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((_ms: number) => {
      const controller = new AbortController();
      controllers.push(controller);
      return controller.signal;
    });
    try {
      const { result } = renderHook(() => useSocialAccountsQuery(), { wrapper: wrapper() });
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
      expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/account');
      expect(mockFetch.mock.calls[0]?.[1]?.signal).toBe(controllers[0]?.signal);
      await act(async () => {
        controllers[0]?.abort();
      });
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
      expect(mockFetch.mock.calls[1]?.[1]?.signal).toBe(controllers[1]?.signal);
      await act(async () => {
        controllers[1]?.abort();
      });
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error).toBeInstanceOf(DOMException);
      expect((result.current.error as DOMException).name).toBe('AbortError');
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(timeoutSpy).toHaveBeenCalledTimes(2);
      expect(timeoutSpy.mock.calls).toEqual([
        [TIMEOUT_CONFIG.SOCIAL_ACCOUNTS_FETCH_TIMEOUT],
        [TIMEOUT_CONFIG.SOCIAL_ACCOUNTS_FETCH_TIMEOUT],
      ]);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it('resolves before the timeout when the server answers fast', async () => {
    mockFetch.mockResolvedValue(accountsResponse());
    const { result } = renderHook(() => useSocialAccountsQuery(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ authenticated: true, accounts: [] });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('useSocialAccountsQueryWhenEnabled', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(accountsResponse());
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('holds the request until the day panel needs accounts, then shares the accounts cache', async () => {
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useSocialAccountsQueryWhenEnabled(enabled),
      { wrapper: wrapper(), initialProps: { enabled: false } },
    );

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/account');
  });

  it('refetches while profile verification is pending once enabled', async () => {
    vi.useFakeTimers();
    try {
      const payload = (refreshPending: boolean): Response => ({
        ok: true,
        status: 200,
        json: async () => ({ authenticated: true, accounts: [], refreshPending }),
      }) as unknown as Response;
      mockFetch.mockResolvedValueOnce(payload(true));
      mockFetch.mockResolvedValueOnce(payload(false));

      const { result } = renderHook(() => useSocialAccountsQueryWhenEnabled(true), {
        wrapper: wrapper(),
      });
      await vi.waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockFetch).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(3_000);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('useSocialAccountsQuery refreshPending', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const payload = (refreshPending: boolean): Response => ({
    ok: true,
    status: 200,
    json: async () => ({ authenticated: true, accounts: [], refreshPending }),
  }) as unknown as Response;

  it('refetches once the pending profile verification lands', async () => {
    mockFetch.mockResolvedValueOnce(payload(true));
    mockFetch.mockResolvedValueOnce(payload(false));

    const { result } = renderHook(() => useSocialAccountsQuery(), { wrapper: wrapper() });
    await vi.waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockFetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('does not refetch when nothing is pending', async () => {
    mockFetch.mockResolvedValueOnce(payload(false));

    const { result } = renderHook(() => useSocialAccountsQuery(), { wrapper: wrapper() });
    await vi.waitFor(() => expect(result.current.isSuccess).toBe(true));

    await vi.advanceTimersByTimeAsync(10_000);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
