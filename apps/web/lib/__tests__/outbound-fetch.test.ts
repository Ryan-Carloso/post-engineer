import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { TimeoutError } from '../errors';
import { outboundFetch } from '../outbound-fetch';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('outboundFetch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fails fast with TimeoutError when the dependency hangs instead of hanging the request', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const promise = outboundFetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', {}, 1_000);
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'TimeoutError',
      timeoutMs: 1_000,
    });

    let settled = false;
    void promise.then(() => { settled = true; }, () => { settled = true; });

    await vi.advanceTimersByTimeAsync(999);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    await expect(promise).rejects.toBeInstanceOf(TimeoutError);
  });

  it('aborts the underlying request when the timeout fires', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const promise = outboundFetch('https://video.bsky.app/xrpc/app.bsky.video.getJobStatus', {}, 500);
    const assertion = expect(promise).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(500);
    await assertion;

    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(true);
  });

  it('keeps the caller signal: aborting it cancels the request instead of waiting for the cap', async () => {
    mockFetch.mockImplementation((_input: unknown, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signal.addEventListener('abort', () => reject(new Error('caller-aborted')));
      }),
    );

    const caller = new AbortController();
    const promise = outboundFetch('https://bsky.social/xrpc/com.atproto.server.getServiceAuth', { signal: caller.signal }, 30_000);
    const assertion = expect(promise).rejects.toThrow('caller-aborted');

    caller.abort();
    await assertion;

    const forwarded = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(forwarded.aborted).toBe(true);
  });

  it('forwards an already-aborted caller signal to the underlying request', async () => {
    mockFetch.mockImplementation((_input: unknown, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        if (signal.aborted) {
          reject(new Error('already-aborted'));
          return;
        }
        signal.addEventListener('abort', () => reject(new Error('aborted-late')));
      }),
    );

    const caller = new AbortController();
    caller.abort();

    await expect(
      outboundFetch('https://bsky.social/xrpc/com.atproto.server.getServiceAuth', { signal: caller.signal }, 30_000),
    ).rejects.toThrow('already-aborted');
  });

  it('still applies its own deadline when the caller passes a signal', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const caller = new AbortController();
    const promise = outboundFetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', { signal: caller.signal }, 2_000);
    const assertion = expect(promise).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(2_000);
    await assertion;
  });

  it('honours the signal carried by a Request input, not only init.signal', async () => {
    mockFetch.mockImplementation((_input: unknown, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signal.addEventListener('abort', () => reject(new Error('request-aborted')));
      }),
    );

    const caller = new AbortController();
    const request = new Request('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', {
      method: 'POST',
      signal: caller.signal,
    });
    const promise = outboundFetch(request, {}, 30_000);
    const assertion = expect(promise).rejects.toThrow('request-aborted');

    caller.abort();
    await assertion;

    const forwarded = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(forwarded.aborted).toBe(true);
  });

  it('accepts a Request object and still bounds it', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const request = new Request('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', { method: 'POST' });
    const promise = outboundFetch(request, {}, 1_000);
    const assertion = expect(promise).rejects.toMatchObject({ name: 'TimeoutError', timeoutMs: 1_000 });

    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;

    expect(mockFetch).toHaveBeenCalledWith(request, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('names the host in the timeout error and falls back when the URL is unparseable', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const named = outboundFetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', {}, 100);
    const namedAssertion = expect(named).rejects.toThrow('Outbound request to bsky.social timed out after 100ms');

    const unnamed = outboundFetch('not-a-url', {}, 100);
    const unnamedAssertion = expect(unnamed).rejects.toThrow('Outbound request to unknown-host timed out after 100ms');

    await vi.advanceTimersByTimeAsync(100);
    await namedAssertion;
    await unnamedAssertion;
  });

  it('returns the response when the dependency answers in time', async () => {
    const response = new Response('{"ok":true}', { status: 200, headers: { 'x-test': '1' } });
    mockFetch.mockResolvedValue(response);

    const result = await outboundFetch('https://bsky.social/xrpc/com.atproto.server.getServiceAuth', {}, 1_000);

    expect(result.status).toBe(200);
    expect(result.headers.get('x-test')).toBe('1');
    await expect(result.json()).resolves.toEqual({ ok: true });
    expect(vi.getTimerCount()).toBe(0);
    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
  });

  it('keeps the deadline armed while the body drains, so a stalled transfer fails fast', async () => {
    mockFetch.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ start() {} }), { status: 200 }));

    const response = await outboundFetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', { method: 'POST' }, 1_000);
    const read = expect(response.text()).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(1_000);
    await read;

    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(true);
  });

  it('clears the deadline once the body is fully read', async () => {
    mockFetch.mockResolvedValue(new Response('body-bytes', { status: 200 }));

    const response = await outboundFetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', { method: 'POST' }, 60_000);
    await expect(response.text()).resolves.toBe('body-bytes');

    expect(vi.getTimerCount()).toBe(0);
  });
});
