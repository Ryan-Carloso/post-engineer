import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';
import { MintVideoUploadResponseSchema } from '@/lib/contracts/videos';

const afterTasks = vi.hoisted(() => [] as Array<() => Promise<void>>);
const serviceClient = vi.hoisted(() => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => Promise<void>) => {
    afterTasks.push(task);
  },
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => serviceClient) }));
vi.mock('@/lib/publisher/slot-media-sweep', () => ({ sweepExpiredSlotMedia: vi.fn(async () => 0) }));
vi.mock('@/lib/access', () => ({ assertAccessActive: vi.fn(async () => null) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { signedVideoUpload: {}, publishById: {} },
}));
const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureAs: vi.fn(),
  captureException: vi.fn(),
  captureExceptionAs: vi.fn(),
}));
vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(() => posthogMock),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));
vi.mock('@/lib/videos/signed-upload', () => {
  class VideoUploadError extends Error {
    constructor(
      message: string,
      public readonly status: number,
      public readonly code: string,
    ) {
      super(message);
      this.name = 'VideoUploadError';
    }
  }
  return {
    VideoUploadError,
    parseMintBody: vi.fn((body: { contentType?: string; sizeBytes?: number }) => {
      if (body.contentType !== 'video/mp4' && body.contentType !== 'video/quicktime') {
        throw new VideoUploadError('contentType must be video/mp4 or video/quicktime.', 400, 'VIDEO_UPLOAD_INVALID_CONTENT_TYPE');
      }
      if (typeof body.sizeBytes !== 'number' || body.sizeBytes <= 0) {
        throw new VideoUploadError('sizeBytes must be a positive integer.', 400, 'VIDEO_UPLOAD_INVALID_SIZE');
      }
      return { contentType: body.contentType, sizeBytes: body.sizeBytes };
    }),
    mintVideoUpload: vi.fn(async () => ({
      uploadId: '11111111-1111-4111-8111-111111111111',
      signedUrl: 'https://storage.test/upload/x?token=t',
      token: 'tok',
      storagePath: 'user-uuid-1/direct-uploads/x.mp4',
      expiresAt: '2026-11-12T00:15:00.000Z',
      maxBytes: 209715200,
    })),
    createSupabaseVideoUploadStore: vi.fn(() => ({})),
  };
});

vi.mock('@/lib/videos/upload-storage', () => ({ createVideoUploadStorage: vi.fn(() => ({})) }));

import { POST } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import { mintVideoUpload } from '@/lib/videos/signed-upload';
import { assertAccessActive } from '@/lib/access';
import { sweepExpiredSlotMedia } from '@/lib/publisher/slot-media-sweep';
import { logger } from '@/lib/logger';

async function runAfterTasks(): Promise<void> {
  await Promise.all(afterTasks.map((task) => task()));
}

function jsonRequest(body: unknown): Request {
  return new Request('https://post-engineer.com/api/videos/upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  afterTasks.length = 0;
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: 'user-uuid-1', accessToken: 'token' },
    error: null,
  } as never);
});

