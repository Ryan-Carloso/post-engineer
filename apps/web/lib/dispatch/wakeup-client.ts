import type { WakeupConfig } from '@/lib/dispatch/config';

export const WAKEUP_CLIENT_TIMEOUT_MS = 5_000;

export interface WakeupClient {
  set(key: string, at: Date, version: number): Promise<void>;
  cancel(key: string, version: number): Promise<void>;
}

export class WakeupClientError extends Error {
  constructor(operation: string, detail: string) {
    super(`[wakeup] ${operation} failed: ${detail}`);
    this.name = 'WakeupClientError';
  }
}

async function send(
  config: WakeupConfig,
  fetchImpl: typeof fetch,
  operation: string,
  url: string,
  init: RequestInit,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WAKEUP_CLIENT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${config.apiToken}` },
      signal: controller.signal,
    });
    if (!response.ok) throw new WakeupClientError(operation, `status ${response.status}`);
  } catch (error) {
    if (error instanceof WakeupClientError) throw error;
    throw new WakeupClientError(operation, error instanceof Error ? error.name : 'network error');
  } finally {
    clearTimeout(timer);
  }
}

export function createWakeupClient(config: WakeupConfig, fetchImpl: typeof fetch = fetch): WakeupClient {
  const urlFor = (key: string): string => `${config.url}/v1/wakeups/${encodeURIComponent(key)}`;
  return {
    async set(key, at, version) {
      await send(config, fetchImpl, `set ${key}`, urlFor(key), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ at: at.getTime(), version }),
      });
    },
    async cancel(key, version) {
      await send(config, fetchImpl, `cancel ${key}`, `${urlFor(key)}?version=${version}`, { method: 'DELETE' });
    },
  };
}
