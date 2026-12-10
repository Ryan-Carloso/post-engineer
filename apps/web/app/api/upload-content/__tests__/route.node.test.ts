import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const { mockRequireSupabaseSession, mockApplyRateLimit, mockHandleYoutubeUpload, mockHandleInstagramUpload, mockHandleBlueskyUpload, mockHandleLinkedinUpload, mockHandleRumbleUpload, mockBuildUploadErrorResponse, mockCreateSupabaseServiceClient, apiErrorReportingCalls } = vi.hoisted(() => {
  return {
    mockRequireSupabaseSession: vi.fn(),
    mockApplyRateLimit: vi.fn(),
    mockHandleYoutubeUpload: vi.fn(),
    mockHandleInstagramUpload: vi.fn(),
    mockHandleBlueskyUpload: vi.fn(),
    mockHandleLinkedinUpload: vi.fn(),
    mockHandleRumbleUpload: vi.fn(),
    mockBuildUploadErrorResponse: vi.fn(),
    mockCreateSupabaseServiceClient: vi.fn(),
    apiErrorReportingCalls: [] as unknown[][],
  };
});

const { mockAssertAccessActive } = vi.hoisted(() => ({ mockAssertAccessActive: vi.fn() }));
vi.mock('@/lib/access', () => ({
  assertAccessActive: (...args: unknown[]) => mockAssertAccessActive(...args),
}));

vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (...args: unknown[]) => {
    apiErrorReportingCalls.push(args);
    return args[1];
  },
  resolveReportingUserId: vi.fn(),
}));

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: (...args: unknown[]) => mockRequireSupabaseSession(...args),
}));

vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: {
    youtubeUpload: { name: 'youtube-upload', limit: 5, windowMs: 60_000 },
    instagramPost: { name: 'instagram-post', limit: 10, windowMs: 60_000 },
    pinterestUpload: { name: 'pinterest-upload', limit: 10, windowMs: 60_000 },
  },
  applyRateLimit: (...args: unknown[]) => mockApplyRateLimit(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    generateLogId: vi.fn(() => 'log-1'),
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    logUploadStart: vi.fn(),
  },
}));

const { mockHandleFacebookUpload, mockHandleThreadsUpload, mockHandleThreespeakUpload } = vi.hoisted(() => ({
  mockHandleFacebookUpload: vi.fn(),
  mockHandleThreadsUpload: vi.fn(),
  mockHandleThreespeakUpload: vi.fn(),
}));
vi.mock('@/lib/upload/facebook-handler', () => ({
  handleFacebookUpload: (...args: unknown[]) => mockHandleFacebookUpload(...args),
}));
vi.mock('@/lib/upload/rumble-handler', () => ({
  handleRumbleUpload: (...args: unknown[]) => mockHandleRumbleUpload(...args),
}));
vi.mock('@/lib/upload/threads-handler', () => ({
  handleThreadsUpload: (...args: unknown[]) => mockHandleThreadsUpload(...args),
}));
vi.mock('@/lib/upload/threespeak-handler', () => ({
  handleThreespeakUpload: (...args: unknown[]) => mockHandleThreespeakUpload(...args),
}));

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: (...args: unknown[]) => mockCreateSupabaseServiceClient(...args),
}));

vi.mock('@/lib/upload/handlers', () => ({
  handleYoutubeUpload: (...args: unknown[]) => mockHandleYoutubeUpload(...args),
  handleInstagramUpload: (...args: unknown[]) => mockHandleInstagramUpload(...args),
  buildUploadErrorResponse: (...args: unknown[]) => mockBuildUploadErrorResponse(...args),
}));
vi.mock('@/lib/upload/bluesky-handler', () => ({
  handleBlueskyUpload: (...args: unknown[]) => mockHandleBlueskyUpload(...args),
}));
vi.mock('@/lib/upload/linkedin-handler', () => ({
  handleLinkedinUpload: (...args: unknown[]) => mockHandleLinkedinUpload(...args),
}));

const { mockHasOversizeMedia } = vi.hoisted(() => ({ mockHasOversizeMedia: vi.fn(() => false) }));
vi.mock('@/lib/upload/upload-content-limits', () => ({
  UPLOAD_CONTENT_MAX_BODY_BYTES: 8192,
  hasOversizeMedia: mockHasOversizeMedia,
}));

import { logger } from '@/lib/logger';
import { RATE_LIMITS } from '@/lib/rate-limit';
import type { ValidationError } from '@/lib/errors';
import { POST } from '@/app/api/upload-content/route';
import { lyingContentLengthRequest, withoutContentLength } from '@/test/multipart-request';
import { UploadContentResponseSchema } from '@/lib/contracts/media';
import { multipartRequest } from '@/test/multipart-request';

