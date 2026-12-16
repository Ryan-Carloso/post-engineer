import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => data,
  } as unknown as Response;
}

describe('rescheduleSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('PATCHes /api/schedule/slots/:id with the new slotAt', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ success: true, slotAt: '2026-11-13T10:00:00.000Z' }),
    );
    const { rescheduleSlot } = await import('@/lib/api-slot-reschedule');
    const slotAt = await rescheduleSlot('slot-1', '2026-11-13T10:00:00.000Z');
    expect(slotAt).toBe('2026-11-13T10:00:00.000Z');
    expect(fetch).toHaveBeenCalledWith(
      '/api/schedule/slots/slot-1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ slotAt: '2026-11-13T10:00:00.000Z' }),
      }),
    );
  });

  it('throws on failure', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ success: false, error: 'An ASAP post has no scheduled time to move.' }, false, 409),
    );
    const { rescheduleSlot } = await import('@/lib/api-slot-reschedule');
    await expect(rescheduleSlot('slot-1', '2026-11-13T10:00:00.000Z')).rejects.toThrow(
      'An ASAP post has no scheduled time to move.',
    );
  });

  it('throws a clean error (not parse noise) on a non-JSON error body', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('<html><body>Bad Gateway</body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      }),
    );
    const { rescheduleSlot } = await import('@/lib/api-slot-reschedule');
    await expect(rescheduleSlot('slot-1', '2026-11-13T10:00:00.000Z')).rejects.toThrow(
      'Failed to reschedule slot',
    );
  });
});

describe('useRescheduleSlotMutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('moves the slot optimistically and rolls back on failure', async () => {
    let rejectFetch: (error: Error) => void = (_error: Error) => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((_resolve, reject) => {
      rejectFetch = reject;
    })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const original = '2026-11-13T10:00:00.000Z';
    const slot = { id: 'slot-1', scheduleId: 's1', slotAt: original, status: 'ready', title: 'T' };
    client.setQueryData(['schedule-status', 'default'], { upcoming: [slot], recent: [], hasAnyPost: true });
    const wrapper = ({ children }: { children: ReactNode }): ReactNode =>
      createElement(QueryClientProvider, { client }, children);
    const { useRescheduleSlotMutation } = await import('@/lib/api-slot-reschedule');
    const { result } = renderHook(() => useRescheduleSlotMutation(), { wrapper });

    act(() => {
      result.current.mutate({ slotId: 'slot-1', slotAt: '2026-11-14T10:00:00.000Z' });
    });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(
      (client.getQueryData(['schedule-status', 'default']) as { upcoming: Array<{ slotAt: string }> }).upcoming[0]?.slotAt,
    ).toBe('2026-11-14T10:00:00.000Z'));

    rejectFetch(new Error('network down'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(
      (client.getQueryData(['schedule-status', 'default']) as { upcoming: Array<{ slotAt: string }> }).upcoming[0]?.slotAt,
    ).toBe(original);
    vi.unstubAllGlobals();
  });

  it('stores the saved slotAt and invalidates slot queries on success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      jsonResponse({ success: true, slotAt: '2026-11-15T10:00:00.000Z' }),
    ));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const slot = { id: 'slot-1', scheduleId: 's1', slotAt: '2026-11-13T10:00:00.000Z', status: 'ready', title: 'T' };
    client.setQueryData(['schedule-status', 'default'], { upcoming: [slot], recent: [], hasAnyPost: true });
    client.setQueryData(['schedule-range', '2030-06', 'from', 'to'], { slots: [slot], truncated: false });
    client.setQueryData(['post-detail', 'slot-1'], { slot: { ...slot, firstComment: null }, schedule: { id: 's1' } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }): ReactNode =>
      createElement(QueryClientProvider, { client }, children);
    const { useRescheduleSlotMutation } = await import('@/lib/api-slot-reschedule');
    const { result } = renderHook(() => useRescheduleSlotMutation(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ slotId: 'slot-1', slotAt: '2026-11-14T10:00:00.000Z' });
    });
    expect(
      (client.getQueryData(['schedule-status', 'default']) as { upcoming: Array<{ slotAt: string }> }).upcoming[0]?.slotAt,
    ).toBe('2026-11-15T10:00:00.000Z');
    expect(
      (client.getQueryData(['post-detail', 'slot-1']) as { slot: { slotAt: string } }).slot.slotAt,
    ).toBe('2026-11-15T10:00:00.000Z');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-status'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['post-detail', 'slot-1'] });
    vi.unstubAllGlobals();
  });
});
