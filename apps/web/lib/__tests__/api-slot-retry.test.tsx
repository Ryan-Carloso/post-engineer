import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { PARKED_RETRY_POLL_INTERVAL_MS, PUBLISHING_POLL_INTERVAL_MS, postDetailPollInterval } from '../polling';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => data,
  } as unknown as Response;
}

describe('useRetrySlotMutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  function wrapper(client: QueryClient): (props: { children: ReactNode }) => ReactNode {
    function HookProviders({ children }: { children: ReactNode }): ReactNode {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    return HookProviders;
  }

  it('throws a clean error on a non-JSON error body', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('<html><body>Bad Gateway</body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['post-detail', 'slot-1'], { slot: { status: 'failed' } });
    const { useRetrySlotMutation } = await import('@/lib/api-slot-retry');
    const { result } = renderHook(() => useRetrySlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(result.current.error?.message).toContain('Failed to retry slot');
    expect(client.getQueryData(['post-detail', 'slot-1'])).toEqual({ slot: { status: 'failed' } });
  });

  it('retry flips to ready and carries the retry mutation key', async () => {
    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['post-detail', 'slot-1'], { slot: { id: 'slot-1', status: 'failed' } });
    const { useRetrySlotMutation, RETRY_SLOT_MUTATION_KEY } = await import('@/lib/api-slot-retry');
    const { result } = renderHook(() => useRetrySlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() =>
      expect(client.getQueryData<{ slot: { status: string } }>(['post-detail', 'slot-1'])?.slot.status).toBe('ready'),
    );
    const mutation = client.getMutationCache().getAll()[0];
    expect(mutation?.options.mutationKey).toEqual(RETRY_SLOT_MUTATION_KEY);
    expect(fetch).toHaveBeenCalledWith('/api/schedule/slots/slot-1/retry', expect.objectContaining({ method: 'POST' }));

    resolveFetch(jsonResponse({ success: true, status: 'ready' }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('clears the old provider failures and notices from the detail cache as soon as the retry starts', async () => {
    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const failure = { provider: 'youtube', accountId: 'c1', code: 'publish_unknown', status: 'failed', requiresUser: false, notice: 'raw' };
    client.setQueryData(['post-detail', 'slot-1'], {
      slot: {
        id: 'slot-1',
        status: 'failed',
        error: 'boom',
        providerFailures: [failure],
        userNotices: [failure],
        retry: 'available',
        commentWarnings: [{ provider: 'youtube', accountId: 'c1', code: 'FIRST_COMMENT_FAILED' }],
      },
    });
    const { useRetrySlotMutation } = await import('@/lib/api-slot-retry');
    const { result } = renderHook(() => useRetrySlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() =>
      expect(
        client.getQueryData<{ slot: { status: string; providerFailures: unknown[]; userNotices: unknown[]; retry: string | null; commentWarnings: unknown[] } }>([
          'post-detail',
          'slot-1',
        ])?.slot.providerFailures,
      ).toEqual([]),
    );
    expect(client.getQueryData<{ slot: { status: string; userNotices: unknown[]; retry: string | null; commentWarnings: unknown[] } }>(['post-detail', 'slot-1'])?.slot).toMatchObject({
      status: 'ready',
      userNotices: [],
      retry: null,
      commentWarnings: [],
    });

    resolveFetch(jsonResponse({ success: true, status: 'ready' }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData<{ slot: { providerFailures: unknown[] } }>(['post-detail', 'slot-1'])?.slot.providerFailures).toEqual([]);
  });

  it('optimistically retries a failed slot, clearing its error and invalidating caches', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, status: 'ready' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const failed = { id: 'slot-1', scheduleId: 's1', slotAt: '2030-06-01T10:00:00.000Z', status: 'failed', title: 'T', error: 'boom' };
    client.setQueryData(['schedule-status', 'default'], { upcoming: [failed], recent: [], hasAnyPost: true });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { useRetrySlotMutation } = await import('@/lib/api-slot-retry');
    const { result } = renderHook(() => useRetrySlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(
      (client.getQueryData(['schedule-status', 'default']) as { upcoming: Array<{ status: string; error: string | null }> }).upcoming[0],
    ).toMatchObject({ status: 'ready', error: null });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-status'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['post-detail', 'slot-1'] });
  });

  it.each([
    ['the server message', { success: false, error: 'slot is not failed' }, 'slot is not failed'],
    ['a fallback message', { success: true }, 'Failed to retry slot'],
  ])('rejects a 200 reply that did not retry with %s', async (_label, body, message) => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(body));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { useRetrySlotMutation } = await import('@/lib/api-slot-retry');
    const { result } = renderHook(() => useRetrySlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(result.current.error?.message).toBe(message);
  });

  it('keeps the slot ready when the reply names a status the client does not know', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, status: 'mystery' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['post-detail', 'slot-1'], { slot: { id: 'slot-1', status: 'failed' } });
    const { useRetrySlotMutation } = await import('@/lib/api-slot-retry');
    const { result } = renderHook(() => useRetrySlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(client.getQueryData<{ slot: { status: string } }>(['post-detail', 'slot-1'])?.slot.status).toBe('ready');
  });

  it('refetches a parked post at once after a manual retry and polls it every 15 seconds again', async () => {
    const detail = (status: string, retry: string | null): Response =>
      jsonResponse({ success: true, slot: { id: 'slot-1', status, retry }, schedule: { id: 's1' } });
    let retried = false;
    const requests: string[] = [];
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const method = init?.method ?? 'GET';
      requests.push(method);
      if (method === 'POST') {
        retried = true;
        return jsonResponse({ success: true, status: 'ready' });
      }
      return retried ? detail('publishing', null) : detail('publishing', 'available');
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { useRetrySlotMutation } = await import('@/lib/api-slot-retry');
    const { usePostDetailQuery } = await import('@/lib/api');
    const { result } = renderHook(() => ({ post: usePostDetailQuery('slot-1'), retry: useRetrySlotMutation() }), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(postDetailPollInterval(result.current.post.data)).toBe(PARKED_RETRY_POLL_INTERVAL_MS));

    result.current.retry.mutate('slot-1');

    await waitFor(() => expect(requests).toEqual(['GET', 'POST', 'GET']));
    await waitFor(() => expect(postDetailPollInterval(result.current.post.data)).toBe(PUBLISHING_POLL_INTERVAL_MS));
  });
});