const USER_ID = 'user-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_FIELDS = ['accountIds','igAccountIds','did','linkedinAccountIds','threadsAccountIds','facebookAccountIds','pinterestAccountIds','threespeakAccountIds','rumbleAccountIds','fanvueAccountIds','telegramAccountIds'];
const PROVIDERS = ['youtube','instagram','bluesky','linkedin','threads','facebook','pinterest','3speak','rumble','fanvue','telegram'];
function personaBindingClient(extra: Record<string, unknown> = {}, requiresApproval = false) {
  return {
    ...extra,
    from: (table: string) => ({
      select: () => ({
        eq: async () => table === 'api_key_persona_permissions'
          ? { data: [{ api_key_id: 'key-1', persona_id: PERSONA_ID, scopes: ['scripts:create','videos:upload','schedule','publish'], requires_approval: requiresApproval }], error: null }
          : { data: PROVIDERS.flatMap((provider) => ['acc-1','acc-2'].map((provider_account_id) => ({ provider, provider_account_id }))), error: null },
        in: async () => ({ data: [], error: null }),
      }),
    }),
  };
}
function personaOwnedClient(extra: Record<string, unknown> = {}, requiresApproval = false) {
  const base = personaBindingClient(extra, requiresApproval);
  return {
    ...base,
    from: (table: string) => table === 'personas'
      ? { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: PERSONA_ID }, error: null }) }) }) }) }
      : base.from(table),
  };
}
const API_SECRET = 'engine-shared-secret';

async function makeRequest(opts?: {
  provider?: string | null;
  authorization?: string;
  userId?: string;
  accountIds?: string[];
  scopeKey?: string;
  personaId?: string | null;
  firstComment?: string | null;
}): Promise<NextRequest> {
  const form = new FormData();
  if (opts?.provider !== null) form.append('provider', opts?.provider ?? 'youtube');
  if (opts?.personaId !== null) form.append('personaId', opts?.personaId ?? PERSONA_ID);
  if (opts?.firstComment !== null) form.append('firstComment', opts?.firstComment ?? 'Link in bio');
  if (opts?.provider === 'instagram') form.append('caption', 'hello');
  if (opts?.userId) form.append('userId', opts.userId);
  if (opts?.accountIds === undefined) {
    for (const field of ACCOUNT_FIELDS) form.append(field, 'acc-1');
  }
  for (const accountId of opts?.accountIds ?? []) form.append('accountIds', accountId);
  if (opts?.scopeKey) form.append('publishScopeKey', opts.scopeKey);
  const req = new NextRequest(await multipartRequest('http://localhost/api/upload-content', form));
  if (opts?.authorization) req.headers.set('authorization', opts.authorization);
  return req;
}

