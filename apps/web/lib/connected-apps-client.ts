import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { HttpStatusError } from './errors';

export interface ConnectedApp {
  clientId: string;
  name: string;
  hosts: string[];
  lastAccessAt: string;
}

const CONNECTED_APPS_QUERY_KEY = ['connected-apps'] as const;

function isConnectedApp(value: unknown): value is ConnectedApp {
  if (typeof value !== 'object' || value === null) return false;
  const app = value as Record<string, unknown>;
  return (
    typeof app.clientId === 'string' &&
    typeof app.name === 'string' &&
    typeof app.lastAccessAt === 'string' &&
    Array.isArray(app.hosts) &&
    app.hosts.every((host) => typeof host === 'string')
  );
}

async function fetchConnectedApps(): Promise<ConnectedApp[]> {
  const response = await fetch('/api/connected-apps');
  if (!response.ok) throw new HttpStatusError('Failed to fetch connected apps', response.status);
  const data: unknown = await response.json();
  const apps = typeof data === 'object' && data !== null && 'apps' in data ? data.apps : undefined;
  if (!Array.isArray(apps) || !apps.every(isConnectedApp)) {
    throw new HttpStatusError('Failed to fetch connected apps', response.status);
  }
  return apps;
}

async function disconnectConnectedApp(clientId: string): Promise<void> {
  const response = await fetch('/api/connected-apps/disconnect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId }),
  });
  if (!response.ok) throw new HttpStatusError('Failed to disconnect the app', response.status);
}

export function useConnectedAppsQuery() {
  return useQuery<ConnectedApp[]>({ queryKey: CONNECTED_APPS_QUERY_KEY, queryFn: fetchConnectedApps });
}

export function useDisconnectAppMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: disconnectConnectedApp,
    onSuccess: (_data, clientId) => {
      queryClient.setQueryData<ConnectedApp[]>(CONNECTED_APPS_QUERY_KEY, (apps) =>
        apps?.filter((app) => app.clientId !== clientId),
      );
      void queryClient.invalidateQueries({ queryKey: CONNECTED_APPS_QUERY_KEY });
    },
  });
}
