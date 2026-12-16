import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import {
  createPrompt,
  deletePrompt,
  fetchPromptPersonas,
  fetchPromptVersion,
  fetchPrompts,
  restorePromptVersion,
  setPromptPersonas,
  updatePrompt,
  type PromptCall,
  type PromptCallFailure,
  type PromptChanges,
  type PromptDraft,
} from '@/lib/user-prompts-client';
import type { PromptKind } from '@/lib/contracts/prompts';

type Listing = Awaited<ReturnType<typeof fetchPrompts>>;

export const USER_PROMPTS_KEY = ['user-prompts'] as const;

export const userPromptDetailKey = (slug: string) => [...USER_PROMPTS_KEY, 'detail', slug] as const;

export const userPromptVersionsKey = (slug: string) => [...USER_PROMPTS_KEY, 'versions', slug] as const;

export const userPromptVersionKey = (slug: string, version: number) => [...userPromptVersionsKey(slug), version] as const;

const userPromptPersonasKey = (slug: string) => [...USER_PROMPTS_KEY, 'personas', slug] as const;

export class PromptVersionReadError extends Error {
  constructor(readonly failure: PromptCallFailure) {
    super(`Reading a prompt version failed (status ${failure.status})`);
    this.name = 'PromptVersionReadError';
  }
}

export const promptVersionQueryOptions = (slug: string, version: number) =>
  queryOptions({
    queryKey: userPromptVersionKey(slug, version),
    queryFn: async () => {
      const result = await fetchPromptVersion(slug, version);
      if (!result.success) throw new PromptVersionReadError(result);
      return result.body;
    },
    retry: false,
    staleTime: 60_000,
  });

export function useUserPromptsQuery(kind?: PromptKind): UseQueryResult<Listing, Error> {
  return useQuery<Listing, Error>({
    queryKey: kind === undefined ? USER_PROMPTS_KEY : [...USER_PROMPTS_KEY, 'kind', kind],
    queryFn: () => fetchPrompts(kind),
    staleTime: 30_000,
  });
}

type ListingSuccess = Extract<Listing, { success: true }>;

interface ListingSnapshot {
  key: readonly unknown[];
  snapshot: Listing | undefined;
}

function useInvalidatingMutation<Input, Body>(
  run: (input: Input) => Promise<PromptCall<Body>>,
  optimistic?: (input: Input, listing: ListingSuccess, cacheKind: PromptKind | undefined) => Listing,
): UseMutationResult<PromptCall<Body>, Error, Input> {
  const queryClient = useQueryClient();
  const restore = (snapshots: ListingSnapshot[] | undefined) => {
    if (snapshots === undefined) return;
    for (const { key, snapshot } of snapshots) {
      if (snapshot !== undefined) queryClient.setQueryData(key, snapshot);
    }
  };
  return useMutation<PromptCall<Body>, Error, Input, { snapshots: ListingSnapshot[] }>({
    mutationFn: run,
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: USER_PROMPTS_KEY });
      const caches = queryClient
        .getQueriesData<Listing>({ queryKey: USER_PROMPTS_KEY })
        .filter(([key]) => key.length === 1 || key[1] === 'kind');
      const snapshots = caches.map(([key, snapshot]) => ({ key, snapshot }));
      if (optimistic !== undefined) {
        for (const [key, snapshot] of caches) {
          if (snapshot?.success === true) {
            queryClient.setQueryData<Listing>(key, optimistic(input, snapshot, key[2] as PromptKind | undefined));
          }
        }
      }
      return { snapshots };
    },
    onError: (_error, _variables, context) => {
      restore(context?.snapshots);
    },
    onSuccess: async (result, _variables, context) => {
      if (!result.success) {
        restore(context?.snapshots);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: USER_PROMPTS_KEY });
    },
  });
}

