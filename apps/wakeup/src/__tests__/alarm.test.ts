import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../index';
import { DELIVERY_TIMEOUT_MS, RETRY_BACKOFF_MS } from '../schedule';
import { RECORD_STORAGE_KEY } from '../wakeup';
import type { WakeupDeps } from '../wakeup';
import type { WakeupEnv } from '../cloudflare-types';
import { ORIGIN, SIGNING_SECRET, createHarness, deleteRequest, putRequest } from './fakes';

const SLOT_KEY = 'slot:00000000-0000-4000-8000-000000000001';
const AT = 1_700_000_000_000;

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function scripted(responses: Array<number | Error>) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init as RequestInit });
    const next = responses.shift();
    if (next === undefined) throw new Error('unexpected fetch');
    if (next instanceof Error) throw next;
    return new Response('{}', { status: next });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

async function scheduledHarness(deps: Partial<WakeupDeps>, key = SLOT_KEY, version = 3) {
  const h = createHarness(deps);
  const response = await worker.fetch(putRequest(key, { at: AT, version }), h.env);
  expect(response.status).toBe(200);
  return { h, entry: h.object(key) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('alarm delivery', () => {
  it('sends one signed POST to the route of the key kind', async () => {
    const { calls, fetchImpl } = scripted([204]);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.url).toBe(`${ORIGIN}/api/internal/publish-slot`);
    expect(call.init.method).toBe('POST');
    const headers = call.init.headers as Record<string, string>;
    const body = String(call.init.body);
    expect(JSON.parse(body)).toEqual({ key: SLOT_KEY, at: AT, version: 3 });
    expect(headers['content-type']).toBe('application/json');
    expect(headers['x-wakeup-timestamp']).toBe('1700000000');
    const expected = createHmac('sha256', SIGNING_SECRET).update(`${headers['x-wakeup-timestamp']}.${body}`).digest('hex');
    expect(headers['x-wakeup-signature']).toBe(expected);
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['media:video_upload:00000000-0000-4000-8000-000000000001', '/api/internal/expire-media'],
    ['media:slot_image:00000000-0000-4000-8000-000000000001', '/api/internal/expire-media'],
    ['token:00000000-0000-4000-8000-000000000001', '/api/internal/refresh-token'],
    ['metrics:00000000-0000-4000-8000-000000000001', '/api/internal/collect-metrics'],
  ])('posts %s to %s', async (key, route) => {
    const { calls, fetchImpl } = scripted([200]);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl }, key);
    await entry.wakeup.alarm();
    expect(calls.map((call) => call.url)).toEqual([`${ORIGIN}${route}`]);
  });

  it('does nothing when no record is stored', async () => {
    const { calls, fetchImpl } = scripted([]);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.state.storage.delete(RECORD_STORAGE_KEY);
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(0);
  });

  it('clears the record after a 2xx without touching the alarm', async () => {
    const { fetchImpl } = scripted([200]);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ cancelledVersion: 3, seq: 2 });
    expect(entry.state.storage.deleteAlarmCalls).toBe(0);
  });

  it('keeps a higher version that lands while the delivery is in flight', async () => {
    const rescheduledAt = AT + 3_600_000;
    let liveEnv: WakeupEnv | null = null;
    const fetchImpl = (async () => {
      if (liveEnv === null) throw new Error('harness not ready');
      const response = await worker.fetch(putRequest(SLOT_KEY, { at: rescheduledAt, version: 4 }), liveEnv);
      expect(response.status).toBe(200);
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    const { h, entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    liveEnv = h.env;
    await entry.wakeup.alarm();
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: rescheduledAt, version: 4, attempt: 0, seq: 2 });
    expect(entry.state.storage.alarm).toBe(rescheduledAt);
    expect(entry.state.storage.setAlarmCalls).toEqual([AT, rescheduledAt]);
    expect(entry.state.storage.deleteAlarmCalls).toBe(0);
  });

  it('keeps a same-version PUT that lands while a fire is in flight, so the next fire still delivers', async () => {
    const resyncedAt = AT + 1_800_000;
    let liveEnv: WakeupEnv | null = null;
    const bodies: string[] = [];
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(String(init?.body));
      if (bodies.length === 1) {
        if (liveEnv === null) throw new Error('harness not ready');
        const response = await worker.fetch(putRequest(SLOT_KEY, { at: resyncedAt, version: 3 }), liveEnv);
        expect(response.status).toBe(200);
      }
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    const { h, entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    liveEnv = h.env;
    await entry.wakeup.alarm();
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: resyncedAt, version: 3, attempt: 0, seq: 2 });
    expect(entry.state.storage.alarm).toBe(resyncedAt);
    await entry.wakeup.alarm();
    expect(bodies.map((body) => JSON.parse(body))).toEqual([
      { key: SLOT_KEY, at: AT, version: 3 },
      { key: SLOT_KEY, at: resyncedAt, version: 3 },
    ]);
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ cancelledVersion: 3, seq: 3 });
  });

  it('leaves the alarm to a same-version PUT that landed during a failing delivery', async () => {
    const resyncedAt = AT + 600_000;
    let liveEnv: WakeupEnv | null = null;
    const fetchImpl = (async () => {
      if (liveEnv === null) throw new Error('harness not ready');
      await worker.fetch(putRequest(SLOT_KEY, { at: resyncedAt, version: 3 }), liveEnv);
      return new Response(null, { status: 500 });
    }) as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { h, entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    liveEnv = h.env;
    await entry.wakeup.alarm();
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: resyncedAt, version: 3, attempt: 0, seq: 2 });
    expect(entry.state.storage.alarm).toBe(resyncedAt);
  });

  it('treats a duplicate delivery of the same write as harmless', async () => {
    const { calls, fetchImpl } = scripted([200, 200]);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(1);
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ cancelledVersion: 3, seq: 2 });
  });

  it('treats a 400 as permanent: cleared and no retry', async () => {
    const { calls, fetchImpl } = scripted([400]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(1);
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ cancelledVersion: 3, seq: 2 });
    expect(entry.state.storage.setAlarmCalls).toEqual([AT]);
    expect(errors).toHaveBeenCalled();
  });

  it.each([401, 403, 404])('arms the 30 s retry after a %i so the fire is not dropped', async (status) => {
    const { calls, fetchImpl } = scripted([status]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(1);
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT, version: 3, attempt: 1, seq: 2 });
    expect(entry.state.storage.setAlarmCalls).toEqual([AT, AT + RETRY_BACKOFF_MS[0]]);
    expect(entry.state.storage.deleteAlarmCalls).toBe(0);
  });

  it('retries instead of clearing the record when the route answers 401', async () => {
    const { calls, fetchImpl } = scripted([401]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(1);
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT, version: 3, attempt: 1, seq: 2 });
    expect(entry.state.storage.alarm).toBe(AT + 30_000);
    expect(entry.state.storage.deleteAlarmCalls).toBe(0);
  });
});