describe('POST /api/upload-content', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: USER_ID, accessToken: 'sb-token' },
      error: null,
    });
    mockApplyRateLimit.mockResolvedValue(null);
    mockAssertAccessActive.mockResolvedValue(null);
    mockCreateSupabaseServiceClient.mockReturnValue(personaOwnedClient());
    mockHandleYoutubeUpload.mockResolvedValue({ success: true, provider: 'youtube', results: [] });
    mockHandleInstagramUpload.mockResolvedValue({ success: true, provider: 'instagram', results: [] });
    mockHandleBlueskyUpload.mockResolvedValue({ success: true, provider: 'bluesky', results: [] });
    mockHandleLinkedinUpload.mockResolvedValue({ success: true, provider: 'linkedin', results: [] });
  });

  it('returns 401 without a session', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    });

    const res = await POST(await makeRequest());
    expect(res.status).toBe(401);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

  it.each([
    ['personaId', { personaId: null }],
    ['personaId', { personaId: 'not-a-uuid' }],
    ['firstComment', { firstComment: null }],
    ['firstComment', { firstComment: '   ' }],
  ])('answers 400 naming %s and publishes nothing when it is missing or blank', async (field, opts) => {
    mockBuildUploadErrorResponse.mockImplementation((error: unknown) =>
      NextResponse.json(
        { success: false, error: error instanceof Error ? error.message : 'failed', field: (error as { field?: string }).field },
        { status: 400 },
      ),
    );
    const res = await POST(await makeRequest(opts));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field });
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

  it('uses the user session and forwards the userId to the handler', async () => {
    const res = await POST(await makeRequest());

    expect(res.status).toBe(200);
    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
    const [, userId] = mockHandleYoutubeUpload.mock.calls[0] as unknown[];
    expect(userId).toBe(USER_ID);
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith('[upload-content] request recebido', {
      logId: 'log-1',
      metadata: { provider: 'youtube', userId: USER_ID, fields: ['provider', 'personaId', 'firstComment', ...ACCOUNT_FIELDS] },
    });
    expect(vi.mocked(logger.logUploadStart)).toHaveBeenCalledWith('log-1', {
      endpoint: '/api/upload-content',
      method: 'POST',
      timestamp: expect.any(String),
    });
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith('[upload-content] handler finalizado', {
      provider: 'youtube',
      success: true,
      logId: 'log-1',
    });
  });

  it('answers 402 and publishes nothing for a session caller who has not joined the beta', async () => {
    mockAssertAccessActive.mockResolvedValueOnce(
      NextResponse.json({ success: false, code: 'BETA_ACCESS_REQUIRED' }, { status: 402 }),
    );

    const res = await POST(await makeRequest());

    expect(res.status).toBe(402);
    expect(mockAssertAccessActive).toHaveBeenCalledWith(USER_ID, { route: 'POST /api/upload-content' });
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

  it('no longer accepts the removed engine shared secret', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    });
    vi.stubEnv('MONEYPRINT_API_SECRET', API_SECRET);

    const res = await POST(await makeRequest({
      authorization: `Bearer ${API_SECRET}`,
      userId: 'engine-owner',
    }));

    expect(res.status).toBe(401);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

  it('ignores a form userId and publishes for the session user', async () => {
    const res = await POST(await makeRequest({ userId: 'someone-else' }));

    expect(res.status).toBe(200);
    expect(mockHandleYoutubeUpload.mock.calls[0]?.[1]).toBe(USER_ID);
    expect(mockRequireSupabaseSession).toHaveBeenCalledTimes(1);
  });

  it('applies the access gate for an API-key caller', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: 'key-user', accessToken: 'pe_live_abc123', isApiKey: true, keyId: 'key-1', personaIds: null, approvalMode: 'yolo' },
      error: null,
    });

    const res = await POST(await makeRequest());

    expect(res.status).toBe(200);
    expect(mockAssertAccessActive).toHaveBeenCalledWith('key-user', {
      route: 'POST /api/upload-content',
    });
    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
  });

  it('rejects an approval-mode API key without publishing', async () => {
    mockCreateSupabaseServiceClient.mockReturnValue(personaOwnedClient({}, true));
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: 'key-user', accessToken: 'pe_live_abc123', isApiKey: true, keyId: 'key-1', approvalMode: 'approval' },
      error: null,
    });

    const res = await POST(await makeRequest());

    expect(res.status).toBe(403);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    expect(mockApplyRateLimit).not.toHaveBeenCalled();
  });

  it('rate limits with the youtube profile and the caller id', async () => {
    const req = await makeRequest();

    await POST(req);

    expect(mockApplyRateLimit).toHaveBeenCalledWith(req, RATE_LIMITS.youtubeUpload, USER_ID);
    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
  });

  it('uses the pinterest upload profile for pinterest', async () => {
    const req = await makeRequest({ provider: 'pinterest' });

    await POST(req);

    expect(mockApplyRateLimit).toHaveBeenCalledWith(req, RATE_LIMITS.pinterestUpload, USER_ID);
    expect(mockApplyRateLimit).toHaveBeenCalledTimes(1);
  });

  it('refuses the removed engine secret before reading the body', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    });
    const formData = vi.spyOn(Request.prototype, 'formData');

    const res = await POST(await makeRequest({
      authorization: `Bearer ${API_SECRET}`,
      userId: 'engine-owner',
    }));

    expect(res.status).toBe(401);
    expect(formData).not.toHaveBeenCalled();
    expect(mockRequireSupabaseSession).toHaveBeenCalled();
    formData.mockRestore();
  });

  it('does not run the access gate for a denied caller', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    });

    await POST(await makeRequest());

    expect(mockAssertAccessActive).not.toHaveBeenCalled();
    expect(mockApplyRateLimit).not.toHaveBeenCalled();
  });

  it('logs nothing when authentication fails', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    });

    await POST(await makeRequest());

    expect(vi.mocked(logger.info)).not.toHaveBeenCalled();
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

  it('rejects an empty provider without calling a handler', async () => {
    mockBuildUploadErrorResponse.mockReturnValue(
      NextResponse.json({ success: false }, { status: 400 }),
    );

    const res = await POST(await makeRequest({ provider: '' }));

    expect(res.status).toBe(400);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

  it('answers its own 401 when the session check denies without an error response', async () => {
    mockRequireSupabaseSession.mockResolvedValue({ auth: null, error: null });
    const formData = vi.spyOn(Request.prototype, 'formData');

    const res = await POST(await makeRequest());

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Authentication required.' });
    expect(formData).not.toHaveBeenCalled();
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    formData.mockRestore();
  });

  it('refuses a bearer that is not a valid API key', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    });

    const res = await POST(await makeRequest({ authorization: 'Bearer post-engineer_some-key' }));

    expect(res.status).toBe(401);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ success: false });
  });

  it('returns the authentication-required fallback when the auth helper yields no auth and no error', async () => {
    mockRequireSupabaseSession.mockResolvedValue({ auth: null, error: null });

    const res = await POST(await makeRequest());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Authentication required.' });
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

  describe('body gate', () => {
    const URL_ = 'http://localhost/api/upload-content';

    it('answers 401 for an unauthenticated large body without reading the body', async () => {
      mockRequireSupabaseSession.mockResolvedValue({
        auth: null,
        error: NextResponse.json({ success: false }, { status: 401 }),
      });
      const formData = vi.spyOn(Request.prototype, 'formData');
      const request = new NextRequest(await lyingContentLengthRequest(URL_, 65536, 65536));

      const res = await POST(request);

      expect(res.status).toBe(401);
      expect(formData).not.toHaveBeenCalled();
      expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
      formData.mockRestore();
    });

    it('answers 401 for an invalid bearer token with a large body without reading the body', async () => {
      mockRequireSupabaseSession.mockResolvedValue({
        auth: null,
        error: NextResponse.json({ success: false }, { status: 401 }),
      });
      const formData = vi.spyOn(Request.prototype, 'formData');
      const request = new NextRequest(
        await lyingContentLengthRequest(URL_, 65536, 65536, { authorization: 'Bearer wrong-secret' }),
      );

      const res = await POST(request);

      expect(res.status).toBe(401);
      expect(formData).not.toHaveBeenCalled();
      formData.mockRestore();
    });

    it('answers 413 before parsing when Content-Length is over the cap', async () => {
      const formData = vi.spyOn(Request.prototype, 'formData');
      const request = new NextRequest(await withoutContentLength(URL_, { 'content-length': '8193' }));

      const res = await POST(request);

      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ success: false, code: 'PAYLOAD_TOO_LARGE' });
      expect(formData).not.toHaveBeenCalled();
      expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
      expect(mockApplyRateLimit).not.toHaveBeenCalled();
      formData.mockRestore();
    });

    it('answers 413 VIDEO_UPLOAD_TOO_LARGE when a media part is over the video limit', async () => {
      mockHasOversizeMedia.mockReturnValueOnce(true);
      const form = new FormData();
      form.append('provider', 'youtube');
      const encoded = new Request(URL_, { method: 'POST', body: form });
      const body = await encoded.arrayBuffer();
      const request = new NextRequest(
        new Request(URL_, {
          method: 'POST',
          headers: { 'content-type': encoded.headers.get('content-type') ?? '', 'content-length': String(body.byteLength) },
          body,
        }),
      );

      const res = await POST(request);

      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({
        success: false,
        code: 'VIDEO_UPLOAD_TOO_LARGE',
        error: 'Video is too large. Maximum is 200 MB.',
      });
      expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    });

    it('aborts a body larger than its declared Content-Length', async () => {
      const request = new NextRequest(await lyingContentLengthRequest(URL_, 65536, 200));

      const res = await POST(request);

      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ success: false, code: 'PAYLOAD_TOO_LARGE' });
      expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    });

    it('answers 411 when Content-Length is missing', async () => {
      const request = new NextRequest(await withoutContentLength(URL_));

      const res = await POST(request);

      expect(res.status).toBe(411);
      expect(await res.json()).toMatchObject({ success: false, code: 'LENGTH_REQUIRED' });
      expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    });
  });

  it('registers the route label with the API error-reporting wrapper', () => {
    expect(apiErrorReportingCalls).toEqual([
      ['POST /api/upload-content', expect.any(Function), { getUserId: expect.any(Function) }],
    ]);
  });

  it('returns 400 when provider is missing', async () => {
    const req = await makeRequest({ provider: null });
    mockBuildUploadErrorResponse.mockReturnValue(
      NextResponse.json({ success: false, error: 'bad provider' }, { status: 400 }),
    );

    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(mockBuildUploadErrorResponse).toHaveBeenCalled();
  });

  it('rejects an unknown provider listing the supported providers (no hardcode)', async () => {
    const req = await makeRequest({ provider: 'tiktok' });
    mockBuildUploadErrorResponse.mockReturnValue(
      NextResponse.json({ success: false, error: 'bad provider' }, { status: 400 }),
    );

    const res = await POST(req);

    expect(res.status).toBe(400);
    expect(mockBuildUploadErrorResponse).toHaveBeenCalled();
    const err = mockBuildUploadErrorResponse.mock.calls[0][0] as Error;
    expect(err.message).toBe('Invalid provider. Use one of: youtube, instagram, bluesky, linkedin, threads, facebook, pinterest, 3speak, rumble, fanvue, telegram');
    expect((err as ValidationError).field).toBe('provider');
  });

  it('applies the per-user rate limit', async () => {
    const limited = NextResponse.json({ success: false }, { status: 429 });
    mockApplyRateLimit.mockResolvedValue(limited);

    const res = await POST(await makeRequest());
    expect(res.status).toBe(429);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    const [, profile, identity] = mockApplyRateLimit.mock.calls[0] as unknown[];
    expect(identity).toBe(USER_ID);
    expect(profile).toBe(RATE_LIMITS.youtubeUpload);
  });

  it('handles the instagram upload', async () => {
    const res = await POST(await makeRequest({ provider: 'instagram' }));

    expect(mockHandleInstagramUpload).toHaveBeenCalledTimes(1);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    const body = (await res.json()) as { success: boolean; provider: string };
    expect(body).toEqual({ success: true, provider: 'instagram', results: [] });
    expect(UploadContentResponseSchema.safeParse(body).success).toBe(true);
    const [, profile] = mockApplyRateLimit.mock.calls[0] as unknown[];
    expect(profile).toBe(RATE_LIMITS.instagramPost);
  });

  it('handles the bluesky upload', async () => {
    const res = await POST(await makeRequest({ provider: 'bluesky' }));

    expect(mockHandleBlueskyUpload).toHaveBeenCalledTimes(1);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    expect(mockHandleInstagramUpload).not.toHaveBeenCalled();
    expect(mockHandleLinkedinUpload).not.toHaveBeenCalled();
    const body = (await res.json()) as { success: boolean; provider: string };
    expect(body).toEqual({ success: true, provider: 'bluesky', results: [] });
  });

  it('handles the linkedin upload', async () => {
    const res = await POST(await makeRequest({ provider: 'linkedin' }));

    expect(mockHandleLinkedinUpload).toHaveBeenCalledTimes(1);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    expect(mockHandleInstagramUpload).not.toHaveBeenCalled();
    expect(mockHandleBlueskyUpload).not.toHaveBeenCalled();
    const body = (await res.json()) as { success: boolean; provider: string };
    expect(body).toEqual({ success: true, provider: 'linkedin', results: [] });
  });

  it('handles the facebook upload with the caller as the Page owner', async () => {
    mockHandleFacebookUpload.mockResolvedValue({ success: true, results: [{ accountId: '111', success: true, postId: 'vid-1' }] });
    const res = await POST(await makeRequest({ provider: 'facebook' }));

    expect(mockHandleFacebookUpload).toHaveBeenCalledTimes(1);
    const [formData, userId] = mockHandleFacebookUpload.mock.calls[0] as [FormData, string];
    expect(formData.get('provider')).toBe('facebook');
    expect(userId).toBe(USER_ID);
    expect(mockHandleThreadsUpload).not.toHaveBeenCalled();
    expect(mockHandleInstagramUpload).not.toHaveBeenCalled();
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    const facebookBody = await res.json();
    expect(facebookBody).toEqual({ success: true, results: [{ accountId: '111', success: true, postId: 'vid-1' }] });
    expect(UploadContentResponseSchema.safeParse(facebookBody).success).toBe(true);
  });

  it('handles the 3speak upload with the caller as the Hive owner', async () => {
    mockHandleThreespeakUpload.mockResolvedValue({ success: true, results: [{ accountId: 'alice', success: true, postId: 'video-1' }] });
    const res = await POST(await makeRequest({ provider: '3speak' }));

    expect(mockHandleThreespeakUpload).toHaveBeenCalledTimes(1);
    const [formData, userId] = mockHandleThreespeakUpload.mock.calls[0] as [FormData, string];
    expect(formData.get('provider')).toBe('3speak');
    expect(userId).toBe(USER_ID);
    expect(mockHandleFacebookUpload).not.toHaveBeenCalled();
    expect(mockHandleInstagramUpload).not.toHaveBeenCalled();
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ success: true, results: [{ accountId: 'alice', success: true, postId: 'video-1' }] });
  });

  it('handles the rumble upload with the caller as the channel owner', async () => {
    mockHandleRumbleUpload.mockResolvedValue({ success: true, results: [{ accountId: 'chan-1', success: true, postId: 'vid-1' }] });
    const res = await POST(await makeRequest({ provider: 'rumble' }));

    expect(mockHandleRumbleUpload).toHaveBeenCalledTimes(1);
    const [formData, userId] = mockHandleRumbleUpload.mock.calls[0] as [FormData, string];
    expect(formData.get('provider')).toBe('rumble');
    expect(userId).toBe(USER_ID);
    expect(mockHandleFacebookUpload).not.toHaveBeenCalled();
    expect(mockHandleThreadsUpload).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ success: true, results: [{ accountId: 'chan-1', success: true, postId: 'vid-1' }] });
  });

  it('responds with a handled error when the handler throws', async () => {
    mockHandleYoutubeUpload.mockRejectedValue(new Error('boom'));
    mockBuildUploadErrorResponse.mockReturnValue(
      NextResponse.json({ success: false, error: 'boom' }, { status: 500 }),
    );

    const res = await POST(await makeRequest());
    expect(res.status).toBe(500);
    expect(mockBuildUploadErrorResponse).toHaveBeenCalled();
  });

  it('passes the thrown value as the logger cause when the handler throws a non-Error', async () => {
    mockHandleYoutubeUpload.mockRejectedValue('string-boom');
    mockBuildUploadErrorResponse.mockReturnValue(
      NextResponse.json({ success: false, error: 'boom' }, { status: 500 }),
    );

    const res = await POST(await makeRequest());
    expect(res.status).toBe(500);
    expect(mockBuildUploadErrorResponse).toHaveBeenCalled();
    expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
      '[upload-content] ERRO',
      'string-boom',
      expect.objectContaining({ logId: expect.any(String) }),
    );
  });
});

