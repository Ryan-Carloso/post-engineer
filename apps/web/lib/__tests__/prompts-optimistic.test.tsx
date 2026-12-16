import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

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

type PromptSummary = { slug: string; title: string; source: string; visibility: string; verified: boolean };

function listing(prompts: PromptSummary[]): unknown {
  return { success: true, body: { success: true, prompts } };
}

const PROMPT_A: PromptSummary = { slug: 'a', title: 'Alpha', source: 'own', visibility: 'private', verified: true };
const PROMPT_B: PromptSummary = { slug: 'b', title: 'Beta', source: 'own', visibility: 'public', verified: false };
const DETAIL = {
  slug: 'new-slug',
  title: 'New',
  source: 'own',
  visibility: 'public',
  verified: false,
  prompt: 'x',
  body: 'x',
  versionId: '44444444-4444-4444-8444-444444444444',
  version: 1,
};
const PERSONA_1 = '11111111-1111-4111-8111-111111111111';
const PERSONA_2 = '22222222-2222-4222-8222-222222222222';

function cachedPrompts(client: QueryClient): PromptSummary[] {
  const data = client.getQueryData<{ body: { prompts: PromptSummary[] } }>(['user-prompts']);
  return data?.body.prompts ?? [];
}

describe('prompt optimistic builders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('create prepends a temp prompt with the draft fields, then invalidates on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['user-prompts'], listing([PROMPT_A]));
    const { useCreatePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ title: 'New', prompt: 'x', kind: 'general', visibility: 'public' });
    await waitFor(() => expect(cachedPrompts(client)).toHaveLength(2));
    const temp = cachedPrompts(client)[0];
    expect(temp?.slug).toMatch(/^temp-/);
    expect(temp).toMatchObject({ title: 'New', source: 'own', visibility: 'public', verified: false });
    expect(cachedPrompts(client)[1]).toEqual(PROMPT_A);

    pending.resolve(jsonResponse({ success: true, prompt: DETAIL }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-prompts'] });
  });

  it('create restores the snapshot when the server answers failure as a value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'CONFLICT' }, false, 409));
    const client = newClient();
    const seeded = listing([PROMPT_A]);
    client.setQueryData(['user-prompts'], seeded);
    const { useCreatePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ title: 'New', prompt: 'x', kind: 'general', visibility: 'private' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['user-prompts'])).toEqual(seeded);
  });

  it('create restores the snapshot when the request throws, and cancels the listing query first', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => {
        throw new Error('bad json');
      },
    } as unknown as Response);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    const seeded = listing([PROMPT_A]);
    client.setQueryData(['user-prompts'], seeded);
    const { useCreatePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ title: 'New', prompt: 'x', kind: 'general', visibility: 'private' });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(['user-prompts'])).toEqual(seeded);
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['user-prompts'] });
  });

  it('create does not patch a listing that is not a success or is missing', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const failed = { success: false, status: 500, code: null };
    client.setQueryData(['user-prompts'], failed);
    const { useCreatePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useCreatePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ title: 'New', prompt: 'x', kind: 'general', visibility: 'private' });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(client.getQueryData(['user-prompts'])).toEqual(failed);

    pending.resolve(jsonResponse({ code: 'X' }, false, 500));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['user-prompts'])).toEqual(failed);
  });

  it('update patches only the title when only the title changes', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['user-prompts'], listing([PROMPT_A, PROMPT_B]));
    const { useUpdatePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useUpdatePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', changes: { title: 'Alpha 2' } });
    await waitFor(() => expect(cachedPrompts(client)[0]?.title).toBe('Alpha 2'));
    expect(cachedPrompts(client)[0]).toMatchObject({ visibility: 'private', verified: true });
    expect(cachedPrompts(client)[1]).toEqual(PROMPT_B);

    pending.resolve(jsonResponse({ success: true, prompt: DETAIL }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('update patches only the visibility when only the visibility changes', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['user-prompts'], listing([PROMPT_A, PROMPT_B]));
    const { useUpdatePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useUpdatePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'b', changes: { visibility: 'private' } });
    await waitFor(() => expect(cachedPrompts(client)[1]?.visibility).toBe('private'));
    expect(cachedPrompts(client)[1]?.title).toBe('Beta');
    expect(cachedPrompts(client)[0]).toEqual(PROMPT_A);

    pending.resolve(jsonResponse({ success: true, prompt: DETAIL }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('update with no changes leaves the matched prompt untouched', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    client.setQueryData(['user-prompts'], listing([PROMPT_A]));
    const { useUpdatePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useUpdatePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', changes: {} });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(cachedPrompts(client)[0]).toEqual(PROMPT_A);

    pending.resolve(jsonResponse({ success: true, prompt: DETAIL }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it('delete removes the matched slug immediately and invalidates on success', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    client.setQueryData(['user-prompts'], listing([PROMPT_A, PROMPT_B]));
    const { useDeletePromptMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useDeletePromptMutation(), { wrapper: wrapper(client) });

    result.current.mutate('a');
    await waitFor(() => expect(cachedPrompts(client)).toEqual([PROMPT_B]));

    pending.resolve(jsonResponse({ success: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-prompts'] });
  });

  it('setPromptPersonas flips linked optimistically, then stores the server result', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const key = ['user-prompts', 'personas', 'a'];
    const seeded = {
      success: true,
      body: {
        success: true,
        personas: [
          { id: PERSONA_1, name: 'Ana', linked: false },
          { id: PERSONA_2, name: 'Bo', linked: true },
        ],
      },
    };
    client.setQueryData(key, seeded);
    const { useSetPromptPersonasMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useSetPromptPersonasMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', personaIds: [PERSONA_1] });
    await waitFor(() => {
      const data = client.getQueryData<typeof seeded>(key);
      expect(data?.body.personas.map((persona) => persona.linked)).toEqual([true, false]);
    });

    const serverBody = {
      success: true,
      personas: [
        { id: PERSONA_1, name: 'Ana', linked: true },
        { id: PERSONA_2, name: 'Bo', linked: false },
      ],
    };
    pending.resolve(jsonResponse(serverBody));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(key)).toEqual({ success: true, body: serverBody });
  });

  it('restore does not patch the listing optimistically even when it is loaded', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const seeded = listing([PROMPT_A, PROMPT_B]);
    client.setQueryData(['user-prompts'], seeded);
    const { useRestorePromptVersionMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useRestorePromptVersionMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', version: 2, expectedCurrentVersion: 3 });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(client.getQueryData(['user-prompts'])).toEqual(seeded);

    pending.resolve(jsonResponse({ code: 'X' }, false, 409));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['user-prompts'])).toEqual(seeded);
  });

  it('setPromptPersonas does not patch when nothing was loaded, and stores the server result', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const key = ['user-prompts', 'personas', 'a'];
    const { useSetPromptPersonasMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useSetPromptPersonasMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', personaIds: [PERSONA_1] });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    expect(client.getQueryData(key)).toBeUndefined();

    const serverBody = { success: true, personas: [{ id: PERSONA_1, name: 'Ana', linked: true }] };
    pending.resolve(jsonResponse(serverBody));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(key)).toEqual({ success: true, body: serverBody });
  });

  it('setPromptPersonas stores the server result even when it differs from the optimistic patch', async () => {
    const pending = deferred<Response>();
    vi.mocked(fetch).mockImplementationOnce(() => pending.promise);
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const key = ['user-prompts', 'personas', 'a'];
    client.setQueryData(key, {
      success: true,
      body: { success: true, personas: [{ id: PERSONA_1, name: 'Ana', linked: false }] },
    });
    const { useSetPromptPersonasMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useSetPromptPersonasMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', personaIds: [PERSONA_1] });
    await waitFor(() => {
      const data = client.getQueryData<{ body: { personas: Array<{ linked: boolean }> } }>(key);
      expect(data?.body.personas[0]?.linked).toBe(true);
    });

    const serverBody = {
      success: true,
      personas: [
        { id: PERSONA_1, name: 'Ana renamed by server', linked: true },
        { id: PERSONA_2, name: 'Bo added by server', linked: false },
      ],
    };
    pending.resolve(jsonResponse(serverBody));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(key)).toEqual({ success: true, body: serverBody });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-prompts'] });
  });

  it('setPromptPersonas restores the snapshot when the request throws, and cancels its query first', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => {
        throw new Error('bad json');
      },
    } as unknown as Response);
    const client = newClient();
    const cancel = vi.spyOn(client, 'cancelQueries');
    const key = ['user-prompts', 'personas', 'a'];
    const seeded = {
      success: true,
      body: { success: true, personas: [{ id: PERSONA_1, name: 'Ana', linked: false }] },
    };
    client.setQueryData(key, seeded);
    const { useSetPromptPersonasMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useSetPromptPersonasMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', personaIds: [PERSONA_1] });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(key)).toEqual(seeded);
    expect(cancel).toHaveBeenCalledWith({ queryKey: ['user-prompts', 'personas', 'a'] });
  });

  it('setPromptPersonas restores the snapshot when the server answers failure as a value', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ code: 'X' }, false, 409));
    const client = newClient();
    const key = ['user-prompts', 'personas', 'a'];
    const seeded = {
      success: true,
      body: { success: true, personas: [{ id: PERSONA_1, name: 'Ana', linked: false }] },
    };
    client.setQueryData(key, seeded);
    const { useSetPromptPersonasMutation } = await import('@/lib/use-user-prompts');
    const { result } = renderHook(() => useSetPromptPersonasMutation(), { wrapper: wrapper(client) });

    result.current.mutate({ slug: 'a', personaIds: [PERSONA_1] });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(key)).toEqual(seeded);
  });
});
