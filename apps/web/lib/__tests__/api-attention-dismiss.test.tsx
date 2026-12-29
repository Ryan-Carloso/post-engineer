import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useDismissAttentionMutation } from '../api-attention-dismiss';
import type { AttentionDismissal } from '../schedule-status';
import type { ScheduleRange } from '../schedule-range';

function jsonResponse(data: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => data } as unknown as Response;
}

function wrapper(client: QueryClient): (props: { children: ReactNode }) => ReactNode {
  function HookProviders({ children }: { children: ReactNode }): ReactNode {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return HookProviders;
}

function setup(clientDefaults = true) {
  const client = new QueryClient(
    clientDefaults ? { defaultOptions: { queries: { retry: false }, mutations: { retry: false } } } : {},
  );
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const { result } = renderHook(() => useDismissAttentionMutation(), { wrapper: wrapper(client) });
  return { client, invalidate, result };
}

const RANGE_KEY = ['schedule-range', 'home-test', 'from', 'to', true] as const;

function seedRange(client: QueryClient): void {
  const range: ScheduleRange = { slots: [], truncated: false, dismissals: [], mutes: [] };
  client.setQueryData(RANGE_KEY, range);
}

const ITEMS: AttentionDismissal[] = [
  { slotId: 'slot-1', provider: 'youtube', accountId: 'a', code: 'upload_limit' },
  { slotId: 'slot-1', provider: 'slot', accountId: '', code: 'slot_failed' },
];

const BULK_ITEMS: AttentionDismissal[] = [
  ...ITEMS,
  { slotId: 'slot-2', provider: 'bluesky', accountId: 'b', code: 'retries_exhausted' },
];

describe('useDismissAttentionMutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('sends exactly ONE batch request for every leg of a multi-leg slot', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true }));
    const { result } = setup();

    result.current.mutate(ITEMS);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/api/schedule/attention/dismiss-batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: ITEMS }),
    });
  });

  it('sends exactly ONE batch request for a bulk dismiss across many slots', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true }));
    const { result } = setup();

    result.current.mutate(BULK_ITEMS);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/api/schedule/attention/dismiss-batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: BULK_ITEMS }),
    });
  });

  it('never retries a failed dismissal automatically', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'Too many requests.' }, false, 429));
    const { result } = setup(false);

    result.current.mutate(ITEMS);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('adds the dismissals to the schedule-range cache before the request resolves', async () => {
    let resolveFetch!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((resolve) => { resolveFetch = resolve; }));
    const { client, result } = setup();
    seedRange(client);

    act(() => { result.current.mutate(ITEMS); });

    await waitFor(() => {
      expect((client.getQueryData(RANGE_KEY) as ScheduleRange).dismissals).toEqual(ITEMS);
    });
    resolveFetch(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('rolls the schedule-range cache back when the request fails', async () => {
    let rejectFetch!: (error: Error) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((_resolve, reject) => { rejectFetch = reject; }));
    const { client, result } = setup();
    seedRange(client);

    act(() => { result.current.mutate(ITEMS); });
    await waitFor(() => {
      expect((client.getQueryData(RANGE_KEY) as ScheduleRange).dismissals).toEqual(ITEMS);
    });
    act(() => { rejectFetch(new Error('network down')); });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((client.getQueryData(RANGE_KEY) as ScheduleRange).dismissals).toEqual([]);
  });

  it('invalidates the schedule range once the mutation settles', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true }));
    const { invalidate, result } = setup();

    result.current.mutate(ITEMS);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['schedule-range'] });
  });

  it('surfaces the server error of a refused dismissal', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'Slot not found.' }, false, 404));
    const { result } = setup();

    result.current.mutate(ITEMS);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Slot not found.');
  });

  it('falls back to a fixed message when a refused dismissal carries no error text', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({}, false, 500));
    const { result } = setup();

    result.current.mutate(ITEMS);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Failed to mark as handled');
  });

  it('fails when a 200 answer does not confirm success', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'Nope.' }));
    const { result } = setup();

    result.current.mutate(ITEMS);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Nope.');
  });

  it('fails with the fixed message when a 200 answer has no body at all', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 200, json: async () => { throw new Error('bad'); } } as unknown as Response);
    const { result } = setup();

    result.current.mutate(ITEMS);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Failed to mark as handled');
  });
});