export const useCreatePromptMutation = () =>
  useInvalidatingMutation(
    (draft: PromptDraft) => createPrompt(draft),
    (draft, listing, cacheKind) =>
      cacheKind !== undefined && draft.kind !== cacheKind
        ? listing
        : {
          ...listing,
          body: {
            ...listing.body,
            prompts: [
              {
                slug: `temp-${crypto.randomUUID()}`,
                title: draft.title,
                kind: draft.kind,
                source: 'own',
                visibility: draft.visibility,
                verified: false,
              },
              ...listing.body.prompts,
            ],
          },
        },
  );

export const useUpdatePromptMutation = () =>
  useInvalidatingMutation(
    (input: { slug: string; changes: PromptChanges }) => updatePrompt(input.slug, input.changes),
    (input, listing, cacheKind) => ({
      ...listing,
      body: {
        ...listing.body,
        prompts: listing.body.prompts
          .map((prompt) =>
            prompt.slug === input.slug
              ? {
                ...prompt,
                ...(input.changes.title !== undefined ? { title: input.changes.title } : {}),
                ...(input.changes.kind !== undefined ? { kind: input.changes.kind } : {}),
                ...(input.changes.visibility !== undefined ? { visibility: input.changes.visibility } : {}),
              }
              : prompt,
          )
          .filter((prompt) => cacheKind === undefined || prompt.kind === cacheKind),
      },
    }),
  );

export const useDeletePromptMutation = () =>
  useInvalidatingMutation(
    (slug: string) => deletePrompt(slug),
    (slug, listing) => ({
      ...listing,
      body: {
        ...listing.body,
        prompts: listing.body.prompts.filter((prompt) => prompt.slug !== slug),
      },
    }),
  );

export const useRestorePromptVersionMutation = () =>
  useInvalidatingMutation((input: { slug: string; version: number; expectedCurrentVersion: number }) =>
    restorePromptVersion(input.slug, input.version, input.expectedCurrentVersion),
  );

type PromptPersonasResult = Awaited<ReturnType<typeof setPromptPersonas>>;
type SetPromptPersonasInput = { slug: string; personaIds: string[] };

export function usePromptPersonasQuery(slug: string): UseQueryResult<Awaited<ReturnType<typeof fetchPromptPersonas>>, Error> {
  return useQuery({
    queryKey: userPromptPersonasKey(slug),
    queryFn: () => fetchPromptPersonas(slug),
    staleTime: 30_000,
  });
}

type PromptPersonasQueryData = Awaited<ReturnType<typeof fetchPromptPersonas>>;

export function useSetPromptPersonasMutation(): UseMutationResult<PromptPersonasResult, Error, SetPromptPersonasInput> {
  const queryClient = useQueryClient();
  return useMutation<PromptPersonasResult, Error, SetPromptPersonasInput, { snapshot: PromptPersonasQueryData | undefined }>({
    mutationFn: (input: SetPromptPersonasInput) => setPromptPersonas(input.slug, input.personaIds),
    onMutate: async (input) => {
      const key = userPromptPersonasKey(input.slug);
      await queryClient.cancelQueries({ queryKey: key });
      const snapshot = queryClient.getQueryData<PromptPersonasQueryData>(key);
      if (snapshot?.success === true) {
        const optimistic: PromptPersonasQueryData = {
          ...snapshot,
          body: {
            ...snapshot.body,
            personas: snapshot.body.personas.map((persona) => ({
              ...persona,
              linked: input.personaIds.includes(persona.id),
            })),
          },
        };
        queryClient.setQueryData<PromptPersonasQueryData>(key, optimistic);
      }
      return { snapshot };
    },
    onError: (_error, input, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(userPromptPersonasKey(input.slug), context.snapshot);
      }
    },
    onSuccess: async (result, input, context) => {
      if (!result.success) {
        if (context?.snapshot !== undefined) {
          queryClient.setQueryData(userPromptPersonasKey(input.slug), context.snapshot);
        }
        return;
      }
      queryClient.setQueryData(userPromptPersonasKey(input.slug), result);
      await queryClient.invalidateQueries({ queryKey: USER_PROMPTS_KEY });
    },
  });
}
