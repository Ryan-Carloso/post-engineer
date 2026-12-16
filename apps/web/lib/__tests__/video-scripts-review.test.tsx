import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { VideoScript } from '@/lib/contracts/video-scripts';
import { useReviewScriptMutation } from '@/lib/video-scripts-client';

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

function script(id: string): VideoScript {
  return {
    id,
    personaId: 'p1',
    promptVersionId: null,
    title: `Title ${id}`,
    hook: 'Hook',
    body: 'Body',
    scene: { lighting: 'soft_daylight', framing: 'waist_up' },
    sources: [{ url: 'https://news.example.com/sleep', title: 'Sleep trial', excerpt: 'adults who slept seven hours reported' }],
    sourcesVerifiedAt: '2026-01-01T00:00:00.000Z',
    status: 'draft',
    reviewNote: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    reviewedAt: null,
    claimedAt: null,
  };
}

const SCRIPT_1 = script('s1');
const SCRIPT_2 = script('s2');
const KEY_A = ['video-scripts', 'draft', null];
const KEY_B = ['video-scripts', 'draft', 'p1'];

function seed(client: QueryClient): void {
  client.setQueryData(KEY_A, { scripts: [SCRIPT_1, SCRIPT_2], truncated: false });
  client.setQueryData(KEY_B, { scripts: [SCRIPT_1, SCRIPT_2], truncated: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn());
});

describe('useReviewScriptMutation', () => {
  it('removes the reviewed script from every draft list and invalidates on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    seed(client);
    const { result } = renderHook(() => useReviewScriptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 's1', decision: 'approve', note: null });
    await waitFor(() => {
      expect(client.getQueryData<{ scripts: VideoScript[] }>(KEY_A)?.scripts).toEqual([SCRIPT_2]);
      expect(client.getQueryData<{ scripts: VideoScript[] }>(KEY_B)?.scripts).toEqual([SCRIPT_2]);
    });
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ decision: 'approve' }));

    pending.resolve(jsonResponse({ success: true, script: SCRIPT_1 }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['video-scripts', 'draft'] });
  });

  it('keeps the removal and invalidates when the script state conflicted', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'SCRIPT_STATE_CONFLICT', error: 'gone' }, false, 409));
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    seed(client);
    const { result } = renderHook(() => useReviewScriptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 's2', decision: 'reject', note: 'weak hook' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ decision: 'reject', note: 'weak hook' }));
    expect(client.getQueryData<{ scripts: VideoScript[] }>(KEY_A)?.scripts).toEqual([SCRIPT_1]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['video-scripts', 'draft'] });
  });

  it('restores every draft list on any other failure value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'OTHER', error: 'nope' }, false, 500));
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    seed(client);
    const { result } = renderHook(() => useReviewScriptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 's1', decision: 'approve', note: null });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(KEY_A)).toEqual({ scripts: [SCRIPT_1, SCRIPT_2], truncated: false });
    expect(client.getQueryData(KEY_B)).toEqual({ scripts: [SCRIPT_1, SCRIPT_2], truncated: true });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['video-scripts', 'draft'] });
  });

  it('restores the lists when the request itself fails', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    const client = newClient();
    seed(client);
    const { result } = renderHook(() => useReviewScriptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 's1', decision: 'approve', note: null });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(KEY_A)).toEqual({ scripts: [SCRIPT_1, SCRIPT_2], truncated: false });
  });
});
