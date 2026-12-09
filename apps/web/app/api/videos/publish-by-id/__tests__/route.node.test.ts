import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';
import { UploadContentResponseSchema } from '@/lib/contracts/media';

vi.mock('@/lib/access', () => ({ assertAccessActive: vi.fn(async () => null) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { signedVideoUpload: {}, publishById: {} },
}));
vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(() => ({ capture: vi.fn(), captureAs: vi.fn() })),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));
vi.mock('@/lib/upload/handlers', () => ({
  buildUploadErrorResponse: vi.fn(
    (error: unknown) =>
      NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'failed' }, { status: 500 }),
  ),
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
    createSupabaseVideoUploadStore: vi.fn(() => ({})),
  };
});
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({
    from: (table: string) =>
      table === 'personas'
        ? { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: '33333333-3333-4333-8333-333333333333' }, error: null }) }) }) }) }
        : { select: () => ({ eq: async () => ({ data: [{ provider: 'instagram', provider_account_id: 'ig-1' }], error: null }) }) },
  })),
}));
vi.mock('@/lib/videos/upload-slot-reference', () => ({ assertUploadNotScheduled: vi.fn(async () => undefined) }));
vi.mock('@/lib/videos/publish-uploaded', async () => {
  const { ValidationError } = await import('@/lib/errors');
  const { VideoUploadError } = await import('@/lib/videos/signed-upload');
  return {
    parsePublishBody: vi.fn((body: { personaId?: string; uploadId?: string; provider?: string; accountIds?: string[]; caption?: string; firstComment?: string }) => {
      if (body.personaId === undefined || body.personaId.trim() === '') throw new ValidationError('personaId is required: publish under a persona.', 'personaId');
      if (body.provider === 'instagram' && (body.firstComment === undefined || body.firstComment.trim() === '')) throw new ValidationError('firstComment is required: the selected network posts a first comment.', 'firstComment');
      if (body.uploadId === 'bad-id') throw new ValidationError('uploadId must be the id returned by the signed-upload mint step.', 'uploadId');
      if (body.caption === undefined && body.provider === 'instagram') throw new ValidationError('Caption is required', 'caption');
      return { personaId: body.personaId, uploadId: body.uploadId, provider: body.provider, accountIds: body.accountIds, caption: body.caption, firstComment: body.firstComment };
    }),
    publishUploadedVideo: vi.fn(async (_s: unknown, _st: unknown, _u: string, input: { uploadId: string }) => {
      if (input.uploadId === '99999999-9999-4999-8999-999999999999') {
        throw new VideoUploadError('This video upload was already used to publish.', 409, 'VIDEO_UPLOAD_CONSUMED');
      }
      return {
        success: true as const,
        provider: 'instagram' as const,
        results: [{ accountId: 'ig-1', success: true, postId: 'p1' }],
        logId: 'log-1',
      };
    }),
  };
});

vi.mock('@/lib/videos/upload-storage', () => ({ createVideoUploadStorage: vi.fn(() => ({})) }));

import { POST } from '../route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit } from '@/lib/rate-limit';
import { publishUploadedVideo } from '@/lib/videos/publish-uploaded';
import { VideoUploadError } from '@/lib/videos/signed-upload';
import { assertUploadNotScheduled } from '@/lib/videos/upload-slot-reference';
import { assertAccessActive } from '@/lib/access';

const UPLOAD_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '33333333-3333-4333-8333-333333333333';

function jsonRequest(body: Record<string, unknown>): Request {
  return new Request('https://post-engineer.com/api/videos/publish-by-id', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ personaId: PERSONA_ID, firstComment: 'Link in bio', ...body }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: 'user-uuid-1', accessToken: 'token' },
    error: null,
  } as never);
});

