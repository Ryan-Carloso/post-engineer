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

    await vi.advanceTimersByTimeAsync(999);
    expect(await Promise.race([promise.then(() => 'settled', () => 'settled'), Promise.resolve('pending')])).toBe('pending');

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

  it('short-circuits when the caller signal is already aborted', async () => {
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

  it('returns the response when the dependency answers in time', async () => {
    const response = new Response('{"ok":true}', { status: 200 });
    mockFetch.mockResolvedValue(response);

    const result = await outboundFetch('https://bsky.social/xrpc/com.atproto.server.getServiceAuth', {}, 1_000);
    expect(result).toBe(response);
    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
  });
});
