import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

import { MintPersonaPhotoUploadResponseSchema } from '@/lib/contracts/personas';

vi.mock('@/lib/access', () => ({ assertAccessActive: vi.fn(async () => null) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({ applyRateLimit: vi.fn(async () => null), RATE_LIMITS: { signedVideoUpload: { name: 'signed' } } }));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => ({ capture: vi.fn(), captureAs: vi.fn() })) }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));
const fakes = vi.hoisted(() => ({ storage: null as unknown, store: null as unknown }));
vi.mock('@/lib/videos/upload-storage', () => ({ createVideoUploadStorage: vi.fn(() => fakes.storage) }));
vi.mock('@/lib/videos/signed-upload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/videos/signed-upload')>()),
  createSupabaseVideoUploadStore: vi.fn(() => fakes.store),
}));

import { POST } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { fakeUploadStorage, fakeUploadStore, type FakeStorage, type FakeStore } from '@/test/video-upload-fakes';

function request(body: unknown): Request {
  return new Request('https://post-engineer.com/api/persona/photo-upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  fakes.store = fakeUploadStore();
  fakes.storage = fakeUploadStorage(null);
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: 'user-1', accessToken: 't' }, error: null } as never);
});

describe('POST /api/persona/photo-upload-url', () => {
  it('mints a link under the caller prefix and returns no storage path or token', async () => {
    const response = await POST(request({ contentType: 'image/png', sizeBytes: 2048 }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(MintPersonaPhotoUploadResponseSchema.safeParse(payload).success).toBe(true);
    expect(payload).not.toHaveProperty('storagePath');
    expect(payload).not.toHaveProperty('token');
    const [signed] = (fakes.storage as FakeStorage).signed;
    expect(signed?.path).toMatch(/^user-1\/persona-photos\/[0-9a-f-]+\.png$/);
    expect(signed?.ttlMs).toBe(5 * 60 * 1000);
    expect([...(fakes.store as FakeStore).rows.values()][0]?.user_id).toBe('user-1');
  });

  it('refuses a caller without a session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: NextResponse.json({ success: false }, { status: 401 }) } as never);
    const response = await POST(request({ contentType: 'image/png', sizeBytes: 2048 }));
    expect(response.status).toBe(401);
    expect((fakes.storage as FakeStorage).signed).toEqual([]);
  });

  it('refuses a caller over the signed upload rate limit', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ success: false }, { status: 429 }) as never);
    const response = await POST(request({ contentType: 'image/png', sizeBytes: 2048 }));
    expect(response.status).toBe(429);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.signedVideoUpload, 'user-1');
    expect((fakes.storage as FakeStorage).signed).toEqual([]);
  });

  it('refuses a GIF and a photo over 10 MB', async () => {
    expect((await POST(request({ contentType: 'image/gif', sizeBytes: 10 }))).status).toBe(400);
    expect((await POST(request({ contentType: 'image/png', sizeBytes: 10 * 1024 * 1024 + 1 }))).status).toBe(413);
    expect((await POST(request({ contentType: 'image/png', sizeBytes: 10, path: 'x' }))).status).toBe(400);
  });

  it('never logs the signed link', async () => {
    const response = await POST(request({ contentType: 'image/png', sizeBytes: 2048 }));
    const { signedUrl } = (await response.json()) as { signedUrl: string };
    const logged = JSON.stringify([vi.mocked(logger.info).mock.calls, vi.mocked(logger.warn).mock.calls, vi.mocked(logger.error).mock.calls]);
    expect(logged).not.toContain(signedUrl);
  });
});
