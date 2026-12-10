import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockCreateClient = vi.fn();
const mockFetch = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => mockCreateClient(...args),
}));

vi.stubGlobal('fetch', mockFetch);

type ServiceOptions = {
  auth: { autoRefreshToken: boolean; persistSession: boolean };
  global?: { fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> };
};

describe('supabase/service', () => {
  const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    mockCreateClient.mockReset();
    mockCreateClient.mockReturnValue({ __client: true });
    mockFetch.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  });

  afterEach(() => {
    if (origUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl;
    if (origKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origKey;
    vi.resetModules();
    vi.useRealTimers();
  });

  it('throws when the service role key is missing', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const { createSupabaseServiceClient } = await import('@/lib/supabase/service');

    expect(() => createSupabaseServiceClient()).toThrow('SUPABASE_SERVICE_ROLE_KEY is not defined');
  });

  it('installs the bounded fetch as the client global fetch', async () => {
    const { createSupabaseServiceClient } = await import('@/lib/supabase/service');

    createSupabaseServiceClient();

    const options = mockCreateClient.mock.calls[0][2] as ServiceOptions;
    expect(options.auth).toEqual({ autoRefreshToken: false, persistSession: false });
    expect(options.global?.fetch).toEqual(expect.any(Function));
  });

  it('bounds a hung PostgREST call at 15s through the wired fetch', async () => {
    const { createSupabaseServiceClient } = await import('@/lib/supabase/service');
    createSupabaseServiceClient();
    const wiredFetch = (mockCreateClient.mock.calls[0][2] as ServiceOptions).global?.fetch;
    expect(wiredFetch).toBeDefined();

    vi.useFakeTimers();
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const request = wiredFetch?.('https://test.supabase.co/rest/v1/scheduled_posts', { method: 'POST' });
    const assertion = expect(request).rejects.toMatchObject({ name: 'TimeoutError', timeoutMs: 15_000 });

    await vi.advanceTimersByTimeAsync(15_000);
    await assertion;
  });
});
