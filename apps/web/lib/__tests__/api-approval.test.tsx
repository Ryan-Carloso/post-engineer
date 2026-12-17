import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => data,
  } as unknown as Response;
}

describe('approveSlot / rejectSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('POSTs to the approve route and returns the new status', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, status: 'ready' }));
    const { approveSlot } = await import('@/lib/api-approval');

    const status = await approveSlot('slot-1');

    expect(status).toBe('ready');
    expect(fetch).toHaveBeenCalledWith(
      '/api/schedule/slots/slot-1/approve',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('POSTs to the reject route and returns cancelled', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, status: 'cancelled' }));
    const { rejectSlot } = await import('@/lib/api-approval');

    const status = await rejectSlot('slot-1');

    expect(status).toBe('cancelled');
    expect(fetch).toHaveBeenCalledWith(
      '/api/schedule/slots/slot-1/reject',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('throws the server message on a 409 double-approve', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ success: false, error: 'Only an awaiting-approval slot can be approved.' }, false, 409),
    );
    const { approveSlot } = await import('@/lib/api-approval');

    await expect(approveSlot('slot-1')).rejects.toThrow('Only an awaiting-approval slot can be approved.');
  });

  it('throws a clean error (not parse noise) on a non-JSON error body', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('<html><body>Bad Gateway</body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      }),
    );
    const { rejectSlot } = await import('@/lib/api-approval');

    await expect(rejectSlot('slot-1')).rejects.toThrow('Failed to reject slot');
  });

  it('throws when a 200 answer reports success false', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }));
    const { approveSlot } = await import('@/lib/api-approval');

    await expect(approveSlot('slot-1')).rejects.toThrow('Failed to approve slot');
  });
});

describe('useApproveSlotMutation / useRejectSlotMutation', () => {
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

  it('optimistically approves the slot and rolls back when the request fails', async () => {
    let rejectFetch: (error: Error) => void = (_error: Error) => undefined;
    vi.mocked(fetch).mockImplementationOnce(
      () => new Promise<Response>((_resolve, reject) => {
        rejectFetch = reject;
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const slot = { id: 'slot-1', scheduleId: 's1', slotAt: '2030-06-01T10:00:00.000Z', status: 'awaiting_approval', title: 'T' };
    client.setQueryData(['schedule-status', '200'], {
      upcoming: [slot],
      recent: [],
      hasAnyPost: true,
      awaitingCount: 1,
    });
    client.setQueryData(['schedule-range', '2030-06', 'from', 'to'], { slots: [slot], truncated: false });
    client.setQueryData(['post-detail', 'slot-1'], { slot: { ...slot, firstComment: null }, schedule: { id: 's1' } });
    const { useApproveSlotMutation } = await import('@/lib/api-approval');
    const { result } = renderHook(() => useApproveSlotMutation(), { wrapper: wrapper(client) });

    act(() => {
      result.current.mutate('slot-1');
    });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(
      (client.getQueryData(['schedule-status', '200']) as { upcoming: Array<{ status: string }> }).upcoming[0]?.status,
    ).toBe('ready'));
    expect(
      (client.getQueryData(['schedule-status', '200']) as { awaitingCount: number }).awaitingCount,
    ).toBe(0);
    expect(
      (client.getQueryData(['schedule-range', '2030-06', 'from', 'to']) as { slots: Array<{ status: string }> }).slots[0]?.status,
    ).toBe('ready');
    expect(
      (client.getQueryData(['post-detail', 'slot-1']) as { slot: { status: string } }).slot.status,
    ).toBe('ready');

    rejectFetch(new Error('network down'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(
      (client.getQueryData(['schedule-status', '200']) as { upcoming: Array<{ status: string }> }).upcoming[0]?.status,
    ).toBe('awaiting_approval');
    expect(
      (client.getQueryData(['schedule-status', '200']) as { awaitingCount: number }).awaitingCount,
    ).toBe(1);
    expect(
      (client.getQueryData(['post-detail', 'slot-1']) as { slot: { status: string } }).slot.status,
    ).toBe('awaiting_approval');
  });

  it('invalidates the status, range and post-detail queries after an approve', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, status: 'ready' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { useApproveSlotMutation } = await import('@/lib/api-approval');
    const { result } = renderHook(() => useApproveSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-status'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['post-detail', 'slot-1'] });
  });

  it('flips the post-detail status optimistically and keeps it after success', async () => {
    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['post-detail', 'slot-1'], { slot: { id: 'slot-1', status: 'awaiting_approval' } });
    client.setQueryData(['schedule-status', 'default'], {
      upcoming: [{ id: 'slot-1', status: 'awaiting_approval' }],
      recent: [],
      hasAnyPost: true,
    });
    const { useApproveSlotMutation } = await import('@/lib/api-approval');
    const { result } = renderHook(() => useApproveSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() =>
      expect(client.getQueryData<{ slot: { status: string } }>(['post-detail', 'slot-1'])?.slot.status).toBe('ready'),
    );
    expect(
      client.getQueryData<{ upcoming: Array<{ id: string; status: string }> }>(['schedule-status', 'default'])?.upcoming,
    ).toEqual([{ id: 'slot-1', status: 'ready' }]);

    resolveFetch(jsonResponse({ success: true, status: 'ready' }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('restores the post-detail snapshot when the approve fails', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ success: false, error: 'Only an awaiting-approval slot can be approved.' }, false, 409),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const seeded = { slot: { status: 'awaiting_approval' } };
    client.setQueryData(['post-detail', 'slot-1'], seeded);
    const { useApproveSlotMutation } = await import('@/lib/api-approval');
    const { result } = renderHook(() => useApproveSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(client.getQueryData(['post-detail', 'slot-1'])).toEqual(seeded);
  });

  it('invalidates the status, range and post-detail queries after a reject', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, status: 'cancelled' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { useRejectSlotMutation } = await import('@/lib/api-approval');
    const { result } = renderHook(() => useRejectSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-status'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['post-detail', 'slot-1'] });
  });

  it('flips the status to cancelled optimistically on reject', async () => {
    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['post-detail', 'slot-1'], { slot: { id: 'slot-1', status: 'awaiting_approval' } });
    client.setQueryData(['schedule-status', 'default'], {
      upcoming: [{ id: 'slot-1', status: 'awaiting_approval' }],
      recent: [],
      hasAnyPost: true,
      awaitingCount: 1,
    });
    const { useRejectSlotMutation } = await import('@/lib/api-approval');
    const { result } = renderHook(() => useRejectSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('slot-1');
    await waitFor(() =>
      expect(client.getQueryData<{ slot: { status: string } }>(['post-detail', 'slot-1'])?.slot.status).toBe('cancelled'),
    );
    expect(client.getQueryData(['schedule-status', 'default'])).toMatchObject({ upcoming: [], awaitingCount: 0 });

    resolveFetch(jsonResponse({ success: true, status: 'cancelled' }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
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
    const { useRetrySlotMutation, RETRY_SLOT_MUTATION_KEY } = await import('@/lib/api-approval');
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
    const { useRetrySlotMutation } = await import('@/lib/api-approval');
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
    const { useRetrySlotMutation } = await import('@/lib/api-approval');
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
});