describe('POST /api/upload-content with a personal API key', () => {
  const KEY_USER = 'api-key-user';

  beforeEach(() => {
    vi.clearAllMocks();
    mockApplyRateLimit.mockResolvedValue(null);
    mockCreateSupabaseServiceClient.mockReturnValue(personaOwnedClient());
    mockHandleYoutubeUpload.mockResolvedValue({ success: true, provider: 'youtube', results: [] });
    mockHandleBlueskyUpload.mockResolvedValue({ success: true, provider: 'bluesky', results: [] });
    mockHandleLinkedinUpload.mockResolvedValue({ success: true, provider: 'linkedin', results: [] });
  });

  it('passes the request to requireSupabaseSession so personal API keys are accepted', async () => {
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: KEY_USER, accessToken: 'pe_live_abc123', isApiKey: true, keyId: 'key-1', personaIds: null, approvalMode: 'yolo' },
      error: null,
    });

    const req = await makeRequest({ userId: 'someone-else' });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(mockRequireSupabaseSession).toHaveBeenCalledTimes(1);
    expect(mockRequireSupabaseSession.mock.calls[0][0]).toBe(req);
    const [, userId] = mockHandleYoutubeUpload.mock.calls[0] as unknown[];
    expect(userId).toBe(KEY_USER);
  });

  it('returns 403 for an approval-mode API key without publishing', async () => {
    mockCreateSupabaseServiceClient.mockReturnValue(personaOwnedClient({}, true));
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: KEY_USER, accessToken: 'pe_live_abc123', isApiKey: true, keyId: 'key-1', approvalMode: 'approval' },
      error: null,
    });

    const res = await POST(await makeRequest({ userId: 'someone-else' }));

    expect(res.status).toBe(403);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
  });

});

