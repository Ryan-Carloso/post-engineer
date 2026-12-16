import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { z } from 'zod';

import type { GetPromptVersionResponseSchema } from '@/lib/contracts/prompts';

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));

import {
  PromptVersionReadError,
  USER_PROMPTS_KEY,
  promptVersionQueryOptions,
  userPromptDetailKey,
  userPromptVersionKey,
  userPromptVersionsKey,
  useCreatePromptMutation,
  useRestorePromptVersionMutation,
  useUpdatePromptMutation,
} from '@/lib/use-user-prompts';

const PROMPT = {
  slug: 'my-prompt',
  title: 'T',
  source: 'own',
  visibility: 'private',
  verified: false,
  prompt: 'P',
  body: 'P',
  versionId: '44444444-4444-4444-8444-444444444444',
  version: 3,
};

function setup(): { client: QueryClient; invalidate: ReturnType<typeof vi.spyOn>; wrapper: (props: { children: ReactNode }) => ReactNode } {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  return {
    client,
    invalidate,
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('user prompt query keys', () => {
  it('keeps every key under the user-prompts root so one invalidation refreshes them all', () => {
    expect(userPromptDetailKey('a')).toEqual([...USER_PROMPTS_KEY, 'detail', 'a']);
    expect(userPromptVersionsKey('a')).toEqual([...USER_PROMPTS_KEY, 'versions', 'a']);
    expect(userPromptVersionKey('a', 2)).toEqual([...USER_PROMPTS_KEY, 'versions', 'a', 2]);
  });
});

describe('optimistic prompt rows', () => {
  const LISTING = {
    success: true,
    body: {
      prompts: [
        { slug: 'a', title: 'A', kind: 'general', source: 'own', visibility: 'private', verified: false },
      ],
    },
  };

  function cachedPrompts(client: QueryClient): Array<Record<string, unknown>> {
    const cached = client.getQueryData<{ body: { prompts: Array<Record<string, unknown>> } }>(USER_PROMPTS_KEY);
    if (cached === undefined) throw new Error('expected the optimistic listing in cache');
    return cached.body.prompts;
  }

  it('stamps the draft kind on the optimistic create row', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, prompt: PROMPT })));
    const { client, wrapper } = setup();
    client.setQueryData(USER_PROMPTS_KEY, structuredClone(LISTING));
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ title: 'New', prompt: 'P', kind: 'video', visibility: 'private' });
    });
    expect(cachedPrompts(client)[0]).toMatchObject({ title: 'New', kind: 'video' });
  });

  it('stamps the changed kind on the optimistic update row', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, prompt: PROMPT })));
    const { client, wrapper } = setup();
    client.setQueryData(USER_PROMPTS_KEY, structuredClone(LISTING));
    const { result } = renderHook(() => useUpdatePromptMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ slug: 'a', changes: { kind: 'script' } });
    });
    expect(cachedPrompts(client)[0]).toMatchObject({ slug: 'a', kind: 'script' });
  });
});

describe('kind-filtered optimistic cache', () => {
  const VIDEO_LISTING = {
    success: true,
    body: {
      prompts: [
        { slug: 'v', title: 'V', kind: 'video', source: 'own', visibility: 'private', verified: false },
      ],
    },
  };
  const VIDEO_KEY = [...USER_PROMPTS_KEY, 'kind', 'video'] as const;

  function cachedTitles(client: QueryClient, key: readonly string[]): string[] {
    const cached = client.getQueryData<{ body: { prompts: Array<{ title: string }> } }>(key);
    return cached?.body.prompts.map((prompt) => prompt.title) ?? [];
  }

  it('shows the optimistic create in the matching kind cache only', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, prompt: PROMPT })));
    const { client, wrapper } = setup();
    client.setQueryData(USER_PROMPTS_KEY, structuredClone(VIDEO_LISTING));
    client.setQueryData(VIDEO_KEY, structuredClone(VIDEO_LISTING));
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ title: 'New video', prompt: 'P', kind: 'video', visibility: 'private' });
    });
    expect(cachedTitles(client, VIDEO_KEY)).toContain('New video');
    await act(async () => {
      await result.current.mutateAsync({ title: 'New script', prompt: 'P', kind: 'script', visibility: 'private' });
    });
    expect(cachedTitles(client, VIDEO_KEY)).not.toContain('New script');
    expect(cachedTitles(client, USER_PROMPTS_KEY)).toContain('New script');
  });

  it('rolls the kind cache back when the create fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, code: 'PROMPT_CREATE_FAILED' }, { status: 409 })));
    const { client, wrapper } = setup();
    client.setQueryData(USER_PROMPTS_KEY, structuredClone(VIDEO_LISTING));
    client.setQueryData(VIDEO_KEY, structuredClone(VIDEO_LISTING));
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ title: 'New video', prompt: 'P', kind: 'video', visibility: 'private' });
    });
    expect(client.getQueryData(VIDEO_KEY)).toEqual(VIDEO_LISTING);
  });

  it('drops the row from its old kind cache when the kind changes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, prompt: PROMPT })));
    const { client, wrapper } = setup();
    client.setQueryData(USER_PROMPTS_KEY, structuredClone(VIDEO_LISTING));
    client.setQueryData(VIDEO_KEY, structuredClone(VIDEO_LISTING));
    const { result } = renderHook(() => useUpdatePromptMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ slug: 'v', changes: { kind: 'script' } });
    });
    expect(cachedTitles(client, VIDEO_KEY)).toEqual([]);
  });
});

