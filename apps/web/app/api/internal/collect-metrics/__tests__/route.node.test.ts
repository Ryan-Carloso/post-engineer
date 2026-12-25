import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signWakeupBody } from '@/lib/dispatch/signature';

const answerMetricsFire = vi.fn();
const fireDeps = { marker: 'deps' };
const afterCalls: Array<() => Promise<void>> = [];

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: (work: () => Promise<void>) => afterCalls.push(work) };
});
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/metrics/metrics-fire-deps', () => ({ createMetricsFireDeps: () => fireDeps }));
vi.mock('@/lib/metrics/metrics-fire', () => ({ answerMetricsFire: (...args: unknown[]) => answerMetricsFire(...args) }));

const USER = '00000000-0000-4000-8000-0000000000aa';
const SECRET = 'route-secret';

function signedRequest(body: string, secret = SECRET, timestamp = String(Math.floor(Date.now() / 1000))): Request {
  return new Request('https://app.example/api/internal/collect-metrics', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-wakeup-timestamp': timestamp,
      'x-wakeup-signature': signWakeupBody(secret, timestamp, body),
    },
    body,
  });
}

beforeEach(() => {
  process.env.WAKEUP_URL = 'https://wakeup.example';
  process.env.WAKEUP_API_TOKEN = 'token';
  process.env.WAKEUP_SIGNING_SECRET = SECRET;
  answerMetricsFire.mockReset();
  afterCalls.length = 0;
});

import { logger } from '@/lib/logger';

describe('POST /api/internal/collect-metrics', () => {
  const body = JSON.stringify({ key: `metrics:${USER}`, at: 1, version: 7 });

  it('rejects an unsigned or wrongly signed request with 401 before reading anything', async () => {
    const { POST } = await import('../route');
    expect((await POST(signedRequest(body, 'other-secret'))).status).toBe(401);
    expect((await POST(new Request('https://app.example/x', { method: 'POST', body }))).status).toBe(401);
    expect(answerMetricsFire).not.toHaveBeenCalled();
  });

  it('rejects an old timestamp with 401', async () => {
    const { POST } = await import('../route');
    expect((await POST(signedRequest(body, SECRET, String(Math.floor(Date.now() / 1000) - 600)))).status).toBe(401);
  });

  it('rejects a key of another kind with 400', async () => {
    const { POST } = await import('../route');
    const other = JSON.stringify({ key: `slot:${USER}`, at: 1, version: 7 });
    expect((await POST(signedRequest(other))).status).toBe(400);
    expect(answerMetricsFire).not.toHaveBeenCalled();
  });

  it('answers 202 for the one user the key names, without waiting for the collection', async () => {
    const work = vi.fn(() => new Promise<void>(() => undefined));
    answerMetricsFire.mockResolvedValue({ status: 202, outcome: 'claimed', work });
    const { POST } = await import('../route');
    const response = await POST(signedRequest(body));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ outcome: 'claimed' });
    expect(answerMetricsFire).toHaveBeenCalledWith(fireDeps, USER, 7);
    expect(work).not.toHaveBeenCalled();
    expect(afterCalls).toEqual([work]);
  });

  it('runs the collection in after() once the response is sent', async () => {
    const work = vi.fn(async () => undefined);
    answerMetricsFire.mockResolvedValue({ status: 202, outcome: 'claimed', work });
    const { POST } = await import('../route');
    expect((await POST(signedRequest(body))).status).toBe(202);
    expect(afterCalls).toHaveLength(1);
    await afterCalls[0]();
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('treats a duplicate fire as a no-op with no background work', async () => {
    answerMetricsFire.mockResolvedValue({ status: 200, outcome: 'stale' });
    const { POST } = await import('../route');
    const response = await POST(signedRequest(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'stale' });
    expect(afterCalls).toEqual([]);
  });

  it('passes a repair failure through as 503 and answers 500 when the claim throws', async () => {
    const { POST } = await import('../route');
    answerMetricsFire.mockResolvedValue({ status: 503, outcome: 'rearm_failed' });
    expect((await POST(signedRequest(body))).status).toBe(503);
    expect(afterCalls).toEqual([]);
    answerMetricsFire.mockRejectedValue(new Error('db down'));
    vi.mocked(logger.error).mockClear();
    const failed = await POST(signedRequest(body));
    expect(failed.status).toBe(500);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      '[POST /api/internal/collect-metrics] 500 wake-up could not be handled; the Worker retries it',
      expect.objectContaining({ message: 'db down' }),
      expect.objectContaining({ route: 'POST /api/internal/collect-metrics', code: 'INTERNAL_ERROR', key: `metrics:${USER}` }),
    );
  });
});
