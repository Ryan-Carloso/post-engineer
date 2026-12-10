import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('@/lib/pipeline-caller', () => ({
  pipelineCaller: vi.fn(),
}));
vi.mock('@/lib/pipeline-posts', () => ({
  updatePipelinePost: vi.fn(),
}));

import { PATCH } from '../route';
import { pipelineCaller } from '@/lib/pipeline-caller';
import { updatePipelinePost } from '@/lib/pipeline-posts';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const POST_ID = '33333333-3333-4333-8333-333333333333';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const AUTH = { userId: 'user-1', accessToken: 'pe_test_key', isApiKey: true, keyId: 'key-1' };
const CALLER = { userId: 'user-1', isApiKey: true, keyId: 'key-1', personaIds: [PERSONA_ID], approvalMode: 'approval' };
const UPDATED_ROW = {
  id: POST_ID,
  title: 'Morning routine',
  pipelineStatus: 'script_awaiting_approval',
  pipelineError: null,
  script: 'Scene 1.',
  rejectedReason: null,
  slotAt: null,
  status: 'pending',
  personaId: '11111111-1111-4111-8111-111111111111',
  personaName: 'Ana',
  providers: [],
  createdByKeyId: 'key-1',
  createdByKeyName: 'Agente',
  lastMovedByKeyName: 'Agente',
  mediaUrl: null,
};

function mockAuth(auth: unknown = AUTH, error: unknown = null): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth, error } as never);
}

function mockCallerOk(): void {
  vi.mocked(pipelineCaller).mockReturnValue({ ok: true, value: CALLER } as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue({} as never);
}

describe('PATCH /api/pipeline/posts/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth();
    mockCallerOk();
  });

  function patchRequest(id: string, body: unknown): { request: Request; context: { params: Promise<{ id: string }> } } {
    return {
      request: new Request(`https://example.com/api/pipeline/posts/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      context: { params: Promise.resolve({ id }) },
    };
  }

  it('returns 401 when authentication fails and never updates the post', async () => {
    const authError = NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 });
    mockAuth(null, authError);
    const { request, context } = patchRequest(POST_ID, { status: 'scheduled' });

    const response = await PATCH(request, context);

    expect(response.status).toBe(401);
    expect(updatePipelinePost).not.toHaveBeenCalled();
  });

  it('moves the post and answers 200 with it, passing every move field through', async () => {
    vi.mocked(updatePipelinePost).mockResolvedValue({ ok: true, value: UPDATED_ROW } as never);
    const { request, context } = patchRequest(POST_ID, {
      status: 'script_awaiting_approval',
      script: 'Scene 1.',
      publishAt: '2030-06-01T10:00:00.000Z',
    });

    const response = await PATCH(request, context);

    expect(response.status).toBe(200);
    expect(updatePipelinePost).toHaveBeenCalledWith(expect.anything(), CALLER, POST_ID, {
      status: 'script_awaiting_approval',
      script: 'Scene 1.',
      error: undefined,
      reason: undefined,
      uploadId: undefined,
      thumbnailUploadId: undefined,
      publishAt: '2030-06-01T10:00:00.000Z',
      publishNow: undefined,
    });
    expect(await response.json()).toEqual({ success: true, post: UPDATED_ROW });
  });

  it('passes the thumbnail upload id of a finished video through to the move', async () => {
    vi.mocked(updatePipelinePost).mockResolvedValue({ ok: true, value: UPDATED_ROW } as never);
    const { request, context } = patchRequest(POST_ID, {
      status: 'video_awaiting_approval',
      uploadId: 'upload-1',
      thumbnailUploadId: '33333333-3333-4333-8333-333333333333',
    });

    const response = await PATCH(request, context);

    expect(response.status).toBe(200);
    expect(updatePipelinePost).toHaveBeenCalledWith(
      expect.anything(),
      CALLER,
      POST_ID,
      expect.objectContaining({ uploadId: 'upload-1', thumbnailUploadId: '33333333-3333-4333-8333-333333333333' }),
    );
  });

  it('decodes a percent-encoded post id before validating it', async () => {
    vi.mocked(updatePipelinePost).mockResolvedValue({ ok: true, value: UPDATED_ROW } as never);
    const encoded = encodeURIComponent(POST_ID);
    const { request, context } = patchRequest(encoded, { status: 'scheduled' });

    const response = await PATCH(request, context);

    expect(response.status).toBe(200);
    expect(updatePipelinePost).toHaveBeenCalledWith(expect.anything(), CALLER, POST_ID, expect.anything());
  });

  it('answers 400 on a post id that is not a UUID', async () => {
    const { request, context } = patchRequest('not-a-uuid', { status: 'scheduled' });

    const response = await PATCH(request, context);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'Invalid post id.' });
    expect(updatePipelinePost).not.toHaveBeenCalled();
  });

  it('answers 400 on a post id that cannot be decoded', async () => {
    const { request, context } = patchRequest('%E0%A4%A', { status: 'scheduled' });

    const response = await PATCH(request, context);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'Invalid post id.' });
    expect(updatePipelinePost).not.toHaveBeenCalled();
  });

  it('answers 400 when the body is not JSON', async () => {
    const { request, context } = patchRequest(POST_ID, 'not json');

    const response = await PATCH(request, context);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'Body must be valid JSON.' });
    expect(updatePipelinePost).not.toHaveBeenCalled();
  });

  it('answers 400 when the body is not a JSON object', async () => {
    const { request, context } = patchRequest(POST_ID, ['scheduled']);

    const response = await PATCH(request, context);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'Body must be a JSON object.' });
    expect(updatePipelinePost).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', {}],
    ['not a pipeline status', { status: 'ready' }],
    ['a slot status', { status: 'awaiting_approval' }],
    ['not a string', { status: 42 }],
  ])('answers 400 when status is %s', async (_label, body) => {
    const { request, context } = patchRequest(POST_ID, body);

    const response = await PATCH(request, context);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'status is not a pipeline status.' });
    expect(updatePipelinePost).not.toHaveBeenCalled();
  });

  it('maps an update failure to its status and error', async () => {
    vi.mocked(updatePipelinePost).mockResolvedValue({
      ok: false,
      failure: { status: 404, error: 'Pipeline post not found.' },
    } as never);
    const { request, context } = patchRequest(POST_ID, { status: 'scheduled' });

    const response = await PATCH(request, context);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ success: false, error: 'Pipeline post not found.' });
  });

  it('maps a persona-scope update failure to 403 with the persona', async () => {
    vi.mocked(updatePipelinePost).mockResolvedValue({
      ok: false,
      failure: {
        status: 403,
        error: 'This API key cannot access persona 11111111-1111-4111-8111-111111111111.',
        code: 'persona_scope_denied',
        personaId: '11111111-1111-4111-8111-111111111111',
      },
    } as never);
    const { request, context } = patchRequest(POST_ID, { status: 'scheduled', publishNow: true });

    const response = await PATCH(request, context);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: 'This API key cannot access persona 11111111-1111-4111-8111-111111111111.',
      code: 'persona_scope_denied',
      personaId: '11111111-1111-4111-8111-111111111111',
    });
  });
});