type LedgerRow = {
  status: 'in_progress' | 'published' | 'failed' | 'unknown';
  leaseUntil: number | null;
  token: string | null;
  result: Record<string, unknown> | null;
  userId: string | null;
  error?: string;
};

function makeLedgerFake() {
  const rows = new Map<string, LedgerRow>();
  const failRecordKeys = new Set<string>();
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'claim_publish_ledger') {
      const key = args.p_key as string;
      const row = rows.get(key);
      if (row === undefined) {
        rows.set(key, {
          status: 'in_progress',
          leaseUntil: Date.now() + (args.p_lease_seconds as number) * 1000,
          token: args.p_token as string,
          result: null,
          userId: args.p_user_id as string,
        });
        return { data: { outcome: 'claimed' }, error: null };
      }
      if (row.userId !== args.p_user_id) {
        return { data: { outcome: 'forbidden' }, error: null };
      }
      if (row.status === 'published') {
        return { data: { outcome: 'published', result: row.result }, error: null };
      }
      if (row.status === 'unknown') {
        return { data: { outcome: 'unknown' }, error: null };
      }
      if (row.status === 'in_progress' && row.leaseUntil !== null && row.leaseUntil > Date.now()) {
        return { data: { outcome: 'in_progress' }, error: null };
      }
      row.status = 'in_progress';
      row.leaseUntil = Date.now() + (args.p_lease_seconds as number) * 1000;
      row.token = args.p_token as string;
      row.result = null;
      return { data: { outcome: 'claimed' }, error: null };
    }
    if (fn === 'record_publish_ledger') {
      const key = args.p_key as string;
      if (failRecordKeys.has(key)) {
        return { data: null, error: { message: 'db down' } };
      }
      const row = rows.get(key);
      if (row === undefined || row.token !== args.p_token || row.status !== 'in_progress') {
        return { data: false, error: null };
      }
      row.status = args.p_status as 'published' | 'failed';
      row.result = (args.p_result as Record<string, unknown> | null) ?? null;
      row.leaseUntil = null;
      return { data: true, error: null };
    }
    if (fn === 'mark_publish_unknown') {
      const key = args.p_key as string;
      const row = rows.get(key);
      if (row === undefined || row.token !== args.p_token || row.status !== 'in_progress') {
        return { data: false, error: null };
      }
      row.status = 'unknown';
      row.leaseUntil = null;
      row.error = args.p_error as string;
      return { data: true, error: null };
    }
    if (fn === 'touch_publish_ledger') {
      const key = args.p_key as string;
      const row = rows.get(key);
      if (row === undefined || row.token !== args.p_token || row.status !== 'in_progress') {
        return { data: false, error: null };
      }
      row.leaseUntil = Date.now() + (args.p_lease_seconds as number) * 1000;
      return { data: true, error: null };
    }
    throw new Error(`unexpected rpc ${fn}`);
  });
  return { rows, rpc, failRecordKeys };
}

