import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  usePersonaPersonalityVersionsQuery,
  useRollbackPersonaPersonalityMutation,
} from '../persona-personality-versions-api';
import type { PersonaPersonalityState } from '../persona-personality-api';
import { HttpStatusError } from '../errors';
import type { PersonaPersonalityVersion } from '../contracts/persona-personality';

function makeClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => data } as unknown as Response;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function version(number: number, markdown: string): PersonaPersonalityVersion {
  return {
    version: number,
    author: 'owner',
    reason: null,
    evidencePostIds: null,
    restoredFrom: null,
    createdAt: '2026-12-20T10:00:00.000Z',
    markdown,
  };
}

const STATE_KEY = ['persona-personality', 'p1'];
const VERSIONS_KEY = ['persona-personality-versions', 'p1'];
const CURRENT: PersonaPersonalityState = { markdown: '# Personality\n\n## Tone\n\nbold\n', updatedAt: '2026-12-20T10:00:00.000Z', version: 3 };

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('usePersonaPersonalityVersionsQuery', () => {
  it('loads the first page without a before cursor, then pages by nextBefore', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ success: true, versions: [version(3, 'three')], nextBefore: 3 }))
      .mockResolvedValueOnce(jsonResponse({ success: true, versions: [version(2, 'two'), version(1, 'one')], nextBefore: null }));
    const { result } = renderHook(() => usePersonaPersonalityVersionsQuery('p1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetch).toHaveBeenCalledWith('/api/persona/personality/versions?personaId=p1');
    expect(result.current.data?.pages).toEqual([{ versions: [version(3, 'three')], nextBefore: 3 }]);
    expect(result.current.hasNextPage).toBe(true);

    await act(async () => { await result.current.fetchNextPage(); });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(fetch).toHaveBeenLastCalledWith('/api/persona/personality/versions?personaId=p1&before=3');
    expect(result.current.data?.pages).toEqual([
      { versions: [version(3, 'three')], nextBefore: 3 },
      { versions: [version(2, 'two'), version(1, 'one')], nextBefore: null },
    ]);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('stays idle without a persona', () => {
    const { result } = renderHook(() => usePersonaPersonalityVersionsQuery(null), {
      wrapper: wrapperFor(makeClient()),
    });
    expect(result.current.fetchStatus).toBe('idle');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('throws a status error with the exact message on a non-2xx answer', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'secret detail' }, 403));
    const { result } = renderHook(() => usePersonaPersonalityVersionsQuery('p1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(HttpStatusError);
    expect(result.current.error?.message).toBe('Persona personality history request failed with status 403');
    expect((result.current.error as HttpStatusError).status).toBe(403);
  });

  it('throws on an unexpected payload and on a non-JSON body', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true, versions: [{ version: 0 }], nextBefore: null }));
    const bad = renderHook(() => usePersonaPersonalityVersionsQuery('p1'), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(bad.result.current.isError).toBe(true));
    expect(bad.result.current.error?.message).toBe('Persona personality history request returned an unexpected payload.');

    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => { throw new Error('not json'); },
    } as unknown as Response);
    const html = renderHook(() => usePersonaPersonalityVersionsQuery('p1'), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(html.result.current.isError).toBe(true));
    expect(html.result.current.error?.message).toBe('Persona personality history request returned an unexpected payload.');
  });
});

describe('useRollbackPersonaPersonalityMutation', () => {
  it('shows the target markdown optimistically, then stores the saved state and refreshes history', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementation(() => pending.promise);
    const client = makeClient();
    client.setQueryData(STATE_KEY, CURRENT);
    const cancel = vi.spyOn(client, 'cancelQueries');
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRollbackPersonaPersonalityMutation('p1'), {
      wrapper: wrapperFor(client),
    });

    const target = version(2, '# Personality\n\n## Tone\n\ncalm\n');
    let mutation!: Promise<unknown>;
    act(() => { mutation = result.current.mutateAsync(target); });
    await waitFor(() =>
      expect(client.getQueryData<PersonaPersonalityState>(STATE_KEY)).toEqual({
        markdown: target.markdown,
        updatedAt: CURRENT.updatedAt,
        version: 3,
      }),
    );
    expect(cancel).toHaveBeenCalledWith({ queryKey: STATE_KEY });
    expect(fetch).toHaveBeenCalledWith('/api/persona/personality/rollback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ personaId: 'p1', version: 2 }),
    });

    pending.resolve(jsonResponse({
      success: true,
      personalityMarkdown: target.markdown,
      personalityUpdatedAt: '2026-12-21T12:00:00.000Z',
      version: 4,
      restoredFrom: 2,
    }));
    const settled = await act(async () => mutation);
    expect(client.getQueryData<PersonaPersonalityState>(STATE_KEY)).toEqual({
      markdown: target.markdown,
      updatedAt: '2026-12-21T12:00:00.000Z',
      version: 4,
    });
    expect(settled).toEqual({
      state: { markdown: target.markdown, updatedAt: '2026-12-21T12:00:00.000Z', version: 4 },
      rollback: { version: 4, restoredFrom: 2 },
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: VERSIONS_KEY }));
  });

  it('restores the snapshot and invalidates the personality on failure', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'secret detail' }, 409));
    const client = makeClient();
    client.setQueryData(STATE_KEY, CURRENT);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRollbackPersonaPersonalityMutation('p1'), {
      wrapper: wrapperFor(client),
    });
    const failure = await result.current.mutateAsync(version(2, 'calm')).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HttpStatusError);
    expect((failure as HttpStatusError).message).toBe('Persona personality rollback failed with status 409');
    expect((failure as HttpStatusError).status).toBe(409);
    expect(client.getQueryData<PersonaPersonalityState>(STATE_KEY)).toEqual(CURRENT);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: STATE_KEY });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: VERSIONS_KEY });
  });

  it('fails cleanly with no cached personality to restore', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'gone' }, 404));
    const client = makeClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRollbackPersonaPersonalityMutation('p1'), {
      wrapper: wrapperFor(client),
    });
    await expect(result.current.mutateAsync(version(2, 'calm'))).rejects.toThrow(
      'Persona personality rollback failed with status 404',
    );
    expect(client.getQueryData(STATE_KEY)).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: STATE_KEY });
  });

  it('throws on an unexpected payload', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({
      success: true,
      personalityMarkdown: 'calm',
      personalityUpdatedAt: null,
      version: 4,
      restoredFrom: 2,
    }));
    const { result } = renderHook(() => useRollbackPersonaPersonalityMutation('p1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await expect(result.current.mutateAsync(version(2, 'calm'))).rejects.toThrow(
      'Persona personality rollback returned an unexpected payload.',
    );
  });

  it('refuses to roll back without a persona and never fetches', async () => {
    const { result } = renderHook(() => useRollbackPersonaPersonalityMutation(null), {
      wrapper: wrapperFor(makeClient()),
    });
    await expect(result.current.mutateAsync(version(2, 'calm'))).rejects.toThrow('personaId is required.');
    expect(fetch).not.toHaveBeenCalled();
  });
});