describe('POST /api/videos/upload-url', () => {
  it('mints a signed upload bound to the caller', async () => {
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 123 }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.success).toBe(true);
    expect(payload.uploadId).toBe('11111111-1111-4111-8111-111111111111');
    expect(MintVideoUploadResponseSchema.safeParse(payload).success).toBe(true);
    expect(payload.signedUrl).toContain('token=');
    expect(vi.mocked(mintVideoUpload).mock.calls[0]?.[2]).toBe('user-uuid-1');
  });

  it('attaches the returned upload_id to the success event and nothing else', async () => {
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 123 }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as Record<string, unknown>;
    await vi.waitFor(() => expect(posthogMock.captureAs).toHaveBeenCalledTimes(1));
    expect(posthogMock.captureAs).toHaveBeenCalledWith('user-uuid-1', 'video_upload_signed_url_created', {
      route: 'POST /api/videos/upload-url',
      status: 200,
      user_id: 'user-uuid-1',
      upload_id: payload.uploadId,
    });
    expect(payload.uploadId).toBe('11111111-1111-4111-8111-111111111111');
    expect(posthogMock.capture).not.toHaveBeenCalled();
  });

  it('sweeps up to 5 slot media expired for over an hour, only after the response', async () => {
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 123 }));
    expect(response.status).toBe(200);
    expect(sweepExpiredSlotMedia).not.toHaveBeenCalled();
    await runAfterTasks();
    expect(sweepExpiredSlotMedia).toHaveBeenCalledTimes(1);
    const mintedAt = vi.mocked(mintVideoUpload).mock.calls[0][4];
    const cutoff = new Date(mintedAt.getTime() - 60 * 60 * 1000);
    expect(sweepExpiredSlotMedia).toHaveBeenCalledWith(serviceClient, cutoff, 5);
  });

  it('keeps the mint successful when the slot media sweep fails', async () => {
    vi.mocked(sweepExpiredSlotMedia).mockRejectedValueOnce(new Error('db down'));
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 123 }));
    await expect(runAfterTasks()).resolves.toBeUndefined();
    expect(response.status).toBe(200);
    expect(MintVideoUploadResponseSchema.safeParse(await response.json()).success).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      '[after-response] expired slot media sweep failed',
      expect.objectContaining({ message: 'db down' }),
    );
  });

  it('rejects unauthenticated callers before minting', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValueOnce({
      auth: null,
      error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
    } as never);
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 1 }));
    expect(response.status).toBe(401);
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });

  it('rejects an invalid content type with a stable code', async () => {
    const response = await POST(jsonRequest({ contentType: 'image/png', sizeBytes: 1 }));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VIDEO_UPLOAD_INVALID_CONTENT_TYPE');
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });

  it('rejects a missing sizeBytes with a stable code', async () => {
    const response = await POST(jsonRequest({ contentType: 'video/mp4' }));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VIDEO_UPLOAD_INVALID_SIZE');
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });

  it('rejects a fractional sizeBytes with a stable code', async () => {
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 1.5 }));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VIDEO_UPLOAD_INVALID_SIZE');
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });

  it('rejects a missing contentType with a stable code', async () => {
    const response = await POST(jsonRequest({ sizeBytes: 1 }));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VIDEO_UPLOAD_INVALID_CONTENT_TYPE');
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });

  it('rejects a non-object JSON body with a stable code', async () => {
    const response = await POST(jsonRequest(['video/mp4', 1]));
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.code).toBe('VIDEO_UPLOAD_INVALID_BODY');
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });

  it('rejects a malformed JSON body', async () => {
    const response = await POST(
      new Request('https://post-engineer.com/api/videos/upload-url', { method: 'POST', body: 'not json' }),
    );
    expect(response.status).toBe(400);
  });

  it('returns the rate-limit response before minting', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }) as never,
    );
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 1 }));
    expect(response.status).toBe(429);
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });

  it('rethrows an unexpected mint failure', async () => {
    vi.mocked(mintVideoUpload).mockRejectedValueOnce(new Error('db down'));
    await expect(POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 1 }))).rejects.toThrow('db down');
    expect(afterTasks).toEqual([]);
    expect(sweepExpiredSlotMedia).not.toHaveBeenCalled();
  });

  it('answers 402 and does nothing while the account has not joined the beta', async () => {
    vi.mocked(assertAccessActive).mockResolvedValueOnce(
      NextResponse.json({ success: false, code: 'BETA_ACCESS_REQUIRED' }, { status: 402 }) as never,
    );
    const response = await POST(jsonRequest({ contentType: 'video/mp4', sizeBytes: 1 }));
    expect(response.status).toBe(402);
    expect(vi.mocked(assertAccessActive)).toHaveBeenCalledWith('user-uuid-1', expect.objectContaining({ route: expect.any(String) }));
    expect(vi.mocked(mintVideoUpload)).not.toHaveBeenCalled();
  });
});