const SCOPE_KEY = 'slot:slot-1:video:v.mp4';
const ledgerKey = (accountId: string): string => `publish:${SCOPE_KEY}:youtube:${accountId}`;

describe('POST /api/upload-content with a publish scope key', () => {
  let ledger: ReturnType<typeof makeLedgerFake>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireSupabaseSession.mockResolvedValue({
      auth: { userId: USER_ID, accessToken: 'sb-token' },
      error: null,
    });
    mockApplyRateLimit.mockResolvedValue(null);
    mockHandleYoutubeUpload.mockResolvedValue({ success: true, provider: 'youtube', results: [] });
    ledger = makeLedgerFake();
    mockCreateSupabaseServiceClient.mockReturnValue(personaOwnedClient({ rpc: ledger.rpc }));
  });

  it('replays an already-published account without calling the handler for it', async () => {
    ledger.rows.set(ledgerKey('acc-1'), {
      status: 'published',
      leaseUntil: null,
      token: null,
      result: { accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' },
      userId: USER_ID,
    });
    mockHandleYoutubeUpload.mockResolvedValue({
      success: true,
      provider: 'youtube',
      results: [{ accountId: 'acc-2', success: true, videoUrl: 'https://youtu.be/def' }],
    });

    const res = await POST(await makeRequest({
      accountIds: ['acc-1', 'acc-2'],
      scopeKey: SCOPE_KEY,
    }));

    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
    const [formData] = mockHandleYoutubeUpload.mock.calls[0] as [FormData, string];
    expect(formData.getAll('accountIds')).toEqual(['acc-2']);
    expect(await res.json()).toEqual({
      success: true,
      provider: 'youtube',
      successCount: 2,
      results: [
        { accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' },
        { accountId: 'acc-2', success: true, videoUrl: 'https://youtu.be/def' },
      ],
    });
    expect(ledger.rows.get(ledgerKey('acc-2'))?.status).toBe('published');
    expect(ledger.rows.get(ledgerKey('acc-2'))?.result).toEqual(
      { accountId: 'acc-2', success: true, videoUrl: 'https://youtu.be/def' },
    );
  });

  it('waits for an in-flight account instead of publishing it again', async () => {
    ledger.rows.set(ledgerKey('acc-1'), {
      status: 'in_progress',
      leaseUntil: Date.now() + 30 * 60_000,
      token: 'first-token',
      result: null,
      userId: USER_ID,
    });

    const res = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));

    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({
      success: false,
      successCount: 0,
      results: [{
        accountId: 'acc-1',
        success: false,
        error: 'Publish still in progress from an earlier request.',
        errorCode: 'publish_in_progress',
      }],
    });
    expect(ledger.rpc).toHaveBeenCalledWith(
      'claim_publish_ledger',
      expect.objectContaining({ p_key: ledgerKey('acc-1') }),
    );
  });

  it('fails closed when the scope key belongs to another user', async () => {
    ledger.rows.set(ledgerKey('acc-1'), {
      status: 'published',
      leaseUntil: null,
      token: null,
      result: { accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' },
      userId: 'user-2',
    });
    mockBuildUploadErrorResponse.mockReturnValue(
      NextResponse.json({ success: false, error: 'boom' }, { status: 500 }),
    );

    const res = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));

    expect(res.status).toBe(500);
    expect(mockHandleYoutubeUpload).not.toHaveBeenCalled();
    expect(mockBuildUploadErrorResponse).toHaveBeenCalled();
  });

  it('records a handler failure so the next retry can claim a fresh attempt', async () => {
    mockHandleYoutubeUpload
      .mockResolvedValueOnce({
        success: false,
        provider: 'youtube',
        results: [{ accountId: 'acc-1', success: false, error: 'YouTube 503', errorCode: 'transient' }],
      })
      .mockResolvedValueOnce({
        success: true,
        provider: 'youtube',
        results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
      });

    const first = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));
    expect((await first.json() as { success: boolean }).success).toBe(false);
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('failed');

    const second = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));
    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(2);
    expect(await second.json()).toEqual({
      success: true,
      provider: 'youtube',
      successCount: 1,
      results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
    });
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('published');
  });

  it('releases the claims on a request-level rejection so a same-key retry proceeds at once', async () => {
    mockHandleYoutubeUpload
      .mockResolvedValueOnce({
        success: false,
        provider: 'youtube',
        results: [{ accountId: '', success: false, error: 'Caption is required', errorCode: 'publish_rejected' }],
      })
      .mockResolvedValueOnce({
        success: true,
        provider: 'youtube',
        results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
      });

    const first = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));
    expect((await first.json() as { success: boolean }).success).toBe(false);
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('failed');

    const second = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));
    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(2);
    expect(await second.json()).toEqual({
      success: true,
      provider: 'youtube',
      successCount: 1,
      results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
    });
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('published');
  });

  it('parks a published account as unknown when its record is lost, and never re-posts it', async () => {
    ledger.failRecordKeys.add(ledgerKey('acc-1'));
    mockHandleYoutubeUpload.mockResolvedValue({
      success: true,
      provider: 'youtube',
      results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
    });

    const first = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));
    expect((await first.json() as { success: boolean }).success).toBe(true);
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('unknown');

    const second = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));
    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
    expect(await second.json()).toEqual({
      success: false,
      successCount: 0,
      results: [{
        accountId: 'acc-1',
        success: false,
        error: 'Publish result could not be recorded — this account may already have published. Check the provider before posting again.',
        errorCode: 'publish_unknown',
      }],
    });
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('unknown');
  });

  it('reclaims an expired lease instead of waiting forever', async () => {
    ledger.rows.set(ledgerKey('acc-1'), {
      status: 'in_progress',
      leaseUntil: Date.now() - 1000,
      token: 'dead-token',
      result: null,
      userId: USER_ID,
    });
    mockHandleYoutubeUpload.mockResolvedValue({
      success: true,
      provider: 'youtube',
      results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
    });

    const res = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));

    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
    expect((await res.json() as { success: boolean }).success).toBe(true);
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('published');
  });

  it('publishes without the ledger when no scope key is sent', async () => {
    mockHandleYoutubeUpload.mockResolvedValue({
      success: true,
      provider: 'youtube',
      results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
    });

    const res = await POST(await makeRequest({ accountIds: ['acc-1', 'acc-2'] }));

    expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
    const [formData] = mockHandleYoutubeUpload.mock.calls[0] as [FormData, string];
    expect(formData.getAll('accountIds')).toEqual(['acc-1', 'acc-2']);
    expect((await res.json() as { success: boolean }).success).toBe(true);
    expect(ledger.rpc).not.toHaveBeenCalled();
  });

  it('releases the claims when the handler throws', async () => {
    mockHandleYoutubeUpload.mockRejectedValue(new Error('boom'));
    mockBuildUploadErrorResponse.mockReturnValue(
      NextResponse.json({ success: false, error: 'boom' }, { status: 500 }),
    );

    const res = await POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));

    expect(res.status).toBe(500);
    expect(ledger.rows.get(ledgerKey('acc-1'))?.status).toBe('failed');
  });

  it('renews the claims while a slow handler runs and stops when it finishes', async () => {
    vi.useFakeTimers();
    try {
      let resolveHandler!: (value: unknown) => void;
      const handlerDone = new Promise((resolve) => {
        resolveHandler = resolve;
      });
      mockHandleYoutubeUpload.mockImplementation(() => handlerDone);
      const resPromise = POST(await makeRequest({ accountIds: ['acc-1'], scopeKey: SCOPE_KEY }));
      await vi.advanceTimersByTimeAsync(0);
      expect(mockHandleYoutubeUpload).toHaveBeenCalledTimes(1);
      const before = ledger.rows.get(ledgerKey('acc-1'))?.leaseUntil;

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(ledger.rpc).toHaveBeenCalledWith(
        'touch_publish_ledger',
        expect.objectContaining({ p_key: ledgerKey('acc-1') }),
      );
      expect(ledger.rows.get(ledgerKey('acc-1'))?.leaseUntil).toBeGreaterThan(before ?? 0);

      resolveHandler({
        success: true,
        provider: 'youtube',
        results: [{ accountId: 'acc-1', success: true, videoUrl: 'https://youtu.be/abc' }],
      });
      const res = await resPromise;
      expect((await res.json() as { success: boolean }).success).toBe(true);
      const touches = ledger.rpc.mock.calls.filter(([fn]) => fn === 'touch_publish_ledger').length;
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(ledger.rpc.mock.calls.filter(([fn]) => fn === 'touch_publish_ledger').length).toBe(touches);
    } finally {
      vi.useRealTimers();
    }
  });
});
