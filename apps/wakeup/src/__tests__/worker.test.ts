import { describe, expect, it } from 'vitest';
import worker from '../index';
import { RECORD_STORAGE_KEY } from '../wakeup';
import { createHarness, deleteRequest, putRequest } from './fakes';

const SLOT_KEY = 'slot:00000000-0000-4000-8000-000000000001';
const AT = 1_700_000_000_000;

function harness() {
  return createHarness({ now: () => AT - 60_000, fetch: async () => new Response(null, { status: 200 }) });
}

describe('authorization', () => {
  it('rejects a PUT without a token and sets no alarm', async () => {
    const h = harness();
    const response = await worker.fetch(putRequest(SLOT_KEY, { at: AT, version: 1 }, null), h.env);
    expect(response.status).toBe(401);
    expect(h.objects.size).toBe(0);
  });

  it('rejects a PUT with a wrong token and sets no alarm', async () => {
    const h = harness();
    const response = await worker.fetch(putRequest(SLOT_KEY, { at: AT, version: 1 }, 'wrong-token'), h.env);
    expect(response.status).toBe(401);
    expect(h.objects.size).toBe(0);
  });

  it('rejects a DELETE with a token that only shares a prefix', async () => {
    const h = harness();
    const response = await worker.fetch(deleteRequest(SLOT_KEY, 1, 'test-api'), h.env);
    expect(response.status).toBe(401);
  });

  it('refuses to work when VERCEL_ORIGIN is not https', async () => {
    const h = createHarness({}, { VERCEL_ORIGIN: 'http://web.example.test' });
    const response = await worker.fetch(putRequest(SLOT_KEY, { at: AT, version: 1 }), h.env);
    expect(response.status).toBe(500);
    expect(h.objects.size).toBe(0);
  });

  it('refuses to work when the signing secret is missing', async () => {
    const h = createHarness({}, { WAKEUP_SIGNING_SECRET: '' });
    const response = await worker.fetch(putRequest(SLOT_KEY, { at: AT, version: 1 }), h.env);
    expect(response.status).toBe(500);
  });
});

describe('routing', () => {
  it('answers 404 for other paths and 405 for other methods', async () => {
    const h = harness();
    const other = await worker.fetch(new Request('https://wakeup.example.test/v2/wakeups/x', { method: 'PUT' }), h.env);
    expect(other.status).toBe(404);
    const traversed = await worker.fetch(new Request(`https://wakeup.example.test/v1/wakeups/../${SLOT_KEY}`, { method: 'PUT' }), h.env);
    expect(traversed.status).toBe(404);
    const get = await worker.fetch(new Request(`https://wakeup.example.test/v1/wakeups/${SLOT_KEY}`), h.env);
    expect(get.status).toBe(405);
  });

  it.each([
    ['wrong prefix', 'post:00000000-0000-4000-8000-000000000001'],
    ['not a uuid', 'slot:not-a-uuid'],
    ['uppercase uuid', 'slot:00000000-0000-4000-8000-00000000000A'],
    ['media without a sub kind', 'media:00000000-0000-4000-8000-000000000001'],
    ['unknown media sub kind', 'media:avatar:00000000-0000-4000-8000-000000000001'],
    ['sub kind on a slot', 'slot:video_upload:00000000-0000-4000-8000-000000000001'],
    ['path traversal', 'slot:../x'],
    ['encoded slash', 'slot%3A..%2Fx'],
    ['origin smuggling', 'slot:00000000-0000-4000-8000-000000000001@evil.example'],
    ['trailing garbage', `${SLOT_KEY}x`],
    ['empty', ''],
    ['bad percent encoding', '%E0%A4%A'],
  ])('rejects a key with %s', async (_label, key) => {
    const h = harness();
    const response = await worker.fetch(putRequest(key, { at: AT, version: 1 }), h.env);
    expect(response.status).toBe(400);
    expect(h.objects.size).toBe(0);
  });

  it('accepts a percent-encoded key', async () => {
    const h = harness();
    const response = await worker.fetch(putRequest(encodeURIComponent(SLOT_KEY), { at: AT, version: 1 }), h.env);
    expect(response.status).toBe(200);
    expect(h.object(SLOT_KEY).state.storage.alarm).toBe(AT);
  });

  it.each([
    ['missing at', { version: 1 }],
    ['fractional at', { at: 1.5, version: 1 }],
    ['string version', { at: AT, version: '1' }],
    ['negative version', { at: AT, version: -1 }],
    ['an array', [AT, 1]],
    ['null', null],
  ])('rejects a body with %s', async (_label, body) => {
    const h = harness();
    const response = await worker.fetch(putRequest(SLOT_KEY, body), h.env);
    expect(response.status).toBe(400);
    expect(h.objects.size).toBe(0);
  });

  it('rejects a body that is not JSON', async () => {
    const h = harness();
    const request = new Request(`https://wakeup.example.test/v1/wakeups/${SLOT_KEY}`, {
      method: 'PUT',
      headers: { authorization: 'Bearer test-api-token' },
      body: '{not json',
    });
    expect((await worker.fetch(request, h.env)).status).toBe(400);
  });

  it.each(['', 'abc', '-1', '1.5'])('rejects a DELETE with version %j', async (version) => {
    const h = harness();
    const response = await worker.fetch(deleteRequest(SLOT_KEY, version), h.env);
    expect(response.status).toBe(400);
    expect(h.objects.size).toBe(0);
  });

  it('gives every key its own durable object', async () => {
    const h = harness();
    const other = 'token:00000000-0000-4000-8000-000000000002';
    await worker.fetch(putRequest(SLOT_KEY, { at: AT, version: 1 }), h.env);
    await worker.fetch(putRequest(other, { at: AT + 5, version: 1 }), h.env);
    expect(h.object(SLOT_KEY).state.storage.alarm).toBe(AT);
    expect(h.object(other).state.storage.alarm).toBe(AT + 5);
  });
});

