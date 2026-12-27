import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useDismissAttentionMutation } from '../api-attention-dismiss';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => data } as unknown as Response;
}

function wrapper(client: QueryClient): (props: { children: ReactNode }) => ReactNode {
  function HookProviders({ children }: { children: ReactNode }): ReactNode {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return HookProviders;
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const { result } = renderHook(() => useDismissAttentionMutation(), { wrapper: wrapper(client) });
  return { client, invalidate, result };
}

const LEGS = [
  { provider: 'youtube', accountId: 'a', code: 'upload_limit' },
  { provider: 'slot', accountId: '', code: 'slot_failed' },
];

describe('useDismissAttentionMutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('posts every leg of the slot to its dismiss-attention route, in order', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true }));
    const { result } = setup();

    result.current.mutate({ slotId: 'slot 1', legs: LEGS });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/schedule/slots/slot%201/dismiss-attention', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(LEGS[0]),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/schedule/slots/slot%201/dismiss-attention', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(LEGS[1]),
    });
  });

  it('invalidates the schedule range once the mutation settles', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true }));
    const { invalidate, result } = setup();

    result.current.mutate({ slotId: 'slot-1', legs: [LEGS[0]] });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
  });

  it('surfaces the server error of a refused dismissal', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'Slot not found.' }, false, 404));
    const { result } = setup();

    result.current.mutate({ slotId: 'slot-1', legs: [LEGS[0]] });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Slot not found.');
  });

  it('falls back to a fixed message when a refused dismissal carries no error text', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({}, false, 500));
    const { result } = setup();

    result.current.mutate({ slotId: 'slot-1', legs: [LEGS[0]] });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Failed to mark as handled');
  });

  it('fails when a 200 answer does not confirm success', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'Nope.' }));
    const { result } = setup();

    result.current.mutate({ slotId: 'slot-1', legs: [LEGS[0]] });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Nope.');
  });

  it('fails with the fixed message when a 200 answer has no body at all', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 200, json: async () => { throw new Error('bad'); } } as unknown as Response);
    const { result } = setup();

    result.current.mutate({ slotId: 'slot-1', legs: [LEGS[0]] });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Failed to mark as handled');
  });
});
