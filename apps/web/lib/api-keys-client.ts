import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { HttpStatusError } from './errors';

export interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  personaIds: string[] | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export async function fetchApiKeys(): Promise<ApiKeyItem[]> {
  const response = await fetch('/api/api-keys');
  if (!response.ok) throw new HttpStatusError('Failed to fetch API keys', response.status);
  const data = await response.json();
  return data.keys ?? [];
}

export interface CreateApiKeyInput {
  name: string;
  personaIds?: string[] | null;
}

export async function createApiKey(input: CreateApiKeyInput): Promise<{
  id: string;
  name: string;
  key: string;
  keyPrefix: string;
  personaIds: string[] | null;
  createdAt: string;
}> {
  const response = await fetch('/api/api-keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: input.name,
      personaIds: input.personaIds ?? null,
    }),
  });
  if (!response.ok) throw new HttpStatusError('Failed to create API key', response.status);
  return response.json();
}

export async function revokeApiKey(id: string): Promise<void> {
  const response = await fetch(`/api/api-keys/${id}`, {
    method: 'DELETE',
  });
  if (!response.ok) throw new HttpStatusError('Failed to revoke API key', response.status);
}

export interface UpdateApiKeyInput {
  id: string;
  name?: string;
  personaIds?: string[] | null;
}

export async function updateApiKey(input: UpdateApiKeyInput): Promise<ApiKeyItem> {
  const body: Record<string, unknown> = {};
  if (input.name !== undefined) body.name = input.name;
  if (input.personaIds !== undefined) body.personaIds = input.personaIds;
  const response = await fetch(`/api/api-keys/${encodeURIComponent(input.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new HttpStatusError('Failed to update API key', response.status);
  const data: unknown = await response.json().catch(() => null);
  if (typeof data !== 'object' || data === null || !('key' in data)) {
    throw new HttpStatusError('Failed to update API key', response.status);
  }
  return (data as { key: ApiKeyItem }).key;
}

export function useApiKeysQuery(enabled = true) {
  return useQuery<ApiKeyItem[]>({
    queryKey: ['user-api-keys'],
    queryFn: fetchApiKeys,
    enabled,
  });
}

const API_KEYS_QUERY_KEY = ['user-api-keys'] as const;

export function useCreateApiKeyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateApiKeyInput) => createApiKey(input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: API_KEYS_QUERY_KEY });
      const snapshot = queryClient.getQueryData<ApiKeyItem[]>(API_KEYS_QUERY_KEY);
      if (snapshot !== undefined) {
        const temp: ApiKeyItem = {
          id: `temp-${crypto.randomUUID()}`,
          name: input.name,
          keyPrefix: '…',
          personaIds: input.personaIds ?? null,
          createdAt: new Date().toISOString(),
          lastUsedAt: null,
          revokedAt: null,
        };
        queryClient.setQueryData<ApiKeyItem[]>(API_KEYS_QUERY_KEY, [temp, ...snapshot]);
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(API_KEYS_QUERY_KEY, context.snapshot);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: API_KEYS_QUERY_KEY });
    },
  });
}

export function useRevokeApiKeyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => revokeApiKey(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: API_KEYS_QUERY_KEY });
      const snapshot = queryClient.getQueryData<ApiKeyItem[]>(API_KEYS_QUERY_KEY);
      if (snapshot !== undefined) {
        queryClient.setQueryData<ApiKeyItem[]>(
          API_KEYS_QUERY_KEY,
          snapshot.filter((key) => key.id !== id),
        );
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(API_KEYS_QUERY_KEY, context.snapshot);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: API_KEYS_QUERY_KEY });
    },
  });
}

export function useUpdateApiKeyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateApiKeyInput) => updateApiKey(input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: API_KEYS_QUERY_KEY });
      const snapshot = queryClient.getQueryData<ApiKeyItem[]>(API_KEYS_QUERY_KEY);
      if (snapshot !== undefined) {
        queryClient.setQueryData<ApiKeyItem[]>(
          API_KEYS_QUERY_KEY,
          snapshot.map((key) =>
            key.id === input.id
              ? {
                ...key,
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.personaIds !== undefined ? { personaIds: input.personaIds } : {}),
              }
              : key,
          ),
        );
      }
      return { snapshot };
    },
    onError: (_error, _variables, context) => {
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(API_KEYS_QUERY_KEY, context.snapshot);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: API_KEYS_QUERY_KEY });
    },
  });
}
