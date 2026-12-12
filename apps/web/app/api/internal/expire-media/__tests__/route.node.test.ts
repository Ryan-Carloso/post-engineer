import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signWakeupBody } from '@/lib/dispatch/signature';

const answerMediaFire = vi.fn();

vi.mock('@/lib/dispatch/media-fire', () => ({ answerMediaFire: (...args: unknown[]) => answerMediaFire(...args) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const ID = '00000000-0000-4000-8000-0000000000a1';
const SECRET = 'route-secret';

function signedRequest(body: string, secret = SECRET, timestamp = String(Math.floor(Date.now() / 1000))): Request {
  return new Request('https://app.example/api/internal/expire-media', {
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
  answerMediaFire.mockReset();
});

describe('POST /api/internal/expire-media', () => {
  const body = JSON.stringify({ key: `media:video_upload:${ID}`, at: 1_000, version: 1_000 });

  it('rejects an unsigned, wrongly signed or stale request with 401 before touching the database', async () => {
    const { POST } = await import('../route');
    expect((await POST(signedRequest(body, 'other-secret'))).status).toBe(401);
    expect((await POST(new Request('https://app.example/x', { method: 'POST', body }))).status).toBe(401);
    expect((await POST(signedRequest(body, SECRET, String(Math.floor(Date.now() / 1000) - 600)))).status).toBe(401);
    expect(answerMediaFire).not.toHaveBeenCalled();
  });

  it('rejects a key of another kind with 400', async () => {
    const { POST } = await import('../route');
    const other = JSON.stringify({ key: `token:${ID}`, at: 1, version: 1 });
    expect((await POST(signedRequest(other))).status).toBe(400);
    expect(answerMediaFire).not.toHaveBeenCalled();
  });

  it('handles the upload or slot image named by the key at the alarm time', async () => {
    const { POST } = await import('../route');
    answerMediaFire.mockResolvedValue('removed');
    expect((await POST(signedRequest(body))).status).toBe(200);
    expect(answerMediaFire).toHaveBeenCalledWith({ kind: 'media', mediaKind: 'video_upload', id: ID }, new Date(1_000));
    const image = JSON.stringify({ key: `media:slot_image:${ID}`, at: 2_000, version: 2_000 });
    await POST(signedRequest(image));
    expect(answerMediaFire).toHaveBeenLastCalledWith({ kind: 'media', mediaKind: 'slot_image', id: ID }, new Date(2_000));
  });

  it('answers 200 for an early fire, a kept upload or a missing row', async () => {
    const { POST } = await import('../route');
    for (const outcome of ['not_expired', 'kept']) {
      answerMediaFire.mockResolvedValueOnce(outcome);
      const response = await POST(signedRequest(body));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ outcome });
    }
  });

  it('answers 500 so the Worker retries when removal failed or the database is down', async () => {
    const { POST } = await import('../route');
    answerMediaFire.mockResolvedValueOnce('failed');
    expect((await POST(signedRequest(body))).status).toBe(500);
    answerMediaFire.mockRejectedValueOnce(new Error('db down'));
    expect((await POST(signedRequest(body))).status).toBe(500);
  });
});
