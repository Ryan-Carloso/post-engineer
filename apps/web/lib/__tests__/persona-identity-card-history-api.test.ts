import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  usePersonaIdentityCardQuery,
  usePersonaIdentityCardVersionsQuery,
  useRollbackPersonaIdentityCardMutation,
} from '../persona-identity-card-api';
import { HttpStatusError } from '../errors';
import { FIXTURE_CARD } from '@/test/identity-card-fixtures';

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

const VERSIONS = [
  { version: 3, card: FIXTURE_CARD, author: 'owner', restoredFrom: null, createdAt: '2026-12-20T10:00:00.000Z' },
  { version: 2, card: null, author: 'agent', restoredFrom: 1, createdAt: '2026-12-19T10:00:00.000Z' },
];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('usePersonaIdentityCardQuery', () => {
  it('loads the card for the persona', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true, identityCard: FIXTURE_CARD }));
    const { result } = renderHook(() => usePersonaIdentityCardQuery('p1'), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(FIXTURE_CARD);
    expect(fetch).toHaveBeenCalledWith('/api/persona/identity-card?personaId=p1');
  });

  it('stays idle and never fetches without a persona', async () => {
    const { result } = renderHook(() => usePersonaIdentityCardQuery(null), { wrapper: wrapperFor(makeClient()) });
    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.data).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('usePersonaIdentityCardVersionsQuery', () => {
  it('loads the history with an encoded persona id', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true, versions: VERSIONS }));
    const { result } = renderHook(() => usePersonaIdentityCardVersionsQuery('p 1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(VERSIONS);
    expect(fetch).toHaveBeenCalledWith('/api/persona/identity-card/versions?personaId=p%201');
  });

  it('stays idle without a persona', () => {
    const { result } = renderHook(() => usePersonaIdentityCardVersionsQuery(null), {
      wrapper: wrapperFor(makeClient()),
    });
    expect(result.current.fetchStatus).toBe('idle');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('throws a status error with the exact message on a non-2xx answer', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'secret detail' }, 403));
    const { result } = renderHook(() => usePersonaIdentityCardVersionsQuery('p1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(HttpStatusError);
    expect(result.current.error?.message).toBe('Identity card history request failed with status 403');
    expect((result.current.error as HttpStatusError).status).toBe(403);
  });

  it('throws on an unexpected payload and on a non-JSON body', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true, versions: [{ version: 0 }] }));
    const bad = renderHook(() => usePersonaIdentityCardVersionsQuery('p1'), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(bad.result.current.isError).toBe(true));
    expect(bad.result.current.error?.message).toBe('Identity card history request returned an unexpected payload.');

    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => { throw new Error('not json'); },
    } as unknown as Response);
    const html = renderHook(() => usePersonaIdentityCardVersionsQuery('p1'), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(html.result.current.isError).toBe(true));
    expect(html.result.current.error?.message).toBe('Identity card history request returned an unexpected payload.');
  });
});

describe('useRollbackPersonaIdentityCardMutation', () => {
  it('posts the rollback and invalidates the card and history queries', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ success: true, identityCard: FIXTURE_CARD, version: 4, restoredFrom: 2 }),
    );
    const client = makeClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRollbackPersonaIdentityCardMutation('p1'), {
      wrapper: wrapperFor(client),
    });
    await expect(result.current.mutateAsync(2)).resolves.toEqual({ identityCard: FIXTURE_CARD, version: 4, restoredFrom: 2 });
    expect(fetch).toHaveBeenCalledWith('/api/persona/identity-card/rollback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ personaId: 'p1', version: 2 }),
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['persona-identity-card', 'p1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['persona-identity-card-versions', 'p1'] });
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it('returns a null card when the restored version cleared it', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ success: true, identityCard: null, version: 5, restoredFrom: 3 }),
    );
    const { result } = renderHook(() => useRollbackPersonaIdentityCardMutation('p1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await expect(result.current.mutateAsync(3)).resolves.toEqual({ identityCard: null, version: 5, restoredFrom: 3 });
  });

  it('returns a null version when the rollback history write was not recorded', async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ success: true, identityCard: FIXTURE_CARD, version: null, restoredFrom: 2 }),
    );
    const { result } = renderHook(() => useRollbackPersonaIdentityCardMutation('p1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await expect(result.current.mutateAsync(2)).resolves.toEqual({ identityCard: FIXTURE_CARD, version: null, restoredFrom: 2 });
  });

  it('throws a status error and invalidates nothing on failure', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: false, error: 'secret detail' }, 404));
    const client = makeClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRollbackPersonaIdentityCardMutation('p1'), {
      wrapper: wrapperFor(client),
    });
    const failure = await result.current.mutateAsync(99).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HttpStatusError);
    expect((failure as HttpStatusError).message).toBe('Identity card rollback failed with status 404');
    expect((failure as HttpStatusError).status).toBe(404);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('throws on an unexpected payload', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ success: true, identityCard: FIXTURE_CARD, version: 0, restoredFrom: 2 }));
    const { result } = renderHook(() => useRollbackPersonaIdentityCardMutation('p1'), {
      wrapper: wrapperFor(makeClient()),
    });
    await expect(result.current.mutateAsync(2)).rejects.toThrow('Identity card rollback returned an unexpected payload.');
  });

  it('refuses to roll back without a persona and never fetches', async () => {
    const { result } = renderHook(() => useRollbackPersonaIdentityCardMutation(null), {
      wrapper: wrapperFor(makeClient()),
    });
    await expect(result.current.mutateAsync(2)).rejects.toThrow('personaId is required.');
    expect(fetch).not.toHaveBeenCalled();
  });
});