describe('useRestorePromptVersionMutation', () => {
  it('invalidates every user prompt query after a restore that succeeded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, restored: true, prompt: { ...PROMPT, version: 4 } })));
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(() => useRestorePromptVersionMutation(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ slug: 'my-prompt', version: 1, expectedCurrentVersion: 3 });
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: USER_PROMPTS_KEY });
  });

  it('invalidates nothing when the restore failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, code: 'PROMPT_VERSION_CONFLICT' }, { status: 409 })));
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(() => useRestorePromptVersionMutation(), { wrapper });
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.mutateAsync({ slug: 'my-prompt', version: 1, expectedCurrentVersion: 3 });
    });
    expect(outcome).toEqual({ success: false, status: 409, code: 'PROMPT_VERSION_CONFLICT' });
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('promptVersionQueryOptions', () => {
  const VERSION_BODY = {
    success: true,
    version: {
      versionId: '55555555-5555-4555-8555-555555555555',
      version: 2,
      title: 'T',
      createdAt: '2026-01-01T00:00:00.000Z',
      body: 'older text',
      current: false,
    },
  };

  it('keys the query by slug and version with no retry and a 60s stale time', () => {
    const options = promptVersionQueryOptions('my-prompt', 2);
    expect(options.queryKey).toEqual(userPromptVersionKey('my-prompt', 2));
    expect(options.retry).toBe(false);
    expect(options.staleTime).toBe(60_000);
  });

  it('types the cached data of its key as the version response body', () => {
    const options = promptVersionQueryOptions('my-prompt', 2);
    const cached = new QueryClient().getQueryData(options.queryKey);
    expectTypeOf(cached).toEqualTypeOf<z.output<typeof GetPromptVersionResponseSchema> | undefined>();
  });

  it('resolves the response body on a successful read', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json(VERSION_BODY));
    vi.stubGlobal('fetch', fetchMock);
    const body = await new QueryClient().fetchQuery(promptVersionQueryOptions('my-prompt', 2));
    expect(body.version.body).toBe('older text');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/prompts/my-prompt/versions/2');
  });

  it('throws a PromptVersionReadError carrying the failure when the read fails', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ success: false, code: 'PROMPT_VERSION_NOT_FOUND' }, { status: 404 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const error: unknown = await new QueryClient()
      .fetchQuery(promptVersionQueryOptions('my-prompt', 2))
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PromptVersionReadError);
    expect(error instanceof PromptVersionReadError && error.failure.status).toBe(404);
    expect(error instanceof Error && error.name).toBe('PromptVersionReadError');
    expect(error instanceof Error && error.message).toBe('Reading a prompt version failed (status 404)');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/prompts/my-prompt/versions/2');
  });
});

describe('prompt create/update optimistic rollback', () => {
  const SEEDED = {
    success: true,
    body: {
      prompts: [
        { slug: 'my-prompt', title: 'Old title', source: 'own', visibility: 'private', verified: false },
      ],
    },
  };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  }

  function cachedPrompts(client: QueryClient): { slug: string; title: string }[] {
    const data = client.getQueryData<typeof SEEDED>(USER_PROMPTS_KEY);
    return data?.body.prompts ?? [];
  }

  it('useCreatePromptMutation removes the temp prompt when the create fails', async () => {
    const pending = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => pending.promise));
    const { client, wrapper } = setup();
    client.setQueryData(USER_PROMPTS_KEY, SEEDED);
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper });

    let outcomePromise!: ReturnType<typeof result.current.mutateAsync>;
    act(() => {
      outcomePromise = result.current.mutateAsync({ title: 'New prompt', prompt: 'P', kind: 'general', visibility: 'private' });
    });
    await vi.waitFor(() => {
      expect(cachedPrompts(client).some((prompt) => prompt.slug.startsWith('temp-'))).toBe(true);
    });

    pending.resolve(Response.json({ success: false, code: 'PROMPT_CREATE_FAILED' }, { status: 409 }));
    let outcome: unknown;
    await act(async () => {
      outcome = await outcomePromise;
    });
    expect(outcome).toEqual({ success: false, status: 409, code: 'PROMPT_CREATE_FAILED' });
    expect(client.getQueryData(USER_PROMPTS_KEY)).toEqual(SEEDED);
  });

  it('useUpdatePromptMutation restores the title when the update fails offline', async () => {
    const pending = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn(() => pending.promise));
    const { client, wrapper } = setup();
    client.setQueryData(USER_PROMPTS_KEY, SEEDED);
    const { result } = renderHook(() => useUpdatePromptMutation(), { wrapper });

    let outcomePromise!: ReturnType<typeof result.current.mutateAsync>;
    act(() => {
      outcomePromise = result.current.mutateAsync({ slug: 'my-prompt', changes: { title: 'New title' } });
    });
    await vi.waitFor(() => {
      expect(cachedPrompts(client)[0]?.title).toBe('New title');
    });

    pending.reject(new Error('offline'));
    let outcome: unknown;
    await act(async () => {
      outcome = await outcomePromise;
    });
    expect(outcome).toEqual({ success: false, status: 0, code: null });
    expect(client.getQueryData(USER_PROMPTS_KEY)).toEqual(SEEDED);
  });
});