describe('alarm retries', () => {
  it('backs off after 5xx and keeps retrying every 6 h after the backoff steps are spent, so an outage never drops a post', async () => {
    let clock = AT;
    const failures = RETRY_BACKOFF_MS.length + 3;
    const { calls, fetchImpl } = scripted([...Array.from({ length: failures }, () => 503), 200]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { entry } = await scheduledHarness({ now: () => clock, fetch: fetchImpl });
    const storage = entry.state.storage;
    const gaps: number[] = [];
    for (let retry = 1; retry <= failures; retry++) {
      await expect(entry.wakeup.alarm()).resolves.toBeUndefined();
      expect(storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT, version: 3, attempt: retry, seq: retry + 1 });
      gaps.push((storage.alarm as number) - clock);
      clock = storage.alarm as number;
    }
    expect(gaps).toEqual([30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000, 21_600_000, 21_600_000, 21_600_000]);
    await expect(entry.wakeup.alarm()).resolves.toBeUndefined();
    expect(calls).toHaveLength(failures + 1);
    expect(storage.values.get(RECORD_STORAGE_KEY)).toEqual({ cancelledVersion: 3, seq: failures + 2 });
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(failures + 1);
  });

  it('arms the next 6 h retry when the logger throws after the backoff steps are spent', async () => {
    let clock = AT;
    const { fetchImpl } = scripted(Array.from({ length: RETRY_BACKOFF_MS.length + 1 }, () => 503));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { entry } = await scheduledHarness({ now: () => clock, fetch: fetchImpl });
    for (let retry = 1; retry <= RETRY_BACKOFF_MS.length; retry++) {
      await entry.wakeup.alarm();
      clock = entry.state.storage.alarm as number;
    }
    errors.mockImplementation(() => {
      throw new Error('logger down');
    });
    await expect(entry.wakeup.alarm()).resolves.toBeUndefined();
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({
      key: SLOT_KEY,
      at: AT,
      version: 3,
      attempt: RETRY_BACKOFF_MS.length + 1,
      seq: RETRY_BACKOFF_MS.length + 2,
    });
    expect(entry.state.storage.alarm).toBe(clock + 21_600_000);
  });

  it('stops the 6 h retries once a DELETE lands', async () => {
    let clock = AT;
    const { calls, fetchImpl } = scripted(Array.from({ length: RETRY_BACKOFF_MS.length + 1 }, () => 503));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { h, entry } = await scheduledHarness({ now: () => clock, fetch: fetchImpl });
    for (let retry = 1; retry <= RETRY_BACKOFF_MS.length + 1; retry++) {
      await entry.wakeup.alarm();
      clock = entry.state.storage.alarm as number;
    }
    const response = await worker.fetch(deleteRequest(SLOT_KEY, 3), h.env);
    expect(response.status).toBe(200);
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(RETRY_BACKOFF_MS.length + 1);
  });

  it('never throws when fetch rejects and schedules a retry', async () => {
    const { fetchImpl } = scripted([new TypeError('network down')]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await expect(entry.wakeup.alarm()).resolves.toBeUndefined();
    expect(entry.state.storage.alarm).toBe(AT + 30_000);
  });

  it('never throws when storage fails', async () => {
    const { fetchImpl } = scripted([]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    vi.spyOn(entry.state.storage, 'get').mockRejectedValue(new Error('storage unavailable'));
    await expect(entry.wakeup.alarm()).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
  });

  it('leaves the alarm to a newer PUT that landed during a failing delivery', async () => {
    let liveEnv: WakeupEnv | null = null;
    const fetchImpl = (async () => {
      if (liveEnv === null) throw new Error('harness not ready');
      await worker.fetch(putRequest(SLOT_KEY, { at: AT + 99, version: 9 }), liveEnv);
      return new Response(null, { status: 500 });
    }) as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { h, entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    liveEnv = h.env;
    await entry.wakeup.alarm();
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ key: SLOT_KEY, at: AT + 99, version: 9, attempt: 0, seq: 2 });
    expect(entry.state.storage.alarm).toBe(AT + 99);
    expect(entry.state.storage.setAlarmCalls).toEqual([AT, AT + 99]);
  });

  it('keeps a DELETE that lands while the delivery is in flight', async () => {
    let liveEnv: WakeupEnv | null = null;
    const fetchImpl = (async () => {
      if (liveEnv === null) throw new Error('harness not ready');
      await worker.fetch(deleteRequest(SLOT_KEY, 3), liveEnv);
      return new Response(null, { status: 200 });
    }) as typeof fetch;
    const { h, entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    liveEnv = h.env;
    await entry.wakeup.alarm();
    expect(entry.state.storage.values.get(RECORD_STORAGE_KEY)).toEqual({ cancelledVersion: 3, seq: 2 });
    expect(entry.state.storage.deleteAlarmCalls).toBe(1);
  });

  it('aborts a delivery that takes longer than 30 seconds and retries', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let seenSignal: AbortSignal | undefined;
    let markCalled: () => void = () => undefined;
    const called = new Promise<void>((resolve) => {
      markCalled = resolve;
    });
    const fetchImpl = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        seenSignal = init?.signal ?? undefined;
        seenSignal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        markCalled();
      })) as typeof fetch;
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    const pending = entry.wakeup.alarm();
    await called;
    await vi.advanceTimersByTimeAsync(DELIVERY_TIMEOUT_MS - 1);
    expect(seenSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBeUndefined();
    expect(seenSignal?.aborted).toBe(true);
    expect(entry.state.storage.alarm).toBe(AT + 30_000);
    expect(errors.mock.calls.some(([line]) => String(line).includes('AbortError'))).toBe(true);
  });

  it('retries when VERCEL_ORIGIN is misconfigured at alarm time', async () => {
    const { calls, fetchImpl } = scripted([]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { h, entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    h.env.VERCEL_ORIGIN = 'http://web.example.test';
    await entry.wakeup.alarm();
    expect(calls).toHaveLength(0);
    expect(entry.state.storage.alarm).toBe(AT + 30_000);
  });
});

describe('logging', () => {
  it('never logs the secret, the token or the signature', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => void lines.push(String(line)));
    const { calls, fetchImpl } = scripted([500, 200]);
    const { entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    await entry.wakeup.alarm();
    const signature = (calls[0].init.headers as Record<string, string>)['x-wakeup-signature'];
    const joined = lines.join('\n');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
    expect(joined).not.toContain(SIGNING_SECRET);
    expect(joined).not.toContain('test-api-token');
    expect(joined).not.toContain(signature);
  });
});

describe('alarm after delivery', () => {
  it('ignores a late duplicate PUT of the version that was already delivered', async () => {
    const { calls, fetchImpl } = scripted([200]);
    const { h, entry } = await scheduledHarness({ now: () => AT, fetch: fetchImpl });
    await entry.wakeup.alarm();
    const response = await worker.fetch(putRequest(SLOT_KEY, { at: AT, version: 3 }), h.env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: true });
    expect(entry.state.storage.setAlarmCalls).toEqual([AT]);
    expect(calls).toHaveLength(1);
  });
});
