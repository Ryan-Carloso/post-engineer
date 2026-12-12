import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signWakeupBody } from '@/lib/dispatch/signature';

const answerTokenFire = vi.fn();

vi.mock('@/lib/dispatch/token-fire', () => ({ answerTokenFire: (...args: unknown[]) => answerTokenFire(...args) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const ACCOUNT = '00000000-0000-4000-8000-0000000000c1';
const SECRET = 'route-secret';

function signedRequest(body: string, secret = SECRET, timestamp = String(Math.floor(Date.now() / 1000))): Request {
  return new Request('https://app.example/api/internal/refresh-token', {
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
  answerTokenFire.mockReset();
});

describe('POST /api/internal/refresh-token', () => {
  const body = JSON.stringify({ key: `token:${ACCOUNT}`, at: 5_000, version: 5_000 });

  it('rejects an unsigned, wrongly signed or stale request with 401 before touching the account', async () => {
    const { POST } = await import('../route');
    expect((await POST(signedRequest(body, 'other-secret'))).status).toBe(401);
    expect((await POST(new Request('https://app.example/x', { method: 'POST', body }))).status).toBe(401);
    expect((await POST(signedRequest(body, SECRET, String(Math.floor(Date.now() / 1000) - 600)))).status).toBe(401);
    expect(answerTokenFire).not.toHaveBeenCalled();
  });

  it('rejects a key of another kind and a malformed body with 400', async () => {
    const { POST } = await import('../route');
    expect((await POST(signedRequest(JSON.stringify({ key: `slot:${ACCOUNT}`, at: 1, version: 1 })))).status).toBe(400);
    expect((await POST(signedRequest('{"key":'))).status).toBe(400);
    expect(answerTokenFire).not.toHaveBeenCalled();
  });

  it('refreshes that one account at the alarm time and answers 200', async () => {
    const { POST } = await import('../route');
    answerTokenFire.mockResolvedValue('refreshed');
    const response = await POST(signedRequest(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'refreshed' });
    expect(answerTokenFire).toHaveBeenCalledWith(ACCOUNT, new Date(5_000));
  });

  it('answers 200 for an account already refreshed, gone, skipped or unauthorized', async () => {
    const { POST } = await import('../route');
    for (const outcome of ['not_due', 'row_changed', 'skipped', 'unauthorized']) {
      answerTokenFire.mockResolvedValueOnce(outcome);
      expect((await POST(signedRequest(body))).status).toBe(200);
    }
  });

  it('answers 500 for a transient failure so the Worker retries', async () => {
    const { POST } = await import('../route');
    answerTokenFire.mockResolvedValueOnce('failed');
    expect((await POST(signedRequest(body))).status).toBe(500);
    answerTokenFire.mockRejectedValueOnce(new Error('db down'));
    expect((await POST(signedRequest(body))).status).toBe(500);
  });
});