describe('versioned scheduling', () => {
  async function put(h: ReturnType<typeof harness>, at: number, version: number) {
    const response = await worker.fetch(putRequest(SLOT_KEY, { at, version }), h.env);
    expect(response.status).toBe(200);
    return (await response.json()) as Record<string, unknown>;
  }

  async function remove(h: ReturnType<typeof harness>, version: number) {
    const response = await worker.fetch(deleteRequest(SLOT_KEY, version), h.env);
    expect(response.status).toBe(200);
    return (await response.json()) as Record<string, unknown>;
  }

  it('sets the alarm and stores the record', async () => {
    const h = harness();
    expect(await put(h, AT, 1)).toEqual({ scheduled: true, at: AT, version: 1 });
    const storage = h.object(SLOT_KEY).state.storage;
    expect(storage.setAlarmCalls).toEqual([AT]);
    expect(storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT, version: 1, attempt: 0, seq: 1 });
  });

  it('replaces the alarm on a newer PUT', async () => {
    const h = harness();
    await put(h, AT, 1);
    await put(h, AT + 1000, 2);
    const storage = h.object(SLOT_KEY).state.storage;
    expect(storage.alarm).toBe(AT + 1000);
    expect(storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT + 1000, version: 2, attempt: 0, seq: 2 });
  });

  it('ignores a PUT with a lower version', async () => {
    const h = harness();
    await put(h, AT, 5);
    expect(await put(h, AT + 1000, 4)).toEqual({ ignored: true });
    const storage = h.object(SLOT_KEY).state.storage;
    expect(storage.alarm).toBe(AT);
    expect(storage.setAlarmCalls).toEqual([AT]);
  });

  it('stores an equal-version PUT as a new write, so a re-sync during a fire is kept', async () => {
    const h = harness();
    await put(h, AT, 5);
    expect(await put(h, AT, 5)).toEqual({ scheduled: true, at: AT, version: 5 });
    const storage = h.object(SLOT_KEY).state.storage;
    expect(storage.setAlarmCalls).toEqual([AT, AT]);
    expect(storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT, version: 5, attempt: 0, seq: 2 });
  });

  it('removes the record and the alarm on DELETE', async () => {
    const h = harness();
    await put(h, AT, 2);
    expect(await remove(h, 2)).toEqual({ cancelled: true, version: 2 });
    const storage = h.object(SLOT_KEY).state.storage;
    expect(storage.alarm).toBeNull();
    expect(storage.deleteAlarmCalls).toBe(1);
    expect(storage.values.get(RECORD_STORAGE_KEY)).toEqual({ cancelledVersion: 2, seq: 2 });
  });

  it('ignores a DELETE with a lower version', async () => {
    const h = harness();
    await put(h, AT, 3);
    expect(await remove(h, 2)).toEqual({ ignored: true });
    const storage = h.object(SLOT_KEY).state.storage;
    expect(storage.alarm).toBe(AT);
    expect(storage.deleteAlarmCalls).toBe(0);
  });

  it('remembers a DELETE that came before any PUT', async () => {
    const h = harness();
    expect(await remove(h, 4)).toEqual({ cancelled: true, version: 4 });
    const storage = h.object(SLOT_KEY).state.storage;
    expect(storage.deleteAlarmCalls).toBe(1);
    expect(await put(h, AT, 3)).toEqual({ ignored: true });
    expect(await put(h, AT, 4)).toEqual({ ignored: true });
    expect(storage.alarm).toBeNull();
    expect(await put(h, AT + 7, 5)).toEqual({ scheduled: true, at: AT + 7, version: 5 });
    expect(storage.alarm).toBe(AT + 7);
    expect(storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT + 7, version: 5, attempt: 0, seq: 2 });
  });

  it('ignores PUTs at or below a cancelled version after DELETE', async () => {
    const h = harness();
    await put(h, AT, 1);
    await remove(h, 2);
    expect(await put(h, AT, 1)).toEqual({ ignored: true });
    expect(await put(h, AT, 2)).toEqual({ ignored: true });
    expect(await remove(h, 1)).toEqual({ ignored: true });
    expect(await put(h, AT + 3, 3)).toEqual({ scheduled: true, at: AT + 3, version: 3 });
    expect(h.object(SLOT_KEY).state.storage.alarm).toBe(AT + 3);
  });
});
