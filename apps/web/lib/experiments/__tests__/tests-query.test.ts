import { afterEach, describe, expect, it, vi } from 'vitest';

let captured: { queryFn?: () => Promise<unknown>; queryKey?: unknown[]; enabled?: boolean } = {};

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: typeof captured) => {
    captured = options;
    return options;
  },
}));

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));

import { useExperimentTestsQuery } from '../tests-query';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useExperimentTestsQuery', () => {
  it('configures the query and fetches the persona tests', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, tests: [] })));
    useExperimentTestsQuery('p-1');
    expect(captured.queryKey).toEqual(['experiment-tests', 'p-1']);
    expect(captured.enabled).toBe(true);
    await expect(captured.queryFn?.()).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledWith('/api/experiments/tests?personaId=p-1');
    expect(notifyIfSessionExpired).toHaveBeenCalled();

    useExperimentTestsQuery('   ');
    expect(captured.enabled).toBe(false);
  });

  it('throws on HTTP errors and unexpected bodies', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false }, { status: 500 })));
    useExperimentTestsQuery('p-1');
    await expect(captured.queryFn?.()).rejects.toThrow('HTTP 500');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>bad</html>', { status: 200 })));
    useExperimentTestsQuery('p-1');
    await expect(captured.queryFn?.()).rejects.toThrow('unexpected response');
  });
});
