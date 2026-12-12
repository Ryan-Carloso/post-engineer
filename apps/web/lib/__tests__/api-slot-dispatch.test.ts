import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { retrySlotDispatch } from '../api-slot-dispatch';

function stubFetch(response: Response | Error) {
  const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('retrySlotDispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the dispatch route to set the wake-up for this slot', async () => {
    const fetchMock = stubFetch(json({ success: true, scheduled: true }));

    await retrySlotDispatch('slot-1');

    expect(fetchMock).toHaveBeenCalledWith('/api/schedule/slots/slot-1/dispatch', { method: 'POST' });
  });

  it('percent-encodes the slot id', async () => {
    const fetchMock = stubFetch(json({ success: true, scheduled: true }));

    await retrySlotDispatch('batch:s-1:slot:a/b');

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/schedule/slots/batch%3As-1%3Aslot%3Aa%2Fb/dispatch');
  });

  it('throws the error the route reports with a non-2xx status', async () => {
    stubFetch(json({ error: 'This post has no wake-up time to set.' }, 409));

    await expect(retrySlotDispatch('slot-1')).rejects.toThrow('This post has no wake-up time to set.');
  });

  it('throws a fallback message when the failure has no body', async () => {
    stubFetch(new Response('nope', { status: 502 }));

    await expect(retrySlotDispatch('slot-1')).rejects.toThrow('Failed to schedule the wake-up for this post.');
  });

  it('throws when the route answers 200 without a confirmed wake-up', async () => {
    stubFetch(json({ success: true, scheduled: false }));

    await expect(retrySlotDispatch('slot-1')).rejects.toThrow('Failed to schedule the wake-up for this post.');
  });

  it('propagates a network failure instead of pretending the wake-up was set', async () => {
    stubFetch(new Error('offline'));

    await expect(retrySlotDispatch('slot-1')).rejects.toThrow('offline');
  });
});
