import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { fetchDraftScripts, reviewScript, useReviewScriptMutation, type DraftScripts } from '../video-scripts-client';

const DRAFT_KEY = ['video-scripts', 'draft', null] as const;

function wrapper(client: QueryClient): (props: { children: ReactNode }) => ReactNode {
  return function HookProviders({ children }: { children: ReactNode }): ReactNode {
    return createElement(QueryClientProvider, { client }, children);
  };
}

const SCRIPT = {
  id: 'script-1',
  personaId: 'persona-1',
  promptVersionId: null,
  title: 'Morning routine',
  hook: 'Nobody tells you this',
  body: 'Scene 1: kitchen.',
  scene: { outfit: { top: 'white linen shirt' }, lighting: 'soft_daylight', framing: 'waist_up' },
  sources: [{ url: 'https://news.example.com/sleep', title: 'Sleep trial', excerpt: 'adults who slept seven hours reported' }],
  sourcesVerifiedAt: new Date(Date.now() - 60_000).toISOString(),
  status: 'draft',
  reviewNote: null,
  createdAt: new Date(Date.now() - 120_000).toISOString(),
  reviewedAt: null,
  claimedAt: null,
};

const fetchMock = vi.fn();

function reply(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(logger.error).mockClear();
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('fetchDraftScripts', () => {
  it('reads the drafts', async () => {
    fetchMock.mockResolvedValue(reply(200, { success: true, scripts: [SCRIPT], truncated: false }));
    expect(await fetchDraftScripts()).toEqual({ scripts: [SCRIPT], truncated: false });
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts?status=draft');
  });

  it('throws on a non-2xx answer', async () => {
    fetchMock.mockResolvedValue(reply(500, { success: false }));
    await expect(fetchDraftScripts()).rejects.toThrow('Failed to load scripts');
  });

  it('throws on a proxy HTML body', async () => {
    fetchMock.mockResolvedValue(reply(200, '<html>bad gateway</html>'));
    await expect(fetchDraftScripts()).rejects.toThrow('Malformed scripts response');
  });
});

describe('reviewScript', () => {
  it('posts the decision with the note', async () => {
    fetchMock.mockResolvedValue(reply(200, { success: true, script: { ...SCRIPT, status: 'approved' } }));
    const result = await reviewScript('a/b', 'approve', 'ok');
    expect(result).toMatchObject({ success: true, script: { status: 'approved' } });
    expect(fetchMock).toHaveBeenCalledWith('/api/scripts/a%2Fb/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', note: 'ok' }),
    });
  });

  it('leaves the note out when there is none', async () => {
    fetchMock.mockResolvedValue(reply(200, { success: true, script: SCRIPT }));
    await reviewScript('s', 'reject', null);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ body: JSON.stringify({ decision: 'reject' }) });
  });

  it('returns the error code of a refused review and logs it', async () => {
    fetchMock.mockResolvedValue(reply(409, { success: false, code: 'SCRIPT_SOURCES_MISSING' }));
    expect(await reviewScript('s', 'approve', null)).toEqual({ success: false, status: 409, code: 'SCRIPT_SOURCES_MISSING' });
    expect(logger.error).toHaveBeenCalledWith('[api/scripts] review failed', expect.any(Error));
  });

  it('never throws on a transport error', async () => {
    const failure = new TypeError('Failed to fetch');
    fetchMock.mockRejectedValue(failure);
    expect(await reviewScript('s', 'approve', null)).toEqual({ success: false, status: 0, code: null });
    expect(logger.error).toHaveBeenCalledWith('[api/scripts] review request failed', failure);
  });

  it('treats an unreadable 200 body as a failure', async () => {
    fetchMock.mockResolvedValue(reply(200, '<html></html>'));
    expect(await reviewScript('s', 'approve', null)).toEqual({ success: false, status: 200, code: null });
    expect(logger.error).toHaveBeenCalledWith('[api/scripts] review returned an unreadable body', expect.anything());
  });
});

describe('useReviewScriptMutation optimistic update', () => {
  it('removes the script before the server answers', async () => {
    let resolveFetch!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(DRAFT_KEY, { scripts: [SCRIPT], truncated: false } as unknown as DraftScripts);
    const { result } = renderHook(() => useReviewScriptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 'script-1', decision: 'approve', note: null });
    await waitFor(() =>
      expect(client.getQueryData<DraftScripts>(DRAFT_KEY)?.scripts).toEqual([]),
    );

    resolveFetch(reply(200, { success: true, script: { ...SCRIPT, status: 'approved' } }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('restores the draft list when the review is refused as a value', async () => {
    fetchMock.mockResolvedValue(reply(409, { success: false, code: 'SCRIPT_SOURCES_MISSING' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const seeded = { scripts: [SCRIPT], truncated: false } as unknown as DraftScripts;
    client.setQueryData(DRAFT_KEY, seeded);
    const { result } = renderHook(() => useReviewScriptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ id: 'script-1', decision: 'approve', note: null });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(client.getQueryData(DRAFT_KEY)).toEqual(seeded);
  });
});
