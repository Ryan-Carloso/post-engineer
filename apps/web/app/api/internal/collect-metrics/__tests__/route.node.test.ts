import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signWakeupBody } from '@/lib/dispatch/signature';

const answerMetricsFire = vi.fn();
const fireDeps = { marker: 'deps' };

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
});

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

  it('collects for the one user the key names, with the fire version', async () => {
    answerMetricsFire.mockResolvedValue({ status: 200, outcome: 'collected', checked: 2, recorded: 3, truncated: false });
    const { POST } = await import('../route');
    const response = await POST(signedRequest(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'collected', checked: 2, recorded: 3, truncated: false });
    expect(answerMetricsFire).toHaveBeenCalledWith(fireDeps, USER, 7);
  });

  it('passes a re-arm failure through as 503 and answers 500 when the work throws', async () => {
    const { POST } = await import('../route');
    answerMetricsFire.mockResolvedValue({ status: 503, outcome: 'rearm_failed' });
    expect((await POST(signedRequest(body))).status).toBe(503);
    answerMetricsFire.mockRejectedValue(new Error('db down'));
    expect((await POST(signedRequest(body))).status).toBe(500);
  });
});