describe('POST /api/videos/publish-by-id', () => {
  it('publishes the claimed upload and returns per-account results', async () => {
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload.success).toBe(true);
    expect(payload.successCount).toBe(1);
    expect(UploadContentResponseSchema.safeParse(payload).success).toBe(true);
    expect(vi.mocked(publishUploadedVideo).mock.calls[0]?.[2]).toBe('user-uuid-1');
  });

  it('maps a consumed upload to 409', async () => {
    const response = await POST(
      jsonRequest({
        uploadId: '99999999-9999-4999-8999-999999999999',
        provider: 'instagram',
        accountIds: ['ig-1'],
        caption: 'hi',
      }),
    );
    expect(response.status).toBe(409);
    expect(((await response.json()) as Record<string, unknown>).code).toBe('VIDEO_UPLOAD_CONSUMED');
  });

  it('answers 409 and publishes nothing for an upload a scheduled slot holds', async () => {
    vi.mocked(assertUploadNotScheduled).mockRejectedValueOnce(
      new VideoUploadError('This video upload is already scheduled.', 409, 'VIDEO_UPLOAD_SCHEDULED'),
    );
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(409);
    expect(((await response.json()) as Record<string, unknown>).code).toBe('VIDEO_UPLOAD_SCHEDULED');
    expect(vi.mocked(assertUploadNotScheduled).mock.calls[0]?.slice(1)).toEqual(['user-uuid-1', UPLOAD_ID]);
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });

  it('rejects a malformed publish body with 400 before publishing', async () => {
    const response = await POST(jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'] }));
    expect(response.status).toBe(400);
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });

  it.each([
    ['personaId', { personaId: undefined }],
    ['firstComment', { firstComment: undefined }],
  ])('answers 400 naming %s and publishes nothing when it is missing', async (field, overrides) => {
    const response = await POST(jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi', ...overrides }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ field });
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated callers', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValueOnce({
      auth: null,
      error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }),
    } as never);
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(401);
  });

  it('returns 403 for an approval-mode API key without publishing', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValueOnce({
      auth: { userId: 'user-uuid-1', accessToken: 'token', isApiKey: true, approvalMode: 'approval' },
      error: null,
    } as never);
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(403);
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });

  it('returns 403 for an API key with no persona permission rows', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValueOnce({
      auth: { userId: 'user-uuid-1', accessToken: 'token', isApiKey: true, keyId: 'key-1', approvalMode: 'yolo' },
      error: null,
    } as never);
    vi.mocked(createSupabaseServiceClient).mockReturnValueOnce({
      from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
    } as never);
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(403);
    expect(((await response.json()) as Record<string, unknown>).error).toBe('API key has no persona permissions.');
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });

  it('rejects a body that is not JSON', async () => {
    const response = await POST(
      new Request('https://post-engineer.com/api/videos/publish-by-id', { method: 'POST', body: 'not json' }),
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as Record<string, unknown>).code).toBe('VIDEO_UPLOAD_INVALID_BODY');
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });

  it('returns the rate-limit response before publishing', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }) as never,
    );
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(429);
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });

  it('counts zero successes when the publish result has no per-account list', async () => {
    vi.mocked(publishUploadedVideo).mockResolvedValueOnce({
      success: true,
      provider: 'instagram',
      logId: 'log-1',
    } as never);
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as Record<string, unknown>).successCount).toBe(0);
  });

  it('maps an unexpected publish failure through the upload error response', async () => {
    vi.mocked(publishUploadedVideo).mockRejectedValueOnce(new Error('provider down'));
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(500);
    expect(((await response.json()) as Record<string, unknown>).error).toBe('provider down');
  });

  it('answers 402 and publishes nothing while the account has not joined the beta', async () => {
    vi.mocked(assertAccessActive).mockResolvedValueOnce(
      NextResponse.json({ success: false, code: 'BETA_ACCESS_REQUIRED' }, { status: 402 }) as never,
    );
    const response = await POST(
      jsonRequest({ uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'hi' }),
    );
    expect(response.status).toBe(402);
    expect(vi.mocked(assertAccessActive)).toHaveBeenCalledWith('user-uuid-1', expect.objectContaining({ route: expect.any(String) }));
    expect(vi.mocked(publishUploadedVideo)).not.toHaveBeenCalled();
  });
});
