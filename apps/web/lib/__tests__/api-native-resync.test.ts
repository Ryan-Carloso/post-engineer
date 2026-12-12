import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resyncNativeSlot } from '../api-native-resync';

function stubFetch(response: Response | Error) {
  const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('resyncNativeSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the route to delete and schedule the item again', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await resyncNativeSlot('slot-1', { provider: 'youtube', accountId: 'acct-1' });
    expect(fetchMock).toHaveBeenCalledWith('/api/schedule/slots/slot-1/native/resync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'youtube', accountId: 'acct-1' }),
    });
  });

  it('percent-encodes the slot id', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await resyncNativeSlot('batch:s-1:slot:a/b', { provider: 'fanvue', accountId: 'fan-1' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/schedule/slots/batch%3As-1%3Aslot%3Aa%2Fb/native/resync');
  });

  it('throws the error the route reports with a non-2xx status', async () => {
    stubFetch(new Response(JSON.stringify({ error: 'The network refused the delete.' }), { status: 502 }));
    await expect(
      resyncNativeSlot('slot-1', { provider: 'facebook', accountId: 'page-1' }),
    ).rejects.toThrow('The network refused the delete.');
  });

  it('throws a fallback message when the failure has no body', async () => {
    stubFetch(new Response('nope', { status: 500 }));
    await expect(
      resyncNativeSlot('slot-1', { provider: 'youtube', accountId: 'acct-1' }),
    ).rejects.toThrow('Failed to reschedule the post on the network.');
  });

  it('throws when the route answers 200 without success', async () => {
    stubFetch(new Response(JSON.stringify({ success: false }), { status: 200 }));
    await expect(
      resyncNativeSlot('slot-1', { provider: 'youtube', accountId: 'acct-1' }),
    ).rejects.toThrow('Failed to reschedule the post on the network.');
  });

  it('propagates a network failure instead of pretending it worked', async () => {
    stubFetch(new Error('offline'));
    await expect(
      resyncNativeSlot('slot-1', { provider: 'youtube', accountId: 'acct-1' }),
    ).rejects.toThrow('offline');
  });
});
