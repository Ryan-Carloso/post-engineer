import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

const agentState = vi.hoisted(() => ({
  options: null as null | { service: string; fetch?: typeof fetch },
  login: vi.fn(),
}));

vi.mock('@atproto/api', () => ({
  AtpAgent: class {
    constructor(options: { service: string; fetch?: typeof fetch }) {
      agentState.options = options;
    }

    login = agentState.login;
  },
}));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import { BlueskyError, loginToBlueskySession } from '@/lib/bluesky';

describe('loginToBlueskySession timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset();
    agentState.login.mockReset();
    agentState.options = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fails fast with a BlueskyError when the login hangs, and aborts the in-flight request', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));
    agentState.login.mockImplementation(async () => {
      const fetchImpl = agentState.options?.fetch;
      if (fetchImpl !== undefined) {
        void fetchImpl('https://bsky.social/xrpc/com.atproto.server.createSession', {
          method: 'POST',
          body: '{}',
        }).catch(() => undefined);
      }
      return new Promise(() => {});
    });

    const login = loginToBlueskySession('handle.test', 'app-password');
    const assertion = expect(login).rejects.toBeInstanceOf(BlueskyError);

    await vi.advanceTimersByTimeAsync(30_000);
    const error = await login.catch((caught: unknown) => caught);
    await assertion;

    expect(error).toBeInstanceOf(BlueskyError);
    expect((error as BlueskyError).message).toBe('Bluesky login failed.');
    expect((error as BlueskyError).detail).toContain('timed out');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(true);
  });

  it('combines a caller signal with the login deadline on the injected fetch', async () => {
    mockFetch.mockImplementation((_input: unknown, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signal.addEventListener('abort', () => reject(new Error('caller-aborted')));
      }),
    );

    const caller = new AbortController();
    agentState.login.mockImplementation(async () => {
      const fetchImpl = agentState.options?.fetch;
      if (fetchImpl !== undefined) {
        void fetchImpl('https://bsky.social/xrpc/com.atproto.server.createSession', {
          method: 'POST',
          signal: caller.signal,
        }).catch(() => undefined);
      }
      return new Promise(() => {});
    });

    const login = loginToBlueskySession('handle.test', 'app-password').catch((caught: unknown) => caught);
    await vi.advanceTimersByTimeAsync(0);

    caller.abort();
    await vi.advanceTimersByTimeAsync(0);

    const forwarded = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(forwarded.aborted).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(await login).toBeInstanceOf(BlueskyError);
  });

  it('keeps the signal carried by a Request input on the injected fetch', async () => {
    mockFetch.mockImplementation((_input: unknown, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signal.addEventListener('abort', () => reject(new Error('request-aborted')));
      }),
    );

    const caller = new AbortController();
    agentState.login.mockImplementation(async () => {
      const fetchImpl = agentState.options?.fetch;
      if (fetchImpl !== undefined) {
        const request = new Request('https://bsky.social/xrpc/com.atproto.server.createSession', {
          method: 'POST',
          signal: caller.signal,
        });
        void fetchImpl(request, {}).catch(() => undefined);
      }
      return new Promise(() => {});
    });

    const login = loginToBlueskySession('handle.test', 'app-password').catch((caught: unknown) => caught);
    await vi.advanceTimersByTimeAsync(0);

    caller.abort();
    await vi.advanceTimersByTimeAsync(0);

    const forwarded = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(forwarded.aborted).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(await login).toBeInstanceOf(BlueskyError);
  });

  it('clears the deadline when the login answers', async () => {
    agentState.login.mockResolvedValue({
      success: true,
      data: {
        did: 'did:plc:abc',
        handle: 'handle.test',
        accessJwt: 'jwt',
        didDoc: {
          service: [
            {
              id: '#atproto_pds',
              type: 'AtprotoPersonalDataServer',
              serviceEndpoint: 'https://pds.example.bsky.network',
            },
          ],
        },
      },
    });

    const session = await loginToBlueskySession('handle.test', 'app-password');

    expect(session.pdsHost).toBe('pds.example.bsky.network');
    expect(agentState.options?.fetch).toBeTypeOf('function');
    expect(vi.getTimerCount()).toBe(0);
  });
});
