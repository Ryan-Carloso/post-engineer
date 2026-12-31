import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest, NextResponse } from 'next/server';

const mockCreateServerClient = vi.fn();

vi.mock('@supabase/ssr', () => ({
  createServerClient: (...args: unknown[]) => mockCreateServerClient(...args),
}));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

type RequestClientOptions = {
  global?: { fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> };
  cookies: {
    get: (name: string) => string | undefined;
    set: (name: string, value: string, options: Record<string, unknown>) => void;
    remove: (name: string, options: Record<string, unknown>) => void;
  };
};

function fakeRequest(): NextRequest {
  return {
    cookies: {
      get: (name: string) => (name === 'sb-session' ? { value: 'cookie-value' } : undefined),
      set: vi.fn(),
    },
  } as unknown as NextRequest;
}

function fakeResponse(): NextResponse {
  return { cookies: { set: vi.fn() }, headers: new Headers() } as unknown as NextResponse;
}

describe('supabase/request-client', () => {
  const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  beforeEach(() => {
    mockCreateServerClient.mockReset();
    mockCreateServerClient.mockReturnValue({ auth: {} });
    mockFetch.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  });

  afterEach(() => {
    if (origUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl;
    if (origKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = origKey;
    vi.resetModules();
    vi.useRealTimers();
  });

  it('installs the bounded fetch and keeps the cookie bridge', async () => {
    const { createSupabaseRequestClient } = await import('@/lib/supabase/request-client');
    const request = fakeRequest();
    const response = fakeResponse();

    createSupabaseRequestClient(request, response);

    const [url, key, options] = mockCreateServerClient.mock.calls[0] as [string, string, RequestClientOptions];
    expect(url).toBe('https://test.supabase.co');
    expect(key).toBe('anon-key');
    expect(options.global?.fetch).toEqual(expect.any(Function));

    expect(options.cookies.get('sb-session')).toBe('cookie-value');
    expect(options.cookies.get('missing')).toBeUndefined();

    options.cookies.set('sb-session', 'next-value', { path: '/' });
    expect(request.cookies.set).toHaveBeenCalledWith({ name: 'sb-session', value: 'next-value', path: '/' });
    expect(response.cookies.set).toHaveBeenCalledWith({ name: 'sb-session', value: 'next-value', path: '/' });

    options.cookies.remove('sb-session', { path: '/' });
    expect(response.cookies.set).toHaveBeenCalledWith({ name: 'sb-session', value: '', path: '/' });
  });

  it.each(['set', 'remove'] as const)('marks the response uncacheable once it carries a session cookie (%s)', async (change) => {
    const { createSupabaseRequestClient } = await import('@/lib/supabase/request-client');
    const response = fakeResponse();
    createSupabaseRequestClient(fakeRequest(), response);
    const { cookies } = (mockCreateServerClient.mock.calls[0] as [string, string, RequestClientOptions])[2];

    cookies.get('sb-session');
    expect(response.headers.has('cache-control')).toBe(false);

    if (change === 'set') cookies.set('sb-session', 'next-value', { path: '/' });
    else cookies.remove('sb-session', { path: '/' });
    expect(response.headers.get('cache-control')).toBe('private, no-cache, no-store, must-revalidate');
  });

  it('bounds a hung auth call at 15s through the wired fetch', async () => {
    const { createSupabaseRequestClient } = await import('@/lib/supabase/request-client');
    createSupabaseRequestClient(fakeRequest(), fakeResponse());
    const wiredFetch = (mockCreateServerClient.mock.calls[0][2] as RequestClientOptions).global?.fetch;
    expect(wiredFetch).toBeDefined();

    vi.useFakeTimers();
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const request = wiredFetch?.('https://test.supabase.co/auth/v1/user', { method: 'GET' });
    const assertion = expect(request).rejects.toMatchObject({ name: 'TimeoutError', timeoutMs: 15_000 });

    await vi.advanceTimersByTimeAsync(15_000);
    await assertion;
  });
});
