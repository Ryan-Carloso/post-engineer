import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { deleteSlot, updateSlotTitle, useDeleteSlotMutation, useUpdateSlotMutation } from '@/lib/api-slot-mutations';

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

type SlotLike = { id: string; title?: string; description?: string; status?: string };

function seedSlot(client: QueryClient): { slot: SlotLike } {
  const detail = { slot: { id: 's1', title: 'Old title', description: 'Old text', status: 'scheduled' } };
  client.setQueryData(['post-detail', 's1'], detail);
  client.setQueryData(['schedule-status'], { upcoming: [detail.slot], recent: [], hasAnyPost: true });
  return detail;
}

function statusUpcoming(client: QueryClient): SlotLike[] {
  return client.getQueryData<{ upcoming: SlotLike[] }>(['schedule-status'])?.upcoming ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
});

describe('updateSlotTitle', () => {
  it('returns the title the server answered with', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true, title: 'Server title' }));
    await expect(updateSlotTitle('s1', 'Local title')).resolves.toBe('Server title');
    expect(fetch).toHaveBeenCalledWith('/api/schedule/slots/s1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Local title' }),
    });
  });

  it('falls back to the submitted title when the server omits it', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true }));
    await expect(updateSlotTitle('s1', 'Local title')).resolves.toBe('Local title');
  });

  it('throws the server error when the answer is a failure value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false, error: 'slot is frozen' }));
    await expect(updateSlotTitle('s1', 'Local title')).rejects.toThrow('slot is frozen');
  });

  it('throws the generic message when the failure carries no error', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }));
    await expect(updateSlotTitle('s1', 'Local title')).rejects.toThrow('Failed to update slot');
  });

  it('throws on a non-ok response', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'boom' }, false, 500));
    await expect(updateSlotTitle('s1', 'Local title')).rejects.toMatchObject({ status: 500, message: 'boom' });
  });

  it('throws the generic message when the body is not an object', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(null));
    await expect(updateSlotTitle('s1', 'Local title')).rejects.toThrow('Failed to update slot');
  });
});

describe('deleteSlot', () => {
  it('resolves when the server confirms the deletion', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true }));
    await expect(deleteSlot('s1')).resolves.toBeUndefined();
  });

  it('throws the server error on a failure value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false, error: 'still live' }));
    await expect(deleteSlot('s1')).rejects.toThrow('still live');
  });

  it('throws the generic message when the failure carries no error', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: false }));
    await expect(deleteSlot('s1')).rejects.toThrow('Failed to delete slot');
  });

  it('throws on a non-ok response', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ error: 'boom' }, false, 409));
    await expect(deleteSlot('s1')).rejects.toMatchObject({ status: 409, message: 'boom' });
  });

  it('throws the generic message when the body is not an object', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(null));
    await expect(deleteSlot('s1')).rejects.toThrow('Failed to delete slot');
  });

  it('falls back to the generic message on a non-ok response without an error field', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({}, false, 409));
    await expect(deleteSlot('s1')).rejects.toMatchObject({ status: 409, message: 'Failed to delete slot' });
  });

  it('deletes by the encoded slot id', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ success: true }));
    await expect(deleteSlot('a/b')).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith('/api/schedule/slots/a%2Fb', { method: 'DELETE' });
  });
});

describe('useUpdateSlotMutation', () => {
  it('patches only the title optimistically and invalidates both queries on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    seedSlot(client);
    const { result } = renderHook(() => useUpdateSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slotId: 's1', title: 'New title' });
    await waitFor(() => {
      const detail = client.getQueryData<{ slot: SlotLike }>(['post-detail', 's1']);
      expect(detail?.slot.title).toBe('New title');
      expect(detail?.slot.description).toBe('Old text');
    });
    expect(statusUpcoming(client)[0]).toMatchObject({ title: 'New title', description: 'Old text' });
    expect(fetch).toHaveBeenCalledWith('/api/schedule/slots/s1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'New title' }),
    });

    pending.resolve(jsonResponse({ success: true, title: 'New title' }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-status'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['post-detail', 's1'] });
  });

  it('patches only the description and restores everything on failure', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const seeded = seedSlot(client);
    const { result } = renderHook(() => useUpdateSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slotId: 's1', description: 'New text' });
    await waitFor(() => {
      const detail = client.getQueryData<{ slot: SlotLike }>(['post-detail', 's1']);
      expect(detail?.slot.description).toBe('New text');
      expect(detail?.slot.title).toBe('Old title');
    });
    expect(statusUpcoming(client)[0]?.description).toBe('New text');
    expect(statusUpcoming(client)[0]?.title).toBe('Old title');

    pending.resolve(jsonResponse({ success: false, error: 'nope' }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(['post-detail', 's1'])).toEqual(seeded);
    expect(client.getQueryData(['schedule-status'])).toEqual({
      upcoming: [seeded.slot],
      recent: [],
      hasAnyPost: true,
    });
  });
});

describe('useDeleteSlotMutation', () => {
  it('removes the slot from lists immediately and invalidates on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    seedSlot(client);
    const { result } = renderHook(() => useDeleteSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('s1');
    await waitFor(() => expect(statusUpcoming(client)).toEqual([]));

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-status'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['post-detail', 's1'], refetchType: 'none' });
  });

  it('restores the detail and the lists when the delete fails', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const seeded = seedSlot(client);
    const { result } = renderHook(() => useDeleteSlotMutation(), { wrapper: wrapper(client) });

    result.current.mutate('s1');
    await waitFor(() => expect(statusUpcoming(client)).toEqual([]));

    pending.resolve(jsonResponse({ success: false, error: 'still live' }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(['post-detail', 's1'])).toEqual(seeded);
    expect(client.getQueryData(['schedule-status'])).toEqual({
      upcoming: [seeded.slot],
      recent: [],
      hasAnyPost: true,
    });
  });
});
