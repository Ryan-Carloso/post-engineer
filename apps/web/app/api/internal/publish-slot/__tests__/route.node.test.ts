import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signWakeupBody } from '@/lib/dispatch/signature';

const answerFiredSlot = vi.fn();
const afterCalls: Array<() => Promise<void>> = [];

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: (work: () => Promise<void>) => afterCalls.push(work) };
});
vi.mock('@/lib/publisher/fired-slot', () => ({ createRunOneDeps: () => ({}) }));
vi.mock('@/lib/publisher/run-one', () => ({ answerFiredSlot: (...args: unknown[]) => answerFiredSlot(...args) }));

const SLOT_ID = '00000000-0000-4000-8000-000000000001';
const SECRET = 'route-secret';

function signedRequest(body: string, secret = SECRET, timestamp = String(Math.floor(Date.now() / 1000))): Request {
  return new Request('https://app.example/api/internal/publish-slot', {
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
  answerFiredSlot.mockReset();
  afterCalls.length = 0;
});

import { logger } from '@/lib/logger';

describe('POST /api/internal/publish-slot', () => {
  const body = JSON.stringify({ key: `slot:${SLOT_ID}`, at: 1, version: 4 });

  it('rejects an unsigned or wrongly signed request with 401 before touching the database', async () => {
    const { POST } = await import('../route');
    expect((await POST(signedRequest(body, 'other-secret'))).status).toBe(401);
    expect((await POST(new Request('https://app.example/x', { method: 'POST', body }))).status).toBe(401);
    expect(answerFiredSlot).not.toHaveBeenCalled();
  });

  it('rejects an old timestamp with 401', async () => {
    const { POST } = await import('../route');
    expect((await POST(signedRequest(body, SECRET, String(Math.floor(Date.now() / 1000) - 600)))).status).toBe(401);
  });

  it('rejects a key of another kind with 400', async () => {
    const { POST } = await import('../route');
    const other = JSON.stringify({ key: `token:${SLOT_ID}`, at: 1, version: 4 });
    expect((await POST(signedRequest(other))).status).toBe(400);
  });

  it('answers 202 for a claim and runs the work after the response', async () => {
    const work = vi.fn(async () => undefined);
    answerFiredSlot.mockResolvedValue({ status: 202, outcome: 'claimed', work });
    const { POST } = await import('../route');
    const response = await POST(signedRequest(body));
    expect(response.status).toBe(202);
    expect(answerFiredSlot).toHaveBeenCalledWith({}, SLOT_ID, 4);
    expect(afterCalls).toEqual([work]);
  });

  it('passes through 503 for a locked row and answers 500 when the claim throws', async () => {
    const { POST } = await import('../route');
    answerFiredSlot.mockResolvedValue({ status: 503, outcome: 'locked' });
    expect((await POST(signedRequest(body))).status).toBe(503);
    answerFiredSlot.mockRejectedValue(new Error('db down'));
    const errorSpy = vi.spyOn(logger, 'error').mockReturnValue('log-id');
    try {
      const failed = await POST(signedRequest(body));
      expect(failed.status).toBe(500);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        '[POST /api/internal/publish-slot] 500 wake-up could not be handled; the Worker retries it',
        expect.objectContaining({ message: 'db down' }),
        expect.objectContaining({ route: 'POST /api/internal/publish-slot', code: 'INTERNAL_ERROR', key: `slot:${SLOT_ID}` }),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });
});
